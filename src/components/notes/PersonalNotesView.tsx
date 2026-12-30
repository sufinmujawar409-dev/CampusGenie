import { Lock, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { COLLEGE_ID, PersonalNote } from '../../types/campusgenie';

interface PersonalNotesViewProps {
  notes: PersonalNote[];
  onSaveNote: (note: PersonalNote) => void;
  onDeleteNote: (noteId: string) => void;
  onRunAiPreview: (note: PersonalNote, mode: 'summarize' | 'explain') => void;
}

export function PersonalNotesView({
  notes,
  onSaveNote,
  onDeleteNote,
  onRunAiPreview,
}: PersonalNotesViewProps) {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(notes[0]?.id ?? null);
  const [aiPreview, setAiPreview] = useState<{ mode: string; text: string } | null>(null);

  const [title, setTitle] = useState(notes[0]?.title ?? '');
  const [subject, setSubject] = useState(notes[0]?.subject ?? '');
  const [tagsInput, setTagsInput] = useState((notes[0]?.tags ?? []).join(', '));
  const [content, setContent] = useState(notes[0]?.content ?? '');

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .filter(
        (n) =>
          !q ||
          n.title.toLowerCase().includes(q) ||
          n.subject.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q)),
      );
  }, [notes, search]);

  const selectNote = (note: PersonalNote) => {
    setSelectedId(note.id);
    setTitle(note.title);
    setSubject(note.subject);
    setTagsInput(note.tags.join(', '));
    setContent(note.content);
    setAiPreview(null);
  };

  const handleNewNote = () => {
    setSelectedId(null);
    setTitle('');
    setSubject('');
    setTagsInput('');
    setContent('');
    setAiPreview(null);
  };

  const handleSave = () => {
    if (!title.trim() || !content.trim()) return;
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const now = Date.now();
    const existing = notes.find((n) => n.id === selectedId);
    const saved: PersonalNote = {
      id: existing ? existing.id : `note-${now}`,
      collegeId: COLLEGE_ID,
      userId: 'demo-student',
      title: title.trim(),
      subject: subject.trim() || 'General',
      content: content.trim(),
      tags,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };
    onSaveNote(saved);
    setSelectedId(saved.id);
  };

  const handleDelete = (id: string) => {
    onDeleteNote(id);
    if (selectedId === id) {
      handleNewNote();
    }
  };

  const runPreview = (mode: 'summarize' | 'explain') => {
    const activeNote = notes.find((n) => n.id === selectedId);
    if (!activeNote) return;
    onRunAiPreview(activeNote, mode);
    if (mode === 'summarize') {
      const snippet = activeNote.content.split('.').slice(0, 2).join('. ').trim();
      setAiPreview({
        mode: 'Summary preview (local demo — not Gemini)',
        text: `Key takeaway from "${activeNote.title}": ${snippet}${snippet.endsWith('.') ? '' : '.'}`,
      });
    } else {
      setAiPreview({
        mode: 'Explanation preview (local demo — not Gemini)',
        text: `This private note under ${activeNote.subject} highlights concepts for personal revision. In the connected app, Gemini will explain only the note you select without adding it to official college documents.`,
      });
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-7 sm:px-8 sm:py-9">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
        <div>
          <p className="mb-1 text-xs font-medium text-[var(--muted)]">
            Private Student Workspace · Separate from official RAG
          </p>
          <h1 className="font-display text-[clamp(1.75rem,2.8vw,2.3rem)] font-semibold leading-tight tracking-[-0.02em]">
            Personal Study Notes
          </h1>
          <p className="mt-1 max-w-[62ch] text-sm text-[var(--muted)]">
            Create, search, and tag private revision notes. Local demo notes stay in this browser and are never visible in Admin screens or treated as official college policy.
          </p>
        </div>

        <button
          type="button"
          onClick={handleNewNote}
          className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-4 w-4" />
          <span>New note</span>
        </button>
      </div>

      {/* Privacy Notice */}
      <div className="mb-5 flex items-center gap-2.5 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-4 py-2.5 text-xs text-[var(--ink-secondary)]">
        <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--teal)]" />
        <span>
          Privacy notice: Personal notes are strictly local demo data in Stage 3 (not connected to the live backend). Notes are never indexed into official college documents or cited as college rules.
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[300px_1fr]">
        {/* Notes list */}
        <div className="flex flex-col rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3.5">
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search notes, subject, tags"
              aria-label="Search notes"
              className="h-9 w-full rounded-lg border border-[var(--line)] bg-[var(--bg)] pl-8 pr-3 text-xs text-[var(--ink)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            {filteredNotes.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-[var(--muted)]">
                No matching notes found.
              </p>
            ) : (
              filteredNotes.map((note) => {
                const isSelected = note.id === selectedId;
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => selectNote(note)}
                    className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-transparent hover:bg-[var(--surface-subtle)]'
                    }`}
                  >
                    <span className="line-clamp-1 text-[13.5px] font-semibold text-[var(--ink)]">
                      {note.title}
                    </span>
                    <span className="mt-0.5 text-[11.5px] text-[var(--muted)]">
                      {note.subject}
                      {note.tags.length > 0 ? ` · ${note.tags.join(', ')}` : ''}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Editor */}
        <div className="flex flex-col rounded-xl border border-[var(--line)] bg-[var(--surface)] p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="note-title" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                Title
              </label>
              <input
                id="note-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Operating Systems Unit 2"
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="note-subject" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
                Subject
              </label>
              <input
                id="note-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g., Operating Systems"
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 text-sm"
              />
            </div>
          </div>

          <div className="mt-3">
            <label htmlFor="note-tags" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
              Tags (comma separated)
            </label>
            <input
              id="note-tags"
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="e.g., unit-2, revision, exam"
              className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-3 text-sm"
            />
          </div>

          <div className="mt-3">
            <label htmlFor="note-content" className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]">
              Note content
            </label>
            <textarea
              id="note-content"
              rows={8}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write your private study notes here..."
              className="w-full resize-y rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] p-3 text-sm leading-relaxed"
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!selectedId}
                onClick={() => runPreview('summarize')}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line-strong)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Summarize (preview)</span>
              </button>
              <button
                type="button"
                disabled={!selectedId}
                onClick={() => runPreview('explain')}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line-strong)] px-3 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Explain (preview)</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              {selectedId && (
                <button
                  type="button"
                  onClick={() => handleDelete(selectedId)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line)] px-3 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSave}
                disabled={!title.trim() || !content.trim()}
                className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                Save local note
              </button>
            </div>
          </div>

          {aiPreview && (
            <div className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-4 text-xs leading-relaxed text-[var(--ink-secondary)]">
              <p className="mb-1 font-semibold text-[var(--accent)]">{aiPreview.mode}</p>
              <p>{aiPreview.text}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
