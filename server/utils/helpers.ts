import crypto from 'crypto';
import { getRepository } from '../repositories';
import { AuditLogEntity, UserRole } from '../types/domain';

export function todayPeriod(timeZone = 'Asia/Kolkata'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export async function recordAudit(params: {
  actorUserId: string;
  actorRole: UserRole | 'SYSTEM';
  action: string;
  targetType: AuditLogEntity['targetType'];
  targetId?: string | null;
  summary: string;
  requestId?: string | null;
}): Promise<void> {
  try {
    await getRepository().addAuditLog({
      id: `audit-${crypto.randomUUID()}`,
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      summary: params.summary,
      requestId: params.requestId ?? null,
      timestamp: new Date().toISOString(),
    });
  } catch {
    // Audit logging failures should never leak private data or crash the response path.
  }
}

const OUT_OF_SCOPE_PATTERNS = [
  /\b(cricket|ipl|football|fifa|soccer|movie|film|bollywood|hollywood|song|music|lyric)\b/i,
  /\b(recipe|biryani|cooking|pizza|burger|stock|crypto|bitcoin|share market|forex)\b/i,
  /\b(weather|horoscope|astrology|politics|election|prime minister|president|gossip|joke)\b/i,
];

const CAMPUS_SCOPE_HINTS = [
  /\b(college|campus|bca|kle|gokak|exam|syllabus|handbook|semester|timetable|study|note|event|attendance|fee|library|lab|internal|assignment|project|faculty|teacher|student|admin|department|holiday|calendar|placement|seminar|workshop|hackathon|dbms|java|python|sql|dsa|os|network|c\+\+|html|css|js)\b/i,
];

export function isClearlyOutOfScope(text: string): boolean {
  if (CAMPUS_SCOPE_HINTS.some((re) => re.test(text))) return false;
  return OUT_OF_SCOPE_PATTERNS.some((re) => re.test(text));
}
