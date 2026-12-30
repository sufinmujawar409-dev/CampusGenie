import { getRepository } from '../repositories';
import { ResearchSchedulerStatus } from '../types/domain';
import { runMonitorSweep } from './sourceMonitorService';

export const WEEKLY_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const TICK_CHECK_INTERVAL_MS = 60 * 60 * 1000; // Check every hour if nextRunAt is due
const SCHEDULE_EXPRESSION = '0 2 * * 0 (Sundays 02:00 Asia/Kolkata)';
const TIMEZONE = 'Asia/Kolkata';

const LIMITATION_NOTICE =
  'Runs as an in-process Node.js timer with a DB-persisted atomic lock and nextRunAt catch-up. No external cron / Cloud Scheduler service is provisioned in this environment, so scheduled runs pause if the server container stops or scales to zero.';

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let startupCatchupTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Computes the next Sunday at 02:00 IST (UTC+05:30 => Saturday 20:30 UTC).
 */
export function computeNextWeeklyRunAt(fromDate: Date = new Date()): Date {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(fromDate.getTime() + istOffsetMs);

  const nextIst = new Date(istNow.getTime());
  const day = nextIst.getUTCDay(); // 0 = Sunday
  let daysUntilSunday = (7 - day) % 7;

  nextIst.setUTCHours(2, 0, 0, 0);
  if (daysUntilSunday === 0 && nextIst.getTime() <= istNow.getTime()) {
    daysUntilSunday = 7;
  }
  nextIst.setUTCDate(nextIst.getUTCDate() + daysUntilSunday);

  return new Date(nextIst.getTime() - istOffsetMs);
}

async function checkAndRunIfDue(): Promise<void> {
  try {
    const repo = getRepository();
    const state = await repo.getResearchSchedulerState();
    const now = Date.now();

    if (!state.nextScheduledRunAt) {
      const nextRun = computeNextWeeklyRunAt(new Date(now));
      await repo.updateResearchSchedulerState({
        lastScheduledRunAt: state.lastScheduledRunAt,
        nextScheduledRunAt: nextRun.toISOString(),
        updatedAt: new Date(now).toISOString(),
      });
      return;
    }

    const dueMs = new Date(state.nextScheduledRunAt).getTime();
    if (!Number.isFinite(dueMs) || dueMs > now) {
      return;
    }

    await runMonitorSweep({
      triggerType: 'SCHEDULED_WEEKLY',
      triggeredBy: 'SYSTEM_WEEKLY_SCHEDULER',
    });
  } catch (err) {
    // 409 lock conflict means another run is active — safe to ignore
    console.warn(
      '[CampusGenie Research Scheduler] Scheduled tick skipped:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

export function startWeeklyResearchScheduler(): void {
  if (schedulerTimer) return;

  // Delay initial catch-up check briefly after boot so server finishes listening cleanly
  startupCatchupTimer = setTimeout(() => {
    void checkAndRunIfDue();
  }, 15_000);
  if (typeof startupCatchupTimer.unref === 'function') {
    startupCatchupTimer.unref();
  }

  schedulerTimer = setInterval(() => {
    void checkAndRunIfDue();
  }, TICK_CHECK_INTERVAL_MS);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

export function stopWeeklyResearchScheduler(): void {
  if (startupCatchupTimer) {
    clearTimeout(startupCatchupTimer);
    startupCatchupTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

export async function getResearchSchedulerStatus(): Promise<ResearchSchedulerStatus> {
  const repo = getRepository();
  const [state, activeLock] = await Promise.all([
    repo.getResearchSchedulerState(),
    repo.getActiveMonitorLock(),
  ]);

  return {
    schedulerType: 'in-process-node-timer-with-db-lock',
    scheduleExpression: SCHEDULE_EXPRESSION,
    timezone: TIMEZONE,
    intervalMs: WEEKLY_INTERVAL_MS,
    activeInCurrentProcess: schedulerTimer !== null,
    externalSchedulerConfigured: false,
    nextRunAt: state.nextScheduledRunAt ?? computeNextWeeklyRunAt().toISOString(),
    lastRunAt: state.lastScheduledRunAt,
    runningJobId: activeLock?.jobId ?? null,
    limitationNotice: LIMITATION_NOTICE,
  };
}
