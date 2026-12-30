import { ExternalLink, FileText, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Citation } from '../../types/campusgenie';
import { apiClient } from '../../utils/apiClient';

interface CitationPreviewModalProps {
  citation: Citation | null;
  onClose: () => void;
}

interface SourceDetails {
  title: string;
  documentType: string;
  sourceType: 'PDF' | 'MANUAL';
  version: string;
  sourceTitle?: string;
  sourceUrl?: string;
  pageOrSection?: string;
  pageCount?: number;
  chunkCount?: number;
}

export function CitationPreviewModal({ citation, onClose }: CitationPreviewModalProps) {
  const [sourceDetails, setSourceDetails] = useState<SourceDetails | null>(null);

  useEffect(() => {
    setSourceDetails(null);
    if (!citation || !citation.verified || citation.isPreview) return;
    let active = true;
    apiClient
      .get<{ source: SourceDetails }>(
        `/knowledge/sources/${encodeURIComponent(citation.sourceId)}`,
      )
      .then((res) => {
        if (active && res?.source) {
          setSourceDetails(res.source);
        }
      })
      .catch(() => {
        // Excerpt from citation response remains visible even if metadata lookup is unavailable.
      });
    return () => {
      active = false;
    };
  }, [citation]);

  if (!citation) return null;

  const isSafeExternalUrl =
    sourceDetails?.sourceUrl && /^https?:\/\//i.test(sourceDetails.sourceUrl);

  return (
    <div
      className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="citation-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 text-[var(--ink)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--teal-soft)] text-[var(--teal)]">
              <FileText className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2
                id="citation-modal-title"
                className="font-display text-lg font-semibold leading-tight"
              >
                {citation.documentTitle}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                {[
                  sourceDetails?.documentType ?? null,
                  citation.version ? `Version ${citation.version}` : null,
                  citation.pageNumber ? `Page ${citation.pageNumber}` : null,
                  sourceDetails?.pageOrSection || citation.sectionTitle || null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Approved college source'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source preview"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--line)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-4 text-sm leading-relaxed text-[var(--ink-secondary)] whitespace-pre-wrap">
          {citation.excerpt ||
            'Verified approved college record retrieved for KLE College of BCA, Gokak.'}
        </div>

        {sourceDetails?.sourceTitle && (
          <p className="mt-3 text-xs text-[var(--muted)]">
            Evidence reference:{' '}
            <span className="font-medium text-[var(--ink-secondary)]">
              {sourceDetails.sourceTitle}
            </span>
          </p>
        )}

        {isSafeExternalUrl && (
          <a
            href={sourceDetails!.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline"
          >
            <span>Open official reference link</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}

        <p className="mt-4 text-xs text-[var(--muted)]">
          {citation.verified && !citation.isPreview
            ? 'Verified approved college source retrieved from the KLE College of BCA, Gokak knowledge index.'
            : 'Local preview record — sign in to query live verified college knowledge.'}
        </p>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-4 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-subtle)]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
