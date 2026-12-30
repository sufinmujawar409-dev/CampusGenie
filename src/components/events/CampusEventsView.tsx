import { Calendar, CheckCircle2, MapPin, Plus, RefreshCw, Send, Trash2, X, XCircle } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { CampusEvent, COLLEGE_ID, UserRole } from '../../types/campusgenie';
import { apiClient, ApiError } from '../../utils/apiClient';

interface BackendEventRecord {
  id: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  venue: string;
  organizer: string;
  status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'ARCHIVED';
  createdBy: string;
  submittedAt?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  rejectionReason?: string | null;
  publishedAt?: string | null;
  department?: string | null;
  targetAudience?: string | null;
  updatedAt: string;
}

interface CampusEventsViewProps {
  role: UserRole;
  isAuthenticated?: boolean;
  events: CampusEvent[];
  onSaveEvent: (event: CampusEvent) => void;
  onDeleteEvent: (id: string) => void;
  onNotify: (msg: string) => void;
}

export function CampusEventsView({
  role,
  isAuthenticated = false,
  events: previewEvents,
  onSaveEvent,
  onDeleteEvent,
  onNotify,
}: CampusEventsViewProps) {
  const canManage = role === 'TEACHER' || role === 'ADMIN';
  const isAdmin = role === 'ADMIN';

  const [liveEvents, setLiveEvents] = useState<BackendEventRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('12:00');
  const [venue, setVenue] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [department, setDepartment] = useState('');
  const [targetAudience, setTargetAudience] = useState('');

  // Rejection modal state
  const [rejectingEventId, setRejectingEventId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  const loadLiveEvents = async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.get<{ events: BackendEventRecord[] }>(
        isAdmin || role === 'TEACHER' ? '/events?all=true' : '/events'
      );
      setLiveEvents(Array.isArray(res?.events) ? res.events : []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load events.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      void loadLiveEvents();
    }
  }, [isAuthenticated, role]);

  const handleCreateEvent = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !startDate || !venue.trim()) return;
    const finalEndDate = endDate.trim() || startDate;

    if (!isAuthenticated) {
      onSaveEvent({
        id: `evt-preview-${Date.now()}`,
        collegeId: COLLEGE_ID,
        title: title.trim(),
        description: description.trim() || 'Preview event draft.',
        eventDate: startDate,
        startTime,
        endTime,
        venue: venue.trim(),
        organizer: organizer.trim() || 'Department Preview',
        status: 'DRAFT',
        published: false,
        createdBy: role,
        updatedAt: Date.now(),
        isPreviewPlaceholder: true,
      });
      onNotify('Local preview event saved.');
      resetForm();
      setEditorOpen(false);
      return;
    }

    try {
      const res = await apiClient.post<{ event: BackendEventRecord }>('/events', {
        title: title.trim(),
        description: description.trim() || 'Campus event.',
        startDate,
        endDate: finalEndDate,
        startTime,
        endTime,
        venue: venue.trim(),
        organizer: organizer.trim() || 'KLE BCA',
        status: 'DRAFT',
        department: department.trim() || undefined,
        targetAudience: targetAudience.trim() || undefined,
      });
      if (res?.event) {
        setLiveEvents((prev) => [res.event, ...prev]);
        onNotify('Event draft created successfully.');
      }
      resetForm();
      setEditorOpen(false);
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Failed to create event.');
    }
  };

  const handleSubmitForApproval = async (id: string) => {
    if (!isAuthenticated) return;
    try {
      const res = await apiClient.post<{ event: BackendEventRecord }>(
        `/events/${encodeURIComponent(id)}/submit`,
        {}
      );
      if (res?.event) {
        setLiveEvents((prev) => prev.map((ev) => (ev.id === id ? res.event : ev)));
        onNotify('Event submitted for Admin approval.');
      }
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Failed to submit event.');
    }
  };

  const handleApproveEvent = async (id: string) => {
    if (!isAuthenticated || !isAdmin) return;
    try {
      const res = await apiClient.post<{ event: BackendEventRecord }>(
        `/events/${encodeURIComponent(id)}/approve`,
        {}
      );
      if (res?.event) {
        setLiveEvents((prev) => prev.map((ev) => (ev.id === id ? res.event : ev)));
        onNotify('Event approved and published.');
      }
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Approval failed.');
    }
  };

  const handleRejectEvent = async (id: string) => {
    if (!isAuthenticated || !isAdmin || !rejectionReason.trim()) return;
    try {
      const res = await apiClient.post<{ event: BackendEventRecord }>(
        `/events/${encodeURIComponent(id)}/reject`,
        { reason: rejectionReason.trim() }
      );
      if (res?.event) {
        setLiveEvents((prev) => prev.map((ev) => (ev.id === id ? res.event : ev)));
        onNotify('Event rejected with feedback.');
        setRejectingEventId(null);
        setRejectionReason('');
      }
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Rejection failed.');
    }
  };

  const handleDeleteEvent = async (id: string) => {
    if (!isAuthenticated) {
      onDeleteEvent(id);
      return;
    }
    try {
      await apiClient.delete(`/events/${encodeURIComponent(id)}`);
      setLiveEvents((prev) => prev.filter((ev) => ev.id !== id));
      onNotify('Event deleted.');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Deletion failed.');
    }
  };

  const resetForm = () => {
    setTitle('');
    setDescription('');
    setStartDate('');
    setEndDate('');
    setVenue('');
    setOrganizer('');
    setDepartment('');
    setTargetAudience('');
  };

  const displayList = isAuthenticated ? liveEvents : previewEvents.map((e) => ({
    id: e.id,
    title: e.title,
    description: e.description,
    startDate: e.eventDate,
    endDate: e.eventDate,
    startTime: e.startTime,
    endTime: e.endTime,
    venue: e.venue,
    organizer: e.organizer,
    status: e.status as any,
    createdBy: e.createdBy,
    updatedAt: String(e.updatedAt),
  }));

  const pendingApprovalEvents = displayList.filter((e) => e.status === 'PENDING_APPROVAL');
  const otherEvents = displayList.filter((e) => role === 'STUDENT' ? e.status === 'APPROVED' : true);

  return (
    <div className="mx-auto w-full max-w-[1140px] flex-1 px-4 py-7 sm:px-8 sm:py-9">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
        <div>
          <p className="mb-1 text-xs font-medium text-[var(--teal)]">
            KLE College of BCA, Gokak · Campus Schedule Governance
          </p>
          <h1 className="font-display text-[clamp(1.75rem,2.8vw,2.3rem)] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)]">
            Campus Events
          </h1>
          <p className="mt-1 max-w-[62ch] text-sm text-[var(--muted)]">
            {role === 'STUDENT'
              ? 'Showing officially approved campus events and activities.'
              : 'Teachers can submit event drafts for Admin review and approval before publication.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated && (
            <button
              type="button"
              onClick={() => void loadLiveEvents()}
              disabled={loading}
              className="cg-btn cg-btn-ghost h-9 px-3 text-xs font-semibold"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}

          {canManage && (
            <button
              type="button"
              onClick={() => setEditorOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-4 w-4" />
              <span>Create Event Draft</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-5 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-4 py-2.5 text-xs text-[var(--danger)]">
          {error}
        </div>
      )}

      {/* Admin Approval Queue Section */}
      {isAdmin && pendingApprovalEvents.length > 0 && (
        <section aria-label="Admin Event Approval Queue" className="mb-8 rounded-2xl border border-[var(--amber)]/40 bg-[var(--amber-soft)]/20 p-5 shadow-[var(--shadow-sm)]">
          <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
            <h2 className="font-display text-base font-semibold text-[var(--ink)]">
              Admin Event Approval Queue ({pendingApprovalEvents.length})
            </h2>
            <span className="font-mono-tabular text-xs font-medium text-[var(--amber)]">Requires Sign-off</span>
          </div>

          <div className="mt-4 space-y-3">
            {pendingApprovalEvents.map((ev) => (
              <div key={ev.id} className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular rounded bg-[var(--amber)]/20 px-2 py-0.5 text-[10px] font-bold text-[var(--amber)]">
                      PENDING APPROVAL
                    </span>
                    <span className="text-xs text-[var(--muted)]">By: {ev.createdBy}</span>
                  </div>
                  <h3 className="font-display mt-1 text-base font-semibold text-[var(--ink)]">{ev.title}</h3>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">{ev.description}</p>
                  <p className="font-mono-tabular mt-2 text-xs text-[var(--ink-secondary)]">
                    {ev.startDate} · {ev.startTime}–{ev.endTime} · {ev.venue} ({ev.organizer})
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleApproveEvent(ev.id)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--teal)] px-3 text-xs font-semibold text-white hover:opacity-90"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Approve</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRejectingEventId(ev.id)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger)] hover:text-white"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {otherEvents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--line-strong)] bg-[var(--surface)] px-6 py-14 text-center">
          <h2 className="font-display text-xl font-semibold text-[var(--ink)]">
            No events found
          </h2>
          <p className="mx-auto mt-2 max-w-[48ch] text-sm text-[var(--muted)]">
            {role === 'STUDENT'
              ? 'No approved campus events are currently scheduled.'
              : 'Create an event draft and submit it for Admin approval.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {otherEvents.map((eventItem) => {
            const ev = eventItem as unknown as BackendEventRecord;
            const isApproved = ev.status === 'APPROVED';
            const isPending = ev.status === 'PENDING_APPROVAL';
            const isRejected = ev.status === 'REJECTED';
            const isDraft = ev.status === 'DRAFT';

            return (
              <article
                key={ev.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`font-mono-tabular rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                          isApproved
                            ? 'bg-[var(--teal-soft)] text-[var(--teal)]'
                            : isPending
                              ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
                              : isRejected
                                ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                                : 'bg-[var(--surface-subtle)] text-[var(--muted)]'
                        }`}
                      >
                        {ev.status.replace('_', ' ')}
                      </span>
                      {ev.department && (
                        <span className="rounded bg-[var(--surface-subtle)] px-2 py-0.5 text-[10px] text-[var(--ink-secondary)]">
                          {ev.department}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {canManage && isDraft && isAuthenticated && (
                        <button
                          type="button"
                          onClick={() => void handleSubmitForApproval(ev.id)}
                          title="Submit for Admin approval"
                          className="inline-flex h-7 items-center gap-1 rounded bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white hover:opacity-90"
                        >
                          <Send className="h-3 w-3" />
                          <span>Submit</span>
                        </button>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteEvent(ev.id)}
                          aria-label={`Delete ${ev.title}`}
                          className="grid h-7 w-7 place-items-center rounded text-[var(--muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <h3 className="font-display mt-2 text-base font-semibold text-[var(--ink)]">
                    {ev.title}
                  </h3>
                  <p className="mt-1 text-sm text-[var(--ink-secondary)]">{ev.description}</p>

                  {isRejected && ev.rejectionReason && (
                    <div className="mt-3 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
                      <strong>Rejection Feedback:</strong> {ev.rejectionReason}
                    </div>
                  )}
                </div>

                <div className="space-y-1 border-t border-[var(--line)] pt-3 text-xs text-[var(--muted)]">
                  <p className="font-mono-tabular flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5" />
                    {ev.startDate}
                    {ev.endDate && ev.endDate !== ev.startDate ? ` to ${ev.endDate}` : ''} · {ev.startTime} – {ev.endTime}
                  </p>
                  <p className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5" />
                    {ev.venue} · {ev.organizer}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create Event Modal */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-5"
          role="dialog"
          aria-modal="true"
          onClick={() => setEditorOpen(false)}
        >
          <form
            onSubmit={handleCreateEvent}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-xl font-semibold">Create Event Draft</h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-[var(--muted)]">
              Created as a Draft. You can submit it for Admin review before publication.
            </p>

            <div className="space-y-3.5 text-sm">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">Event Title</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Annual Coding Hackathon 2025"
                  className="cg-input h-9.5 w-full px-3 text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">Description</label>
                <textarea
                  rows={3}
                  required
                  maxLength={1500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Detailed schedule and guidelines..."
                  className="cg-input w-full p-3 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">Start Date</label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="font-mono-tabular cg-input h-9.5 w-full px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">End Date</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="font-mono-tabular cg-input h-9.5 w-full px-3 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">Start Time</label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="font-mono-tabular cg-input h-9.5 w-full px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">End Time</label>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="font-mono-tabular cg-input h-9.5 w-full px-3 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">Venue</label>
                  <input
                    type="text"
                    required
                    maxLength={160}
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    placeholder="e.g., Seminar Hall 2"
                    className="cg-input h-9.5 w-full px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">Organizer</label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={organizer}
                    onChange={(e) => setOrganizer(e.target.value)}
                    placeholder="e.g., BCA Department"
                    className="cg-input h-9.5 w-full px-3 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">Department (Optional)</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="e.g., Computer Applications"
                    className="cg-input h-9.5 w-full px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">Target Audience (Optional)</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={targetAudience}
                    onChange={(e) => setTargetAudience(e.target.value)}
                    placeholder="e.g., BCA Sem 4 & 6"
                    className="cg-input h-9.5 w-full px-3 text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="cg-btn cg-btn-ghost h-9 px-4 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cg-btn cg-btn-solid h-9 px-5 text-xs font-semibold"
              >
                Save Draft
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Rejection Reason Modal */}
      {rejectingEventId && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-5"
          role="dialog"
          aria-modal="true"
          onClick={() => setRejectingEventId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <h3 className="font-display text-lg font-semibold text-[var(--ink)]">Reject Event Submission</h3>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Provide a clear reason for rejection so the faculty organizer can make necessary corrections.
            </p>
            <textarea
              rows={3}
              required
              maxLength={500}
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Enter rejection reason..."
              className="cg-input mt-3 w-full p-3 text-xs"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectingEventId(null)}
                className="cg-btn cg-btn-ghost h-9 px-4 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!rejectionReason.trim()}
                onClick={() => void handleRejectEvent(rejectingEventId)}
                className="cg-btn h-9 rounded-lg bg-[var(--danger)] px-4 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
