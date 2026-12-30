import crypto from 'crypto';
import { getRepository } from '../repositories';
import { CampusGenieRepository } from '../repositories/interfaces';
import {
  AcademicResearchSourceEntity,
  COLLEGE_ID,
  MonitorJobErrorItem,
  MonitorJobRunEntity,
  MonitorTriggerType,
  ResearchCandidateEntity,
  ResearchSnapshot,
} from '../types/domain';
import { AppError } from '../utils/apiResponse';
import {
  ResearchFetchError,
  SafeFetchFunction,
  safeFetchOfficialSource,
} from './safeHttpFetcher';

const MONITOR_LOCK_TTL_MS = 10 * 60 * 1000; // 10 min safety TTL for stale crashed runs

export interface RunMonitorSweepParams {
  triggerType: MonitorTriggerType;
  triggeredBy: string;
  targetSourceId?: string | null;
  repo?: CampusGenieRepository;
  fetcherImpl?: SafeFetchFunction;
}

function buildPreviousSnapshot(source: AcademicResearchSourceEntity): ResearchSnapshot | null {
  if (!source.lastSuccessAt && !source.lastContentHash && !source.lastEtag && !source.lastModified) {
    return null;
  }
  return {
    sourceTitle: source.sourceTitle,
    officialUrl: source.officialUrl,
    httpStatus: source.lastHttpStatus ?? null,
    etag: source.lastEtag ?? null,
    lastModified: source.lastModified ?? null,
    contentHash: source.lastContentHash ?? null,
    pageTitle: source.lastSnapshotTitle ?? null,
    excerpt: source.lastSnapshotExcerpt ?? null,
    discoveredPdfUrls: source.discoveredPdfUrls ? [...source.discoveredPdfUrls] : [],
    capturedAt: source.lastSuccessAt ?? source.updatedAt,
  };
}

function summarizeChange(
  prev: ResearchSnapshot | null,
  next: ResearchSnapshot,
): { changed: boolean; summary: string; newPdfs: string[] } {
  const prevPdfSet = new Set(prev?.discoveredPdfUrls ?? []);
  const newPdfs = next.discoveredPdfUrls.filter((u) => !prevPdfSet.has(u));

  if (!prev) {
    return {
      changed: false, // Initial baseline capture stores snapshot without creating noisy diff candidate
      summary: 'Baseline snapshot captured.',
      newPdfs,
    };
  }

  const reasons: string[] = [];
  if (prev.contentHash && next.contentHash && prev.contentHash !== next.contentHash) {
    reasons.push('page content hash changed');
  }
  if (prev.etag && next.etag && prev.etag !== next.etag) {
    reasons.push('ETag header updated');
  }
  if (prev.lastModified && next.lastModified && prev.lastModified !== next.lastModified) {
    reasons.push('Last-Modified date updated');
  }
  if (prev.pageTitle && next.pageTitle && prev.pageTitle !== next.pageTitle) {
    reasons.push('page title changed');
  }
  if (newPdfs.length > 0) {
    reasons.push(`${newPdfs.length} new PDF link(s) discovered`);
  }

  if (reasons.length === 0) {
    return { changed: false, summary: 'No changes detected.', newPdfs: [] };
  }

  return {
    changed: true,
    summary: `Detected updates: ${reasons.join(', ')}.`,
    newPdfs,
  };
}

/**
 * Executes a single official-source monitoring sweep guarded by an atomic DB lock
 * to prevent duplicate concurrent runs.
 *
 * GOVERNANCE INVARIANTS:
 * - Only monitors APPROVED sources with monitoringEnabled=true (or a specific sourceId on manual retry).
 * - NEVER automatically overwrites approved academic records or publishes changes.
 * - Creates PENDING_REVIEW ResearchCandidate records + Admin notifications on detected updates.
 */
