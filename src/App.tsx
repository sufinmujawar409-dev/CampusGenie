import { useCallback, useEffect, useRef, useState } from 'react';
import { AcademicHubView } from './components/academics/AcademicHubView';
import { AdminConsoleView } from './components/admin/AdminConsoleView';
import { AdminSetupView } from './components/auth/AdminSetupView';
import { AuthModal, AuthTab } from './components/auth/AuthModal';
import { ChatWindow } from './components/chat/ChatWindow';
import { CitationPreviewModal } from './components/common/CitationPreviewModal';
import { Toast } from './components/common/Toast';
import { AdminDashboard } from './components/dashboard/AdminDashboard';
import { StudentDashboard } from './components/dashboard/StudentDashboard';
import { TeacherDashboard } from './components/dashboard/TeacherDashboard';
import { KnowledgeCenterView } from './components/documents/KnowledgeCenterView';
import { CampusEventsView } from './components/events/CampusEventsView';
import { AmbientMediaBackground } from './components/landing/AmbientMediaBackground';
import { LandingPage } from './components/landing/LandingPage';
import { Sidebar } from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { PersonalNotesView } from './components/notes/PersonalNotesView';
import { StudyPlannerView } from './components/planner/StudyPlannerView';
import { SettingsModal } from './components/settings/SettingsModal';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { createInitialPreviewState } from './data/previewData';
import {
  AppView,
  AuditLog,
  CampusEvent,
  Citation,
  COLLEGE_ID,
  Conversation,
  DocumentRecord,
  Message,
  ModelConfig,
  PersonalNote,
  PreviewAppState,
  StudyPlan,
  UsageLimits,
  UserRole,
} from './types/campusgenie';
import { buildLocalDemoReply, DemoReply } from './utils/demoRouter';
import { clearPreviewState, loadPreviewState, savePreviewState } from './utils/storage';
import { apiClient, ApiError } from './utils/apiClient';

interface ServerStudyPlanRecord {
  id: string;
  collegeId: typeof COLLEGE_ID;
  userId: string;
  title: string;
  days: StudyPlan['days'];
  createdAt: string;
  updatedAt: string;
}

function toClientStudyPlan(plan: ServerStudyPlanRecord): StudyPlan {
  return {
    ...plan,
    createdAt: Date.parse(plan.createdAt),
    updatedAt: Date.parse(plan.updatedAt),
    isPreview: false,
  };
}

function isServerConversationId(id: string | null | undefined): boolean {
  return Boolean(id && /^conv-[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id));
}

