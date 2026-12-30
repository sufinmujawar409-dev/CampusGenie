import { createInitialPreviewState } from '../data/previewData';
import { AppView, PreviewAppState, ThemeMode, UserRole } from '../types/campusgenie';

const PREVIEW_STORAGE_KEY = 'campusgenie_stage3_preview_v2';

const VALID_VIEWS = new Set<AppView>([
  'landing',
  'dashboard',
  'chat',
  'planner',
  'notes',
  'events',
  'documents',
  'admin',
]);

const VALID_ROLES = new Set<UserRole>(['STUDENT', 'TEACHER', 'ADMIN']);
const VALID_THEMES = new Set<ThemeMode>(['light', 'dark']);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Loads non-sensitive UI preview state safely while preserving existing
 * conversations, notes, study plans, and user preferences across upgrades.
 * Never store passwords, JWT tokens, reset links, or API secrets here.
 */
export function loadPreviewState(): PreviewAppState {
  const defaults = createInitialPreviewState();
  try {
    const raw = window.localStorage.getItem(PREVIEW_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PreviewAppState>;
    if (!isPlainRecord(parsed)) return defaults;

    const activeRole: UserRole =
      typeof parsed.activeRole === 'string' && VALID_ROLES.has(parsed.activeRole as UserRole)
        ? (parsed.activeRole as UserRole)
        : defaults.activeRole;

    let activeView: AppView =
      typeof parsed.activeView === 'string' && VALID_VIEWS.has(parsed.activeView as AppView)
        ? (parsed.activeView as AppView)
        : defaults.activeView;

    if (
      (activeView === 'admin' && activeRole !== 'ADMIN') ||
      ((activeView === 'notes' || activeView === 'planner') && activeRole !== 'STUDENT') ||
      (activeView === 'chat' && activeRole === 'ADMIN')
    ) {
      activeView = 'dashboard';
    }

    const theme: ThemeMode =
      typeof parsed.theme === 'string' && VALID_THEMES.has(parsed.theme as ThemeMode)
        ? (parsed.theme as ThemeMode)
        : defaults.theme;

    return {
      ...defaults,
      theme,
      activeRole,
      activeView,
      activeChatId:
        typeof parsed.activeChatId === 'string' || parsed.activeChatId === null
          ? parsed.activeChatId
          : defaults.activeChatId,
      currentUserName:
        typeof parsed.currentUserName === 'string' && parsed.currentUserName.trim()
          ? parsed.currentUserName
          : defaults.currentUserName,
      currentUserEmail:
        typeof parsed.currentUserEmail === 'string' && parsed.currentUserEmail.trim()
          ? parsed.currentUserEmail
          : defaults.currentUserEmail,
      conversations: Array.isArray(parsed.conversations)
        ? parsed.conversations
        : defaults.conversations,
      savedPlans: Array.isArray(parsed.savedPlans) ? parsed.savedPlans : defaults.savedPlans,
      activePlan:
        isPlainRecord(parsed.activePlan) && Array.isArray(parsed.activePlan.days)
          ? parsed.activePlan
          : defaults.activePlan,
      notes: Array.isArray(parsed.notes) ? parsed.notes : defaults.notes,
      events: Array.isArray(parsed.events) ? parsed.events : defaults.events,
      documents: Array.isArray(parsed.documents) ? parsed.documents : defaults.documents,
      managedUsers: Array.isArray(parsed.managedUsers)
        ? parsed.managedUsers
        : defaults.managedUsers,
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : defaults.auditLogs,
      usageLimits: isPlainRecord(parsed.usageLimits)
        ? { ...defaults.usageLimits, ...parsed.usageLimits }
        : defaults.usageLimits,
      usageCounters: isPlainRecord(parsed.usageCounters)
        ? { ...defaults.usageCounters, ...parsed.usageCounters }
        : defaults.usageCounters,
      modelConfig: isPlainRecord(parsed.modelConfig)
        ? { ...defaults.modelConfig, ...parsed.modelConfig }
        : defaults.modelConfig,
    };
  } catch {
    return defaults;
  }
}

export function savePreviewState(state: PreviewAppState): void {
  try {
    window.localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Gracefully ignore storage quota issues in preview mode
  }
}

export function clearPreviewState(): void {
  try {
    window.localStorage.removeItem(PREVIEW_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}