export async function runMonitorSweep(params: RunMonitorSweepParams): Promise<MonitorJobRunEntity> {
  const repo = params.repo ?? getRepository();
  const fetcher = params.fetcherImpl ?? safeFetchOfficialSource;

  const jobId = `job-${crypto.randomUUID()}`;
  const lockToken = crypto.randomUUID();
  const acquired = await repo.acquireMonitorLock(lockToken, jobId, MONITOR_LOCK_TTL_MS);
  if (!acquired) {
    const active = await repo.getActiveMonitorLock();
    throw new AppError(
      409,
      'VALIDATION_ERROR',
      `A source monitoring job is already running${active?.jobId ? ` (${active.jobId})` : ''}. Wait for it to finish before starting another.`,
    );
  }

  const startedAt = new Date().toISOString();
  const initialJob: MonitorJobRunEntity = {
    id: jobId,
    collegeId: COLLEGE_ID,
    triggerType: params.triggerType,
    targetSourceId: params.targetSourceId ?? null,
    status: 'RUNNING',
    startedAt,
    endedAt: null,
    sourcesChecked: 0,
    unchangedCount: 0,
    changedCount: 0,
    failedCount: 0,
    errors: [],
    triggeredBy: params.triggeredBy,
  };

  await repo.createMonitorJobRun(initialJob);

  let sourcesChecked = 0;
  let unchangedCount = 0;
  let changedCount = 0;
  let failedCount = 0;
  const errors: MonitorJobErrorItem[] = [];

  try {
    let sources: AcademicResearchSourceEntity[];
    if (params.targetSourceId) {
      const target = await repo.findAcademicResearchSourceById(params.targetSourceId);
      if (!target) {
        throw new AppError(404, 'NOT_FOUND', 'Target research source not found.');
      }
      sources = [target];
    } else {
      sources = await repo.listAcademicResearchSources({
        reviewStatus: 'APPROVED',
        monitoringEnabled: true,
      });
    }

    for (const source of sources) {
      if (!source.officialUrl) continue;
      sourcesChecked += 1;
      const checkedAt = new Date().toISOString();

      try {
        const result = await fetcher({
          url: source.officialUrl,
          ifNoneMatch: source.lastEtag ?? null,
          ifModifiedSince: source.lastModified ?? null,
        });

        if (result.notModified) {
          unchangedCount += 1;
          await repo.updateAcademicResearchSource(source.id, {
            lastCheckedAt: checkedAt,
            lastSuccessAt: checkedAt,
            lastHttpStatus: result.httpStatus,
            lastEtag: result.etag ?? source.lastEtag ?? null,
            lastModified: result.lastModified ?? source.lastModified ?? null,
            lastError: null,
            updatedAt: checkedAt,
          });
          continue;
        }

        const prevSnapshot = buildPreviousSnapshot(source);
        const newSnapshot: ResearchSnapshot = {
          sourceTitle: source.sourceTitle,
          officialUrl: result.finalUrl,
          httpStatus: result.httpStatus,
          etag: result.etag,
          lastModified: result.lastModified,
          contentHash: result.contentHash,
          pageTitle: result.pageTitle ?? source.lastSnapshotTitle ?? null,
          excerpt: result.excerpt ?? source.lastSnapshotExcerpt ?? null,
          discoveredPdfUrls: result.discoveredPdfUrls,
          capturedAt: checkedAt,
        };

        const diff = summarizeChange(prevSnapshot, newSnapshot);

        if (!prevSnapshot) {
          // Baseline capture — save snapshot cleanly without raising a false change alert
          unchangedCount += 1;
          await repo.updateAcademicResearchSource(source.id, {
            lastCheckedAt: checkedAt,
            lastSuccessAt: checkedAt,
            lastHttpStatus: result.httpStatus,
            lastEtag: result.etag,
            lastModified: result.lastModified,
            lastContentHash: result.contentHash,
            lastSnapshotTitle: result.pageTitle,
            lastSnapshotExcerpt: result.excerpt,
            discoveredPdfUrls: result.discoveredPdfUrls,
            lastError: null,
            updatedAt: checkedAt,
          });
          continue;
        }

        if (!diff.changed) {
          unchangedCount += 1;
          await repo.updateAcademicResearchSource(source.id, {
            lastCheckedAt: checkedAt,
            lastSuccessAt: checkedAt,
            lastHttpStatus: result.httpStatus,
            lastEtag: result.etag ?? source.lastEtag ?? null,
            lastModified: result.lastModified ?? source.lastModified ?? null,
            lastError: null,
            updatedAt: checkedAt,
          });
          continue;
        }

        // Detected update — create PENDING_REVIEW candidate & notify Admin. NEVER mutate approved records.
        const nextVersion = (source.currentCandidateVersion ?? 0) + 1;
        const candidate: ResearchCandidateEntity = {
          id: `cand-${crypto.randomUUID()}`,
          collegeId: COLLEGE_ID,
          sourceId: source.id,
          versionNumber: nextVersion,
          contentCategory: source.contentCategory ?? 'OFFICIAL_SOURCES',
          sourceTitle: source.sourceTitle,
          officialUrl: result.finalUrl,
          retrievalDate: checkedAt.slice(0, 10),
          courseCode: source.courseCode,
          academicYear: source.academicYear,
          syllabusScheme: source.syllabusScheme,
          changeSummary: diff.summary,
          previousSnapshot: prevSnapshot,
          newSnapshot,
          verificationStatus: 'PRELIMINARY_RESEARCH',
          reviewStatus: 'PENDING_REVIEW',
          reviewedBy: null,
          reviewedAt: null,
          reviewReason: null,
          createdAt: checkedAt,
          updatedAt: checkedAt,
        };

        await repo.createResearchCandidate(candidate);
        changedCount += 1;

        await repo.updateAcademicResearchSource(source.id, {
          lastCheckedAt: checkedAt,
          lastSuccessAt: checkedAt,
          lastChangeDetectedAt: checkedAt,
          lastHttpStatus: result.httpStatus,
          lastEtag: result.etag,
          lastModified: result.lastModified,
          lastContentHash: result.contentHash,
          lastSnapshotTitle: result.pageTitle ?? source.lastSnapshotTitle ?? null,
          lastSnapshotExcerpt: result.excerpt ?? source.lastSnapshotExcerpt ?? null,
          discoveredPdfUrls: result.discoveredPdfUrls,
          currentCandidateVersion: nextVersion,
          lastError: null,
          updatedAt: checkedAt,
        });

        await repo.createResearchNotification({
          id: `notif-${crypto.randomUUID()}`,
          collegeId: COLLEGE_ID,
          type: diff.newPdfs.length > 0 ? 'NEW_PDF_DISCOVERED' : 'SOURCE_CHANGED',
          sourceId: source.id,
          candidateId: candidate.id,
          jobId,
          title:
            diff.newPdfs.length > 0
              ? `New PDF link(s) detected on ${source.sourceTitle}`
              : `Update detected on ${source.sourceTitle}`,
          message: `${diff.summary} Review candidate v${nextVersion} before approving any updates.`,
          createdAt: checkedAt,
          readAt: null,
          readBy: null,
        });
      } catch (err) {
        failedCount += 1;
        const code = err instanceof ResearchFetchError ? err.code : 'MONITOR_ERROR';
        const message = err instanceof Error ? err.message : 'Unexpected monitoring error.';
        errors.push({ sourceId: source.id, url: source.officialUrl, code, message });

        await repo.updateAcademicResearchSource(source.id, {
          lastCheckedAt: checkedAt,
          lastError: `${code}: ${message}`,
          updatedAt: checkedAt,
        });

        await repo.createResearchNotification({
          id: `notif-${crypto.randomUUID()}`,
          collegeId: COLLEGE_ID,
          type: 'MONITOR_FAILED',
          sourceId: source.id,
          candidateId: null,
          jobId,
          title: `Monitoring check failed: ${source.sourceTitle}`,
          message: `${code}: ${message}`,
          createdAt: checkedAt,
          readAt: null,
          readBy: null,
        });
      }
    }

    const endedAt = new Date().toISOString();
    const status =
      failedCount === 0
        ? 'COMPLETED'
        : sourcesChecked > failedCount
          ? 'COMPLETED_WITH_ERRORS'
          : 'FAILED';

    const finalized = await repo.updateMonitorJobRun(jobId, {
      status,
      endedAt,
      sourcesChecked,
      unchangedCount,
      changedCount,
      failedCount,
      errors,
    });

    if (params.triggerType === 'SCHEDULED_WEEKLY') {
      const nextWeekly = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await repo.updateResearchSchedulerState({
        lastScheduledRunAt: endedAt,
        nextScheduledRunAt: nextWeekly,
        updatedAt: endedAt,
      });
    }

    return finalized ?? { ...initialJob, status, endedAt, sourcesChecked, unchangedCount, changedCount, failedCount, errors };
  } catch (err) {
    const endedAt = new Date().toISOString();
    await repo.updateMonitorJobRun(jobId, {
      status: 'FAILED',
      endedAt,
      sourcesChecked,
      unchangedCount,
      changedCount,
      failedCount: Math.max(failedCount, 1),
      errors: [
        ...errors,
        {
          sourceId: params.targetSourceId ?? 'SWEEP',
          url: null,
          code: 'SWEEP_ERROR',
          message: err instanceof Error ? err.message : 'Monitoring sweep failed.',
        },
      ],
    });
    throw err;
  } finally {
    await repo.releaseMonitorLock(lockToken);
  }
}