function isViewAllowedForRole(view: AppView, role: UserRole): boolean {
  if (view === 'admin') return role === 'ADMIN';
  if (view === 'notes' || view === 'planner') return role === 'STUDENT';
  if (view === 'chat' && role === 'ADMIN') return false;
  return true;
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

function AppContent() {
  const {
    user: authUser,
    isAuthenticated,
    isVerifying,
    sessionError,
    clearSessionError,
    logout,
    updateUser,
  } = useAuth();
  const [state, setState] = useState<PreviewAppState>(() => loadPreviewState());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialTab, setAuthInitialTab] = useState<AuthTab>('login');
  const [adminSetupOpen, setAdminSetupOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/admin-setup',
  );
  const [adminSetupMode, setAdminSetupMode] = useState<'bootstrap' | 'invite' | 'reset'>(() => {
    if (typeof window === 'undefined') return 'bootstrap';
    const mode = new URLSearchParams(window.location.search).get('mode');
    return mode === 'invite' || mode === 'reset' ? mode : 'bootstrap';
  });
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [activeCitation, setActiveCitation] = useState<Citation | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [serverDocuments, setServerDocuments] = useState<DocumentRecord[]>([]);

  // Authoritative server role always overrides localStorage preview controls; never elevate during verification
  const effectiveRole: UserRole =
    isAuthenticated && authUser
      ? authUser.role
      : isVerifying
        ? 'STUDENT'
        : state.activeRole;

  const streamIntervalRef = useRef<number | null>(null);
  const streamTimeoutRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const streamingTargetRef = useRef<{ chatId: string; msgId: string } | null>(null);
  const activeRoleRef = useRef<UserRole>(effectiveRole);
  activeRoleRef.current = effectiveRole;

  // Persist non-sensitive UI preview state
  useEffect(() => {
    savePreviewState(state);
  }, [state]);

  // Apply Tailwind v4 .dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', state.theme === 'dark');
  }, [state.theme]);

  // Keep browser Back/Forward history synchronized across Landing, Auth, and Workspace views
  useEffect(() => {
    if (typeof window === 'undefined' || !window.history) return;
    if (!window.history.state || typeof window.history.state.cgView !== 'string') {
      window.history.replaceState({ cgView: state.activeView, cgAuth: false }, '');
    }

    const onPopState = (e: PopStateEvent) => {
      const next = e.state as { cgView?: AppView; cgAuth?: boolean } | null;
      if (!next || typeof next.cgView !== 'string') return;
      const guardedView: AppView = isViewAllowedForRole(next.cgView, activeRoleRef.current)
        ? next.cgView
        : 'dashboard';
      setAuthModalOpen(Boolean(next.cgAuth));
      setMobileMenuOpen(false);
      setState((prev) => ({ ...prev, activeView: guardedView }));
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Close timers cleanly on unmount
  useEffect(() => {
    return () => {
      if (streamIntervalRef.current) window.clearInterval(streamIntervalRef.current);
      if (streamTimeoutRef.current) window.clearTimeout(streamTimeoutRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const notify = useCallback((message: string) => {
    setToastMsg(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2600);
  }, []);

  useEffect(() => {
    if (!sessionError) return;
    notify(sessionError);
    clearSessionError();
  }, [clearSessionError, notify, sessionError]);

  // Enforce server-authoritative role isolation on activeView once auth settles
  useEffect(() => {
    if (!isVerifying && !isViewAllowedForRole(state.activeView, effectiveRole)) {
      setState((prev) => ({ ...prev, activeView: 'dashboard' }));
    }
  }, [effectiveRole, isVerifying, state.activeView]);

  // Load the signed-in student's saved AI study plans from the backend.
  useEffect(() => {
    if (!isAuthenticated || !authUser || authUser.role !== 'STUDENT') return;
    let active = true;
    void apiClient
      .get<{ studyPlans: ServerStudyPlanRecord[] }>('/study-plans')
      .then((result) => {
        if (!active || !Array.isArray(result.studyPlans)) return;
        const serverPlans = result.studyPlans.map(toClientStudyPlan);
        setState((prev) => ({
          ...prev,
          savedPlans: [
            ...serverPlans,
            ...prev.savedPlans.filter((plan) => plan.isPreview),
          ],
          activePlan:
            !prev.activePlan.isPreview && serverPlans.some((plan) => plan.id === prev.activePlan.id)
              ? serverPlans.find((plan) => plan.id === prev.activePlan.id)!
              : prev.activePlan.isPreview
                ? prev.activePlan
                : serverPlans[0] ?? prev.activePlan,
        }));
      })
      .catch(() => notify('Saved study plans could not be loaded right now.'));
    return () => {
      active = false;
    };
  }, [isAuthenticated, authUser?.id, authUser?.role, notify]);

  // Load real role-scoped college knowledge documents from backend when authenticated
  const refreshServerDocuments = useCallback(async () => {
    if (!isAuthenticated) {
      setServerDocuments([]);
      return;
    }
    try {
      const res = await apiClient.get<{ documents: DocumentRecord[] }>('/documents');
      if (Array.isArray(res?.documents)) {
        setServerDocuments(res.documents);
      }
    } catch {
      // Errors surface explicitly when interacting with the Knowledge Center
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void refreshServerDocuments();
  }, [refreshServerDocuments, authUser?.role]);

  const appendLog = useCallback(
    (
      prev: PreviewAppState,
      action: string,
      targetType: AuditLog['targetType'],
      summary: string,
    ): AuditLog[] => {
      const next: AuditLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actorUserId: prev.activeRole.toLowerCase(),
        actorRole: prev.activeRole,
        action,
        targetType,
        summary,
        timestamp: Date.now(),
      };
      return [next, ...prev.auditLogs].slice(0, 60);
    },
    [],
  );

  const stopStreaming = useCallback(() => {
    if (streamTimeoutRef.current) {
      window.clearTimeout(streamTimeoutRef.current);
      streamTimeoutRef.current = null;
    }
    if (streamIntervalRef.current) {
      window.clearInterval(streamIntervalRef.current);
      streamIntervalRef.current = null;
    }
    const target = streamingTargetRef.current;
    streamingTargetRef.current = null;
    setIsStreaming(false);

    if (target) {
      setState((prev) => ({
        ...prev,
        conversations: prev.conversations.map((conv) =>
          conv.id === target.chatId
            ? {
                ...conv,
                messages: conv.messages.map((m) =>
                  m.id === target.msgId
                    ? {
                        ...m,
                        pending: false,
                        streaming: false,
                        content: m.content || 'Generation stopped.',
                      }
                    : m,
                ),
              }
            : conv,
        ),
      }));
    }
  }, []);

  const startSimulatedStream = useCallback(
    (chatId: string, reply: DemoReply) => {
      const msgId = `msg-a-${Date.now()}`;
      const assistantMessage: Message = {
        id: msgId,
        conversationId: chatId,
        role: 'assistant',
        content: '',
        kind: reply.kind,
        citations: reply.citations,
        createdAt: Date.now(),
        pending: true,
        streaming: true,
        feedback: null,
        showPlannerCard: reply.showPlannerCard,
        showEventsNotice: reply.showEventsNotice,
        showMissingDocNotice: reply.showMissingDocNotice,
      };

      setState((prev) => ({
        ...prev,
        auditLogs: reply.logAction
          ? appendLog(prev, reply.logAction.action, 'SECURITY', reply.logAction.summary)
          : prev.auditLogs,
        conversations: prev.conversations.map((c) =>
          c.id === chatId
            ? { ...c, updatedAt: Date.now(), messages: [...c.messages, assistantMessage] }
            : c,
        ),
      }));

      streamingTargetRef.current = { chatId, msgId };
      setIsStreaming(true);

      const tokens = reply.content.split(/(\s+)/);
      let cursor = 0;

      streamTimeoutRef.current = window.setTimeout(() => {
        streamIntervalRef.current = window.setInterval(() => {
          const step = Math.min(cursor + 3, tokens.length);
          const nextContent = tokens.slice(0, step).join('');
          cursor = step;
          const done = cursor >= tokens.length;

          setState((prev) => ({
            ...prev,
            conversations: prev.conversations.map((conv) =>
              conv.id === chatId
                ? {
                    ...conv,
                    messages: conv.messages.map((m) =>
                      m.id === msgId
                        ? { ...m, pending: false, streaming: !done, content: nextContent }
                        : m,
                    ),
                  }
                : conv,
            ),
          }));

          if (done) {
            if (streamIntervalRef.current) {
              window.clearInterval(streamIntervalRef.current);
              streamIntervalRef.current = null;
            }
            streamingTargetRef.current = null;
            setIsStreaming(false);
          }
        }, 28);
      }, 320);
    },
    [appendLog],
  );

  const handleSendMessage = useCallback(
    (rawText: string) => {
      if (isStreaming) return;
      const text = rawText.trim();
      if (!text) return;

      const now = Date.now();
      let targetChatId = state.activeChatId;
      let createdConv: Conversation | null = null;

      if (!targetChatId || !state.conversations.some((c) => c.id === targetChatId)) {
        targetChatId = `conv-${now}`;
        createdConv = {
          id: targetChatId,
          collegeId: COLLEGE_ID,
          userId: 'demo-student',
          title: text.length > 36 ? `${text.slice(0, 36).trim()}…` : text,
          createdAt: now,
          updatedAt: now,
          messages: [],
        };
      }

      const userMessage: Message = {
        id: `msg-u-${now}`,
        conversationId: targetChatId,
        role: 'user',
        content: text,
        createdAt: now,
      };

      setState((prev) => {
        const baseList = createdConv ? [createdConv, ...prev.conversations] : prev.conversations;
        return {
          ...prev,
          activeView: 'chat',
          activeChatId: targetChatId,
          usageCounters: {
            ...prev.usageCounters,
            chatUsed: prev.usageCounters.chatUsed + 1,
          },
          conversations: baseList.map((c) =>
            c.id === targetChatId
              ? { ...c, updatedAt: now, messages: [...c.messages, userMessage] }
              : c,
          ),
        };
      });

      if (isAuthenticated) {
        const msgId = `msg-a-${now + 1}`;
        const localChatId = targetChatId;
        const assistantPlaceholder: Message = {
          id: msgId,
          conversationId: localChatId,
          role: 'assistant',
          content: '',
          kind: 'rag',
          createdAt: now + 1,
          pending: true,
          streaming: true,
          isLive: true,
          feedback: null,
        };

        setState((prev) => ({
          ...prev,
          conversations: prev.conversations.map((c) =>
            c.id === localChatId
              ? { ...c, updatedAt: now, messages: [...c.messages, assistantPlaceholder] }
              : c,
          ),
        }));

        setIsStreaming(true);
        apiClient
          .post<{
            conversation: { id: string; title: string };
            assistantMessage: { id: string; content: string };
            citations: Array<Omit<Citation, 'verified'>>;
            refused: boolean;
            missingDoc: boolean;
            quotaUsed?: number;
          }>('/chat/messages', {
            content: text,
            conversationId: isServerConversationId(localChatId) ? localChatId : undefined,
          })
          .then((res) => {
            setIsStreaming(false);
            const serverConvId = res?.conversation?.id || localChatId;
            const liveCitations: Citation[] = (res?.citations || []).map((c) => ({
              ...c,
              verified: true,
              isPreview: false,
            }));

            setState((prev) => ({
              ...prev,
              activeChatId: prev.activeChatId === localChatId ? serverConvId : prev.activeChatId,
              usageCounters:
                typeof res?.quotaUsed === 'number'
                  ? { ...prev.usageCounters, chatUsed: res.quotaUsed }
                  : prev.usageCounters,
              conversations: prev.conversations.map((c) =>
                c.id === localChatId
                  ? {
                      ...c,
                      id: serverConvId,
                      title: res?.conversation?.title || c.title,
                      messages: c.messages.map((m) =>
                        m.id === msgId
                          ? {
                              ...m,
                              id: res?.assistantMessage?.id || m.id,
                              conversationId: serverConvId,
                              pending: false,
                              streaming: false,
                              isLive: true,
                              kind: res?.refused ? 'refusal' : 'rag',
                              content:
                                res?.assistantMessage?.content ||
                                'No response was returned by the server.',
                              citations: liveCitations,
                              showMissingDocNotice: Boolean(res?.missingDoc),
                            }
                          : { ...m, conversationId: serverConvId },
                      ),
                    }
                  : c,
              ),
            }));
          })
          .catch((err) => {
            setIsStreaming(false);
            const errorMsg =
              err instanceof ApiError
                ? err.message
                : 'Unable to reach CampusGenie AI right now. Please try again.';
            notify(errorMsg);
            setState((prev) => ({
              ...prev,
              conversations: prev.conversations.map((c) =>
                c.id === localChatId
                  ? {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === msgId
                          ? {
                              ...m,
                              pending: false,
                              streaming: false,
                              isLive: true,
                              kind: 'rag',
                              content: errorMsg,
                              citations: [],
                            }
                          : m,
                      ),
                    }
                  : c,
              ),
            }));
          });
        return;
      }

      const reply = buildLocalDemoReply(text, state.documents);
      window.setTimeout(() => startSimulatedStream(targetChatId!, reply), 0);
    },
    [
      isAuthenticated,
      isStreaming,
      notify,
      startSimulatedStream,
      state.activeChatId,
      state.conversations,
      state.documents,
    ],
  );

  const handleRegenerate = useCallback(
    (assistantMessageId: string) => {
      if (isStreaming || !state.activeChatId) return;
      const conv = state.conversations.find((c) => c.id === state.activeChatId);
      if (!conv) return;

      const idx = conv.messages.findIndex((m) => m.id === assistantMessageId);
      if (idx < 0) return;

      let prevUserText = '';
      for (let i = idx - 1; i >= 0; i--) {
        if (conv.messages[i].role === 'user') {
          prevUserText = conv.messages[i].content;
          break;
        }
      }
      if (!prevUserText) return;

      const chatId = conv.id;

      if (isAuthenticated && isServerConversationId(chatId)) {
        setState((prev) => ({
          ...prev,
          conversations: prev.conversations.map((c) =>
            c.id === chatId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === assistantMessageId
                      ? { ...m, pending: true, streaming: true, content: '', isLive: true }
                      : m,
                  ),
                }
              : c,
          ),
        }));
        setIsStreaming(true);
        apiClient
          .post<{
            assistantMessage: { id: string; content: string };
            citations: Array<Omit<Citation, 'verified'>>;
            refused: boolean;
            missingDoc: boolean;
            quotaUsed?: number;
          }>(`/conversations/${encodeURIComponent(chatId)}/regenerate`, {})
          .then((res) => {
            setIsStreaming(false);
            const liveCitations: Citation[] = (res?.citations || []).map((c) => ({
              ...c,
              verified: true,
              isPreview: false,
            }));
            setState((prev) => ({
              ...prev,
              usageCounters:
                typeof res?.quotaUsed === 'number'
                  ? { ...prev.usageCounters, chatUsed: res.quotaUsed }
                  : prev.usageCounters,
              conversations: prev.conversations.map((c) =>
                c.id === chatId
                  ? {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === assistantMessageId
                          ? {
                              ...m,
                              id: res?.assistantMessage?.id || m.id,
                              pending: false,
                              streaming: false,
                              isLive: true,
                              kind: res?.refused ? 'refusal' : 'rag',
                              content:
                                res?.assistantMessage?.content ||
                                'No response was returned by the server.',
                              citations: liveCitations,
                              showMissingDocNotice: Boolean(res?.missingDoc),
                            }
                          : m,
                      ),
                    }
                  : c,
              ),
            }));
          })
          .catch((err) => {
            setIsStreaming(false);
            const errorMsg =
              err instanceof ApiError
                ? err.message
                : 'Unable to regenerate response right now.';
            notify(errorMsg);
            setState((prev) => ({
              ...prev,
              conversations: prev.conversations.map((c) =>
                c.id === chatId
                  ? {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === assistantMessageId
                          ? { ...m, pending: false, streaming: false, content: errorMsg }
                          : m,
                      ),
                    }
                  : c,
              ),
            }));
          });
        return;
      }

      const reply = buildLocalDemoReply(prevUserText, state.documents);

      setState((prev) => ({
        ...prev,
        conversations: prev.conversations.map((c) =>
          c.id === chatId
            ? { ...c, messages: c.messages.filter((m) => m.id !== assistantMessageId) }
            : c,
        ),
      }));

      window.setTimeout(() => startSimulatedStream(chatId, reply), 0);
    },
    [
      isAuthenticated,
      isStreaming,
      notify,
      startSimulatedStream,
      state.activeChatId,
      state.conversations,
      state.documents,
    ],
  );

  const handleCopy = useCallback(
    (text: string) => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(
          () => notify('Response copied.'),
          () => notify('Clipboard access unavailable in this browser.'),
        );
      } else {
        notify('Clipboard API unavailable.');
      }
    },
    [notify],
  );

  const handleFeedback = useCallback((messageId: string, feedback: 'like' | 'dislike') => {
    setState((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) =>
        c.id === prev.activeChatId
          ? {
              ...c,
              messages: c.messages.map((m) =>
                m.id === messageId
                  ? { ...m, feedback: m.feedback === feedback ? null : feedback }
                  : m,
              ),
            }
          : c,
      ),
    }));
  }, []);

  const pushViewHistory = useCallback((view: AppView, cgAuth = false) => {
    if (typeof window === 'undefined' || !window.history) return;
    if (window.history.state?.cgView !== view || Boolean(window.history.state?.cgAuth) !== cgAuth) {
      window.history.pushState({ cgView: view, cgAuth }, '');
    }
  }, []);

  const openAuth = useCallback(
    (tab: AuthTab = 'login', fromLanding = false) => {
      setAuthInitialTab(tab);
      setAuthModalOpen(true);
      if (fromLanding) {
        pushViewHistory('landing', true);
      }
    },
    [pushViewHistory],
  );

  const closeAuth = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const handleSelectView = (view: AppView) => {
    if (!isViewAllowedForRole(view, effectiveRole)) {
      notify(
        view === 'admin'
          ? isAuthenticated
            ? 'Administrator privileges are required for Governance Console.'
            : 'Switch Preview role to Admin to open Governance Console.'
          : 'This section is not part of the active role workspace.',
      );
      return;
    }
    setAuthModalOpen(false);
    setMobileMenuOpen(false);
    pushViewHistory(view, false);
    setState((prev) => ({ ...prev, activeView: view }));
  };

  const handleSignOut = useCallback(async () => {
    stopStreaming();
    await logout();
    setMobileMenuOpen(false);
    setAuthModalOpen(false);
    setState((prev) => ({
      ...prev,
      activeView: !isViewAllowedForRole(prev.activeView, prev.activeRole)
        ? 'dashboard'
        : prev.activeView,
    }));
    notify('Signed out safely.');
  }, [logout, notify, stopStreaming]);

  const handleChangeRole = (role: UserRole) => {
    if (isAuthenticated || isVerifying) {
      notify('Preview role switching is disabled while using a server-verified session.');
      return;
    }
    stopStreaming();
    setMobileMenuOpen(false);
    pushViewHistory('dashboard', false);
    setState((prev) => ({
      ...prev,
      activeRole: role,
      activeView: 'dashboard',
    }));
    notify(
      `Switched to ${role[0] + role.slice(1).toLowerCase()} Dashboard (Preview Mode — Demo Data).`,
    );
  };

  const handleUpdateDocumentStatus = (
    docId: string,
    status: 'APPROVED' | 'REJECTED',
    reason?: string,
  ) => {
    setState((prev) => ({
      ...prev,
      auditLogs: appendLog(
        prev,
        status === 'APPROVED' ? 'DOCUMENT_APPROVED' : 'DOCUMENT_REJECTED',
        'DOCUMENT',
        `${status} preview document (${docId}).`,
      ),
      documents: prev.documents.map((doc) =>
        doc.id === docId
          ? {
              ...doc,
              approvalStatus: status,
              updatedAt: Date.now(),
              versions: doc.versions.map((v, i) =>
                i === 0
                  ? {
                      ...v,
                      approvalStatus: status,
                      reviewedBy: `${prev.currentUserName} (ADMIN preview)`,
                      reviewedAt: Date.now(),
                      rejectionReason: reason,
                      isCurrentApproved: status === 'APPROVED',
                    }
                  : v,
              ),
            }
          : doc,
      ),
    }));
    notify(`Document marked ${status} (local preview only).`);
  };

  const handleExportJsonPreview = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      notice: 'Stage 3 local preview export — excludes passwords, tokens, and staff data.',
      collegeId: COLLEGE_ID,
      conversations: state.conversations,
      notes: state.notes,
      studyPlans: state.savedPlans,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'campusgenie-preview-export.json';
    a.click();
    URL.revokeObjectURL(url);
    notify('JSON preview export downloaded.');
  };

  // Conversation state can contain local preview/demo student data. Never expose
  // that shared state to Teacher or Admin workspaces.
  const activeConversation =
    effectiveRole === 'STUDENT'
      ? state.conversations.find((c) => c.id === state.activeChatId) ?? null
      : null;

  const effectiveView: AppView =
    state.activeView === 'landing'
      ? 'landing'
      : isViewAllowedForRole(state.activeView, effectiveRole)
        ? state.activeView
        : 'dashboard';

  if (effectiveView === 'landing') {
    return (
      <>
        <LandingPage
          onOpenWorkspace={() => handleSelectView('dashboard')}
          onOpenAuth={(tab = 'login') => openAuth(tab, true)}
          authenticatedUser={isAuthenticated ? authUser : null}
          isVerifyingAuth={isVerifying}
          onSignOut={() => void handleSignOut()}
        />
        <AuthModal
          open={authModalOpen}
          variant="fullscreen"
          initialTab={authInitialTab}
          onClose={closeAuth}
          onNotify={notify}
          onOpenWorkspace={() => handleSelectView('dashboard')}
          onAuthSuccess={() => handleSelectView('dashboard')}
          onOpenAdminSetup={(mode = 'bootstrap') => {
            setAdminSetupMode(mode);
            setAdminSetupOpen(true);
            window.history.pushState({ cgView: state.activeView, cgAuth: false }, '', '/admin-setup');
          }}
        />
        {adminSetupOpen && (
          <AdminSetupView
            initialMode={adminSetupMode}
            onExit={() => {
              setAdminSetupOpen(false);
              if (window.location.pathname === '/admin-setup') {
                window.history.pushState({ cgView: 'landing', cgAuth: false }, '', '/');
              }
            }}
            onCompleteToDashboard={() => {
              setAdminSetupOpen(false);
              if (window.location.pathname === '/admin-setup') {
                window.history.pushState({ cgView: 'dashboard', cgAuth: false }, '', '/');
              }
              handleSelectView('dashboard');
            }}
            onNotify={notify}
          />
        )}
        <Toast message={toastMsg} />
      </>
    );
  }

  return (
    <div className="workspace-shell relative flex bg-transparent text-[var(--ink)]">
      <AmbientMediaBackground
        variant="workspace"
        theme={state.theme}
        fixed
      />
      <Sidebar
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        activeView={effectiveView}
        onSelectView={handleSelectView}
        activeRole={effectiveRole}
        onChangeRole={handleChangeRole}
        conversations={effectiveRole === 'STUDENT' ? state.conversations : []}
        activeChatId={effectiveRole === 'STUDENT' ? state.activeChatId : null}
        onNewChat={() => {
          stopStreaming();
          pushViewHistory('chat', false);
          setState((prev) => ({ ...prev, activeView: 'chat', activeChatId: null }));
        }}
        onSelectChat={(id) => {
          stopStreaming();
          pushViewHistory('chat', false);
          setState((prev) => ({ ...prev, activeView: 'chat', activeChatId: id }));
        }}
        onRenameChat={(id, title) => {
          setState((prev) => ({
            ...prev,
            conversations: prev.conversations.map((c) => (c.id === id ? { ...c, title } : c)),
          }));
          notify('Conversation renamed.');
        }}
        onDeleteChat={(id) => {
          stopStreaming();
          setState((prev) => ({
            ...prev,
            activeChatId: prev.activeChatId === id ? null : prev.activeChatId,
            conversations: prev.conversations.filter((c) => c.id !== id),
          }));
          notify('Conversation deleted from local preview.');
        }}
        onDeleteAllChats={() => {
          stopStreaming();
          setState((prev) => ({ ...prev, activeChatId: null, conversations: [] }));
          notify('All preview conversations deleted.');
        }}
        userName={state.currentUserName}
        onOpenSettings={() => setSettingsModalOpen(true)}
        onOpenAuth={() => openAuth('login', false)}
        authenticatedUser={isAuthenticated ? authUser : null}
        isVerifyingAuth={isVerifying}
        onSignOut={() => void handleSignOut()}
      />

      <main className="relative z-10 flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar
          activeView={effectiveView}
          activeRole={effectiveRole}
          theme={state.theme}
          onToggleTheme={() =>
            setState((prev) => ({ ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' }))
          }
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenAuth={() => openAuth('login', false)}
          authenticatedUser={isAuthenticated ? authUser : null}
          isVerifyingAuth={isVerifying}
          onSignOut={() => void handleSignOut()}
        />

        {effectiveView === 'chat' ? (
          <ChatWindow
            conversation={activeConversation}
            samplePlan={state.activePlan}
            isStreaming={isStreaming}
            onSend={handleSendMessage}
            onStop={stopStreaming}
            onCopy={handleCopy}
            onRegenerate={handleRegenerate}
            onFeedback={handleFeedback}
            onOpenCitation={setActiveCitation}
            onOpenPlannerView={() => handleSelectView('planner')}
            onOpenEventsView={() => handleSelectView('events')}
            onOpenDocumentsView={() => handleSelectView('documents')}
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {effectiveView === 'dashboard' && effectiveRole === 'STUDENT' && (
              <StudentDashboard
                authenticatedUser={isAuthenticated ? authUser : null}
                previewUserName={state.currentUserName}
                activePlan={state.activePlan}
                notes={state.notes}
                conversations={state.conversations}
                documents={state.documents}
                previewEvents={state.events}
                usageLimits={state.usageLimits}
                usageCounters={state.usageCounters}
                onOpenView={handleSelectView}
                onAskQuestion={(prompt) => handleSendMessage(prompt)}
                onOpenAuth={() => openAuth('login', false)}
              />
            )}

            {effectiveView === 'dashboard' && effectiveRole === 'TEACHER' && (
              <TeacherDashboard
                authenticatedUser={isAuthenticated ? authUser : null}
                previewUserName={
                  isAuthenticated && authUser ? authUser.name : 'Demo Teacher'
                }
                previewDocuments={state.documents}
                previewEvents={state.events}
                previewLogs={state.auditLogs}
                onAddPreviewDocument={(doc: DocumentRecord) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(
                      prev,
                      'DOCUMENT_LOCAL_CHECK',
                      'DOCUMENT',
                      `Validated PDF locally: ${doc.title} (${doc.documentType}).`,
                    ),
                    documents: [doc, ...prev.documents],
                  }));
                }}
                onSavePreviewEvent={(event: CampusEvent) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(
                      prev,
                      'EVENT_DRAFT_CREATED',
                      'EVENT',
                      `Local event draft: ${event.title}`,
                    ),
                    events: [event, ...prev.events],
                  }));
                  notify('Local preview event draft saved (not published).');
                }}
                onDeletePreviewEvent={(id: string) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(
                      prev,
                      'EVENT_DRAFT_DELETED',
                      'EVENT',
                      `Deleted local draft (${id}).`,
                    ),
                    events: prev.events.filter((e) => e.id !== id),
                  }));
                  notify('Local preview event draft deleted.');
                }}
                onOpenView={handleSelectView}
                onOpenAuth={() => openAuth('login', false)}
                onNotify={notify}
              />
            )}

            {effectiveView === 'dashboard' && effectiveRole === 'ADMIN' && (
              <AdminDashboard
                authenticatedUser={isAuthenticated ? authUser : null}
                previewUserName={
                  isAuthenticated && authUser ? authUser.name : 'Demo Admin'
                }
                previewUsers={state.managedUsers}
                previewDocuments={state.documents}
                previewAuditLogs={state.auditLogs}
                previewUsageLimits={state.usageLimits}
                previewModelConfig={state.modelConfig}
                onUpdatePreviewUserRole={(userId, role) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(
                      prev,
                      'ROLE_UPDATED',
                      'USER',
                      `Preview role changed to ${role} (${userId}).`,
                    ),
                    managedUsers: prev.managedUsers.map((u) =>
                      u.id === userId ? { ...u, role } : u,
                    ),
                  }));
                  notify('Preview role updated.');
                }}
                onTogglePreviewUserStatus={(userId) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(
                      prev,
                      'ACCOUNT_STATUS_CHANGED',
                      'USER',
                      `Toggled preview status (${userId}).`,
                    ),
                    managedUsers: prev.managedUsers.map((u) =>
                      u.id === userId
                        ? {
                            ...u,
                            accountStatus:
                              u.accountStatus === 'ACTIVE' ? 'DEACTIVATED' : 'ACTIVE',
                          }
                        : u,
                    ),
                  }));
                  notify('Preview account status updated.');
                }}
                onUpdatePreviewDocStatus={handleUpdateDocumentStatus}
                onOpenView={handleSelectView}
                onOpenAuth={() => openAuth('login', false)}
                onNotify={notify}
              />
            )}

            {effectiveView === 'academics' && (
              <AcademicHubView
                role={effectiveRole}
                isAuthenticated={isAuthenticated}
                approvedDocuments={isAuthenticated ? serverDocuments : []}
                onOpenAuth={() => openAuth('login', false)}
                onNotify={notify}
              />
            )}

            {effectiveView === 'planner' && effectiveRole === 'STUDENT' && (
              <StudyPlannerView
                activePlan={state.activePlan}
                savedPlans={state.savedPlans}
                onUpdatePlan={(updated: StudyPlan) =>
                  setState((prev) => ({
                    ...prev,
                    activePlan: updated,
                    savedPlans: prev.savedPlans.map((p) => (p.id === updated.id ? updated : p)),
                  }))
                }
                onSavePlanCopy={async (plan: StudyPlan) => {
                  if (isAuthenticated && authUser?.role === 'STUDENT') {
                    try {
                      const response = await apiClient.post<{ studyPlan: ServerStudyPlanRecord }>(
                        '/study-plans',
                        { title: plan.title, days: plan.days },
                      );
                      const saved = toClientStudyPlan(response.studyPlan);
                      setState((prev) => ({
                        ...prev,
                        activePlan: saved,
                        savedPlans: [saved, ...prev.savedPlans.filter((item) => item.id !== saved.id)],
                      }));
                      notify('Study plan saved to your CampusGenie account.');
                    } catch (error) {
                      notify(error instanceof ApiError ? error.message : 'Could not save your study plan.');
                    }
                    return;
                  }

                  const copy: StudyPlan = {
                    ...plan,
                    id: `plan-${Date.now()}`,
                    title: plan.title.includes('(Saved') ? plan.title : `${plan.title} (Saved Preview)`,
                    isPreview: true,
                  };
                  setState((prev) => ({
                    ...prev,
                    activePlan: copy,
                    savedPlans: [copy, ...prev.savedPlans],
                  }));
                  notify('Saved a local preview. Sign in to save plans to your account.');
                }}
                onReopenPlan={(planId: string) => {
                  const found = state.savedPlans.find((p) => p.id === planId);
                  if (found) {
                    setState((prev) => ({ ...prev, activePlan: found }));
                    notify(`Opened "${found.title}".`);
                  }
                }}
                onNotify={notify}
              />
            )}

            {effectiveView === 'notes' && effectiveRole === 'STUDENT' && (
              <PersonalNotesView
                notes={state.notes}
                onSaveNote={(note: PersonalNote) => {
                  setState((prev) => {
                    const exists = prev.notes.some((n) => n.id === note.id);
                    return {
                      ...prev,
                      notes: exists
                        ? prev.notes.map((n) => (n.id === note.id ? note : n))
                        : [note, ...prev.notes],
                    };
                  });
                  notify('Personal note saved locally (preview only).');
                }}
                onDeleteNote={(noteId: string) => {
                  setState((prev) => ({
                    ...prev,
                    notes: prev.notes.filter((n) => n.id !== noteId),
                  }));
                  notify('Note deleted from local preview.');
                }}
                onRunAiPreview={(_note, mode) => {
                  setState((prev) => ({
                    ...prev,
                    usageCounters: {
                      ...prev.usageCounters,
                      notesAiUsed: prev.usageCounters.notesAiUsed + 1,
                    },
                  }));
                  notify(`Generated local ${mode} preview (not Gemini AI).`);
                }}
              />
            )}

            {effectiveView === 'events' && (
              <CampusEventsView
                role={effectiveRole}
                isAuthenticated={isAuthenticated}
                events={state.events}
                onSaveEvent={(event: CampusEvent) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(prev, 'EVENT_DRAFT_CREATED', 'EVENT', `Local event draft: ${event.title}`),
                    events: [event, ...prev.events],
                  }));
                  notify('Local preview event draft saved (not published).');
                }}
                onDeleteEvent={(id: string) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(prev, 'EVENT_DRAFT_DELETED', 'EVENT', `Deleted local draft (${id}).`),
                    events: prev.events.filter((e) => e.id !== id),
                  }));
                  notify('Local preview event draft deleted.');
                }}
                onNotify={(msg) => notify(msg)}
              />
            )}

            {effectiveView === 'documents' && (
              <KnowledgeCenterView
                role={effectiveRole}
                isAuthenticated={isAuthenticated}
                userName={authUser ? authUser.name : state.currentUserName}
                documents={isAuthenticated ? serverDocuments : state.documents}
                onAddDocument={(doc: DocumentRecord) => {
                  if (isAuthenticated) {
                    setServerDocuments((prev) => {
                      const exists = prev.some((d) => d.id === doc.id);
                      return exists
                        ? prev.map((d) => (d.id === doc.id ? doc : d))
                        : [doc, ...prev];
                    });
                    return;
                  }
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(
                      prev,
                      'DOCUMENT_LOCAL_CHECK',
                      'DOCUMENT',
                      `Added knowledge entry/PDF: ${doc.title} (${doc.documentType}).`,
                    ),
                    documents: [doc, ...prev.documents],
                  }));
                }}
                onUpdateDocumentStatus={(docId, status, reason) => {
                  if (isAuthenticated) {
                    void refreshServerDocuments();
                    return;
                  }
                  handleUpdateDocumentStatus(docId, status, reason);
                }}
                onNotify={notify}
              />
            )}

            {effectiveView === 'admin' && effectiveRole === 'ADMIN' && (
              <AdminConsoleView
                users={state.managedUsers}
                documents={state.documents}
                auditLogs={state.auditLogs}
                usageLimits={state.usageLimits}
                modelConfig={state.modelConfig}
                onUpdateUserRole={(userId, role) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(prev, 'ROLE_UPDATED', 'USER', `Preview role changed to ${role} (${userId}).`),
                    managedUsers: prev.managedUsers.map((u) => (u.id === userId ? { ...u, role } : u)),
                  }));
                  notify('Preview role updated.');
                }}
                onToggleUserStatus={(userId) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(prev, 'ACCOUNT_STATUS_CHANGED', 'USER', `Toggled preview status (${userId}).`),
                    managedUsers: prev.managedUsers.map((u) =>
                      u.id === userId
                        ? {
                            ...u,
                            accountStatus: u.accountStatus === 'ACTIVE' ? 'DEACTIVATED' : 'ACTIVE',
                          }
                        : u,
                    ),
                  }));
                  notify('Preview account status updated.');
                }}
                onUpdateDocumentStatus={handleUpdateDocumentStatus}
                onUpdateUsageLimits={(usageLimits: UsageLimits) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(prev, 'LIMITS_UPDATED', 'LIMITS', 'Updated preview daily usage limits.'),
                    usageLimits,
                  }));
                  notify('Preview usage limits updated.');
                }}
                onUpdateModelConfig={(modelConfig: ModelConfig) => {
                  setState((prev) => ({
                    ...prev,
                    auditLogs: appendLog(prev, 'MODEL_CONFIG_UPDATED', 'MODEL', 'Updated preview allow-listed models.'),
                    modelConfig,
                  }));
                  notify('Preview model configuration updated.');
                }}
                onClearLogs={() => {
                  setState((prev) => ({ ...prev, auditLogs: [] }));
                  notify('Preview audit logs cleared.');
                }}
              />
            )}
          </div>
        )}
      </main>

      <AuthModal
        open={authModalOpen}
        variant="modal"
        initialTab={authInitialTab}
        onClose={closeAuth}
        onNotify={notify}
        onAuthSuccess={() => handleSelectView('dashboard')}
        onOpenAdminSetup={(mode = 'bootstrap') => {
          setAdminSetupMode(mode);
          setAdminSetupOpen(true);
          window.history.pushState({ cgView: state.activeView, cgAuth: false }, '', '/admin-setup');
        }}
      />

      {adminSetupOpen && (
        <AdminSetupView
          initialMode={adminSetupMode}
          onExit={() => {
            setAdminSetupOpen(false);
            if (window.location.pathname === '/admin-setup') {
              window.history.pushState({ cgView: state.activeView, cgAuth: false }, '', '/');
            }
          }}
          onCompleteToDashboard={() => {
            setAdminSetupOpen(false);
            if (window.location.pathname === '/admin-setup') {
              window.history.pushState({ cgView: 'dashboard', cgAuth: false }, '', '/');
            }
            handleSelectView('dashboard');
          }}
          onNotify={notify}
        />
      )}

      <SettingsModal
        open={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        userName={state.currentUserName}
        userEmail={state.currentUserEmail}
        usageLimits={state.usageLimits}
        usageCounters={state.usageCounters}
        authenticatedUser={isAuthenticated ? authUser : null}
        onUpdateAuthenticatedProfile={async (name) => {
          const updated = await updateUser(name);
          notify(`Profile updated for ${updated.name}.`);
        }}
        onUpdateProfile={(name) => {
          setState((prev) => ({ ...prev, currentUserName: name }));
          notify('Preview profile updated.');
        }}
        onExportJsonPreview={handleExportJsonPreview}
        onExportPdfPreview={() =>
          notify('PDF export generation will run on the backend in a later stage.')
        }
        onResetPreviewData={() => {
          stopStreaming();
          clearPreviewState();
          const resetState = createInitialPreviewState();
          pushViewHistory(resetState.activeView, false);
          setState(resetState);
          setSettingsModalOpen(false);
          notify('Local preview data reset.');
        }}
        onNotify={notify}
      />

      <CitationPreviewModal citation={activeCitation} onClose={() => setActiveCitation(null)} />
      <Toast message={toastMsg} />
    </div>
  );
}
