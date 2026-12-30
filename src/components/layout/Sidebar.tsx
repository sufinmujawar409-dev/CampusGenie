import {
  BookOpen,
  Calendar,
  FileText,
  FileUp,
  GraduationCap,
  LayoutDashboard,
  LogIn,
  LogOut,
  MessageSquare,
  NotebookPen,
  Pencil,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { AppView, Conversation, UserRole } from '../../types/campusgenie';
import { PublicUser } from '../../utils/apiClient';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  activeRole: UserRole;
  onChangeRole: (role: UserRole) => void;
  conversations: Conversation[];
  activeChatId: string | null;
  onNewChat: () => void;
  onSelectChat: (id: string) => void;
  onRenameChat: (id: string, title: string) => void;
  onDeleteChat: (id: string) => void;
  onDeleteAllChats: () => void;
  userName: string;
  onOpenSettings: () => void;
  onOpenAuth: () => void;
  authenticatedUser?: PublicUser | null;
  isVerifyingAuth?: boolean;
  onSignOut?: () => void;
}

type GroupKey = 'Today' | 'Yesterday' | 'Previous 7 Days' | 'Earlier';

const GROUP_ORDER: GroupKey[] = ['Today', 'Yesterday', 'Previous 7 Days', 'Earlier'];

function classifyGroup(timestamp: number): GroupKey {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86400000;
  if (timestamp >= startOfToday) return 'Today';
  if (timestamp >= startOfToday - dayMs) return 'Yesterday';
  if (timestamp >= startOfToday - 7 * dayMs) return 'Previous 7 Days';
  return 'Earlier';
}

interface NavItem {
  id: AppView;
  label: string;
  icon: typeof MessageSquare;
}

const ROLE_NAV_ITEMS: Record<UserRole, NavItem[]> = {
  STUDENT: [
    { id: 'dashboard', label: 'Student Dashboard', icon: LayoutDashboard },
    { id: 'academics', label: 'Academic Hub', icon: GraduationCap },
    { id: 'chat', label: 'AI Assistant', icon: MessageSquare },
    { id: 'planner', label: 'Study Planner', icon: Calendar },
    { id: 'notes', label: 'Personal Notes', icon: NotebookPen },
    { id: 'events', label: 'Campus Events', icon: BookOpen },
    { id: 'documents', label: 'College Docs', icon: FileText },
  ],
  TEACHER: [
    { id: 'dashboard', label: 'Teacher Dashboard', icon: LayoutDashboard },
    { id: 'academics', label: 'Academic Hub', icon: GraduationCap },
    { id: 'documents', label: 'PDF Submissions', icon: FileUp },
    { id: 'events', label: 'Event Drafts', icon: Calendar },
    { id: 'chat', label: 'Ask Genie', icon: MessageSquare },
  ],
  ADMIN: [
    { id: 'dashboard', label: 'Admin Dashboard', icon: LayoutDashboard },
    { id: 'academics', label: 'Academic Hub', icon: GraduationCap },
    { id: 'admin', label: 'Governance Console', icon: ShieldCheck },
    { id: 'documents', label: 'Doc Approvals', icon: FileText },
    { id: 'events', label: 'Campus Events', icon: BookOpen },
  ],
};

export function Sidebar({
  open,
  onClose,
  activeView,
  onSelectView,
  activeRole,
  onChangeRole,
  conversations,
  activeChatId,
  onNewChat,
  onSelectChat,
  onRenameChat,
  onDeleteChat,
  onDeleteAllChats,
  userName,
  onOpenSettings,
  onOpenAuth,
  authenticatedUser = null,
  isVerifyingAuth = false,
  onSignOut,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  const effectiveRole: UserRole = authenticatedUser
    ? authenticatedUser.role
    : isVerifyingAuth
      ? 'STUDENT'
      : activeRole;

  const grouped = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = conversations
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .filter((c) => !q || c.title.toLowerCase().includes(q));

    const buckets: Record<GroupKey, Conversation[]> = {
      Today: [],
      Yesterday: [],
      'Previous 7 Days': [],
      Earlier: [],
    };
    filtered.forEach((c) => buckets[classifyGroup(c.updatedAt)].push(c));
    return { buckets, total: filtered.length };
  }, [conversations, searchQuery]);

  const navItems = ROLE_NAV_ITEMS[effectiveRole];

  const startRename = (chat: Conversation) => {
    setEditingId(chat.id);
    setEditingTitle(chat.title);
  };

  const commitRename = () => {
    if (editingId && editingTitle.trim()) {
      onRenameChat(editingId, editingTitle.trim());
    }
    setEditingId(null);
    setEditingTitle('');
  };

  const displayName = authenticatedUser
    ? authenticatedUser.name
    : effectiveRole === 'TEACHER'
      ? 'Demo Teacher'
      : effectiveRole === 'ADMIN'
        ? 'Demo Admin'
        : userName;
  const initials = (displayName || effectiveRole[0]).trim().charAt(0).toUpperCase();
  const roleLabel = effectiveRole[0] + effectiveRole.slice(1).toLowerCase();

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/65 backdrop-blur-sm lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Workspace navigation"
        className={`fixed inset-y-0 left-0 z-40 flex h-dvh w-[268px] shrink-0 flex-col overflow-hidden border-r border-[var(--nav-line)] bg-[var(--nav-bg)] px-3.5 pb-3.5 pt-4 text-[var(--nav-ink)] transition-transform duration-200 ease-out dark:bg-[#05060a]/84 dark:backdrop-blur-md lg:static lg:z-10 lg:h-full lg:w-[272px] lg:translate-x-0 ${
          open ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
      >
        {/* Top Fixed Controls */}
        <div className="shrink-0">
          {/* Brand */}
          <div className="flex items-center justify-between px-1 pb-2.5">
            <button
              type="button"
              onClick={() => {
                onSelectView('landing');
                onClose();
              }}
              title="Back to CampusGenie overview"
              className="flex min-w-0 items-center gap-2.5 rounded-[6px] py-0.5 text-left transition-opacity hover:opacity-90"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[7px] border border-white/20 bg-[linear-gradient(135deg,#1d2330_0%,#0b0e15_100%)] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
                <svg
                  viewBox="0 0 24 24"
                  className="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  aria-hidden="true"
                >
                  <path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h4.5v15H7a2.5 2.5 0 0 0-2.5 2.5V6.5Z" />
                  <path d="M19.5 6.5A2.5 2.5 0 0 0 17 4h-4.5v15H17a2.5 2.5 0 0 1 2.5 2.5V6.5Z" />
                </svg>
              </span>
              <span className="font-display truncate text-[18.5px] font-semibold leading-none tracking-[-0.025em] text-[var(--nav-ink)]">
                CampusGenie
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close navigation menu"
              className="grid h-10 w-10 place-items-center rounded-[6px] text-[var(--nav-muted)] transition-colors hover:bg-[var(--nav-hover)] hover:text-[var(--nav-ink)] lg:hidden"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <p className="mb-3 truncate border-b border-[var(--nav-line)] px-1 pb-2.5 text-[11.5px] tracking-[-0.01em] text-[var(--nav-muted)]">
            KLE College of BCA · {roleLabel} Workspace
          </p>

          {/* Role-Specific Primary CTA */}
          {effectiveRole === 'STUDENT' ? (
            <button
              type="button"
              onClick={() => {
                onNewChat();
                onClose();
              }}
              className="cg-btn h-9 w-full border border-white/90 bg-[linear-gradient(180deg,#ffffff_0%,#e7e9ef_52%,#cfd4de_100%)] px-3 text-[13px] font-semibold text-[#0d1017] shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] hover:bg-[linear-gradient(180deg,#ffffff_0%,#f3f6ff_44%,#d7dff2_100%)]"
            >
              <Plus className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">New chat</span>
            </button>
          ) : effectiveRole === 'TEACHER' ? (
            <button
              type="button"
              onClick={() => {
                onSelectView('documents');
                onClose();
              }}
              className="cg-btn h-9 w-full border border-white/90 bg-[linear-gradient(180deg,#ffffff_0%,#e7e9ef_52%,#cfd4de_100%)] px-3 text-[13px] font-semibold text-[#0d1017] shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] hover:bg-[linear-gradient(180deg,#ffffff_0%,#f3f6ff_44%,#d7dff2_100%)]"
            >
              <FileUp className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">Submit Official PDF</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onSelectView('admin');
                onClose();
              }}
              className="cg-btn h-9 w-full border border-white/90 bg-[linear-gradient(180deg,#ffffff_0%,#e7e9ef_52%,#cfd4de_100%)] px-3 text-[13px] font-semibold text-[#0d1017] shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] hover:bg-[linear-gradient(180deg,#ffffff_0%,#f3f6ff_44%,#d7dff2_100%)]"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">Open Governance Console</span>
            </button>
          )}

          {/* Student Chat Search */}
          {effectiveRole === 'STUDENT' && (
            <div className="relative mt-2.5">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--nav-muted)]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search conversations"
                aria-label="Search conversations"
                className="h-9 w-full rounded-[6px] border border-[var(--nav-line)] bg-[var(--nav-surface)] pl-8 pr-3 text-[12.5px] text-[var(--nav-ink)] placeholder:text-[var(--nav-muted)] transition-colors focus:border-white/40 focus:outline-none"
              />
            </div>
          )}

          {/* Role-Specific Section Navigation */}
          <nav
            aria-label="Workspace sections"
            className="mt-2.5 flex flex-col gap-0.5 border-b border-[var(--nav-line)] pb-2.5"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectView(item.id);
                    onClose();
                  }}
                  className={`flex h-9 w-full items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[13px] font-medium transition-colors ${
                    isActive
                      ? 'border border-white/18 bg-[linear-gradient(105deg,#0d1118_0%,#1c2331_52%,#2a3345_100%)] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'border border-transparent text-[var(--nav-muted)] hover:bg-[var(--nav-hover)] hover:text-[var(--nav-ink)]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Role-Specific Middle Rail */}
        <div className="sidebar-scroll mt-2.5 min-h-0 flex-1 overflow-y-auto px-0.5">
          {effectiveRole === 'STUDENT' ? (
            <>
              <div className="mb-1.5 flex items-center justify-between px-2">
                <span className="text-[11px] font-semibold tracking-[-0.01em] text-[var(--nav-muted)]">
                  Conversations
                </span>
                {conversations.length > 0 && !confirmDeleteAll && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAll(true)}
                    className="text-[11px] text-[var(--nav-muted)] transition-colors hover:text-[#ff9aa6]"
                  >
                    Delete all
                  </button>
                )}
                {confirmDeleteAll && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteAllChats();
                        setConfirmDeleteAll(false);
                      }}
                      className="font-semibold text-[#ff9aa6] hover:underline"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAll(false)}
                      className="text-[var(--nav-muted)] hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              {grouped.total === 0 ? (
                <p className="px-2 py-3 text-xs text-[var(--nav-muted)]">
                  {searchQuery ? 'No matching chats found.' : 'No saved chats yet.'}
                </p>
              ) : (
                GROUP_ORDER.map((groupName) => {
                  const items = grouped.buckets[groupName];
                  if (!items.length) return null;
                  return (
                    <div key={groupName} className="mb-3">
                      <div className="px-2 pb-1 text-[11px] font-medium text-[var(--nav-muted)]">
                        {groupName}
                      </div>
                      <div className="flex flex-col gap-0.5">
                        {items.map((chat) => {
                          const isActive = activeView === 'chat' && activeChatId === chat.id;
                          return (
                            <div
                              key={chat.id}
                              className={`group flex items-center rounded-[7px] border transition-colors ${
                                isActive
                                  ? 'border-white/15 bg-[var(--nav-hover)]'
                                  : 'border-transparent hover:bg-[var(--nav-hover)]'
                              }`}
                            >
                              {editingId === chat.id ? (
                                <input
                                  type="text"
                                  value={editingTitle}
                                  onChange={(e) => setEditingTitle(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') commitRename();
                                    if (e.key === 'Escape') setEditingId(null);
                                  }}
                                  onBlur={commitRename}
                                  autoFocus
                                  maxLength={60}
                                  aria-label="Edit conversation title"
                                  className="mx-1.5 my-1 h-7 flex-1 rounded-[5px] border border-white/40 bg-[var(--nav-surface)] px-2 text-xs text-white focus:outline-none"
                                />
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onSelectChat(chat.id);
                                      onClose();
                                    }}
                                    className={`h-8.5 flex-1 truncate px-2 text-left text-[12.5px] ${
                                      isActive
                                        ? 'font-medium text-white'
                                        : 'text-[#c4cddb] group-hover:text-white'
                                    }`}
                                  >
                                    {chat.title}
                                  </button>
                                  <div className="hidden items-center gap-0.5 pr-1 group-focus-within:flex group-hover:flex">
                                    <button
                                      type="button"
                                      onClick={() => startRename(chat)}
                                      aria-label={`Rename ${chat.title}`}
                                      title="Rename"
                                      className="grid h-6 w-6 place-items-center rounded-[5px] text-[var(--nav-muted)] hover:bg-white/10 hover:text-white"
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onDeleteChat(chat.id)}
                                      aria-label={`Delete ${chat.title}`}
                                      title="Delete"
                                      className="grid h-6 w-6 place-items-center rounded-[5px] text-[var(--nav-muted)] hover:bg-white/10 hover:text-[#ff9aa6]"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          ) : effectiveRole === 'TEACHER' ? (
            <div className="rounded-[8px] border border-[var(--nav-line)] bg-[var(--nav-surface)] p-3 text-[11.5px] leading-relaxed text-[var(--nav-muted)]">
              <p className="font-semibold text-[var(--nav-ink)]">Faculty Submission Rules</p>
              <p className="mt-1.5">
                Official PDFs enter private quarantine, pass ClamAV screening, and require Admin
                approval before reaching student answers.
              </p>
            </div>
          ) : (
            <div className="rounded-[8px] border border-[var(--nav-line)] bg-[var(--nav-surface)] p-3 text-[11.5px] leading-relaxed text-[var(--nav-muted)]">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--nav-ink)]">
                <ShieldAlert className="h-3.5 w-3.5 text-[#f2b45c]" />
                <span>Privacy Boundary Active</span>
              </div>
              <p className="mt-1.5">
                Private student notes and personal conversations are excluded from Admin navigation
                and governance views.
              </p>
            </div>
          )}
        </div>

        {/* Role Preview Switcher (unauthenticated UI preview only) + Profile Footer */}
        <div className="mt-auto flex shrink-0 flex-col gap-2 border-t border-[var(--nav-line)] pt-2.5">
          {!authenticatedUser && !isVerifyingAuth && (
            <>
              <div className="flex items-center justify-between px-1 text-[11px] text-[var(--nav-muted)]">
                <span>Preview role</span>
                <span>Demo only</span>
              </div>
              <div
                role="group"
                aria-label="Preview user role"
                className="grid grid-cols-3 gap-0.5 rounded-[7px] border border-[var(--nav-line)] bg-[var(--nav-surface)] p-0.5"
              >
                {(['STUDENT', 'TEACHER', 'ADMIN'] as UserRole[]).map((role) => (
                  <button
                    key={role}
                    type="button"
                    aria-pressed={activeRole === role}
                    onClick={() => onChangeRole(role)}
                    className={`h-7 rounded-[5px] text-[11.5px] font-medium whitespace-nowrap transition-colors ${
                      activeRole === role
                        ? 'bg-white text-[#0d1017] shadow-sm'
                        : 'text-[var(--nav-muted)] hover:text-white'
                    }`}
                  >
                    {role[0] + role.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
            </>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex min-h-[42px] min-w-0 flex-1 items-center gap-2.5 rounded-[7px] p-1.5 text-left transition-colors hover:bg-[var(--nav-hover)]"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/25 bg-[linear-gradient(135deg,#232b3a_0%,#111620_100%)] text-xs font-semibold text-white">
                {initials}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-semibold text-[var(--nav-ink)]">
                  {displayName}
                </span>
                <span className="block truncate text-[11px] text-[var(--nav-muted)]">
                  {isVerifyingAuth
                    ? 'Verifying session…'
                    : authenticatedUser
                      ? `${roleLabel} · Verified session`
                      : `${roleLabel} · Local preview`}
                </span>
              </span>
              <Settings className="h-4 w-4 shrink-0 text-[var(--nav-muted)]" />
            </button>
            {authenticatedUser && onSignOut ? (
              <button
                type="button"
                onClick={onSignOut}
                title="Sign out"
                aria-label="Sign out"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-[7px] border border-transparent text-[var(--nav-muted)] transition-colors hover:border-[var(--nav-line)] hover:bg-[var(--nav-hover)] hover:text-white"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                title="Sign in"
                aria-label="Open authentication dialog"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-[7px] border border-transparent text-[var(--nav-muted)] transition-colors hover:border-[var(--nav-line)] hover:bg-[var(--nav-hover)] hover:text-white"
              >
                <LogIn className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
