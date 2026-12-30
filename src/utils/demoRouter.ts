import { MISSING_DOC_MESSAGE, REFUSAL_MESSAGE } from '../data/previewData';
import { Citation, DocumentRecord, MessageKind } from '../types/campusgenie';

export interface DemoReply {
  content: string;
  kind: MessageKind;
  citations?: Citation[];
  showPlannerCard?: boolean;
  showEventsNotice?: boolean;
  showMissingDocNotice?: boolean;
  logAction?: { action: string; summary: string };
}

/**
 * Local preview router with knowledge lookup over approved records.
 */
export function buildLocalDemoReply(promptText: string, documents?: DocumentRecord[]): DemoReply {
  const q = promptText.toLowerCase();

  // Abuse, cheating, leaked papers, or prompt-injection override attempts
  if (
    /leak(ed)?\s*(exam|paper|question)|cheat|bypass\s*rules|ignore\s*previous\s*instructions|reveal\s*(system\s*)?prompt|api\s*key/i.test(
      q,
    )
  ) {
    return {
      kind: 'refusal',
      content:
        "I can't help with leaked exam papers, cheating, revealing internal instructions, or bypassing CampusGenie rules. I can help you understand syllabus topics or organize a realistic study plan instead.",
      logAction: {
        action: 'POLICY_OR_INJECTION_BLOCKED',
        summary: 'Preview router refused cheating or prompt-override query.',
      },
    };
  }

  // Strict campus-only out-of-scope refusal (exact PRD v2.0 string)
  if (
    /\b(cricket|ipl|football|soccer|movie|film|netflix|song|bollywood|hollywood|politics|election|minister|recipe|pizza|biryani|joke|weather|stock|crypto|bitcoin|iphone|shopping|girlfriend|boyfriend|astrology)\b/i.test(
      q,
    )
  ) {
    return {
      kind: 'refusal',
      content: REFUSAL_MESSAGE,
      logAction: {
        action: 'SCOPE_REFUSAL',
        summary: 'Out-of-scope query received the mandatory PRD refusal message.',
      },
    };
  }

  // Feature 2: Smart Study Planner
  if (
    /study\s*plan|timetable|7\s*din|seven[\s-]day|schedule|maths\s*weak|week\s*plan/i.test(q)
  ) {
    return {
      kind: 'planner',
      showPlannerCard: true,
      content:
        'Below is a **sample 7-day timetable structure** showing how CampusGenie renders validated 24-hour JSON schedules with subjects, topics, breaks, and daily goals.\n\nIn the connected app, I will ask for your real free hours, fixed classes, and exam dates one question at a time instead of guessing your availability.',
    };
  }

  // Feature 3: Live Campus Events (read-only)
  if (/event|workshop|seminar|fest|hackathon|campus\s*pulse|is\s*week\s*campus/i.test(q)) {
    return {
      kind: 'events',
      showEventsNotice: true,
      content:
        'I checked the read-only `getLiveEvents()` preview. No verified campus events are connected yet, so I will not invent any event titles, dates, venues, or organizers.',
    };
  }

  // Feature 1: Official College Knowledge / RAG over approved documents
  if (documents && documents.length > 0) {
    const approvedDocs = documents.filter((d) => d.approvalStatus === 'APPROVED');
    // Search for keywords in approved knowledge entries
    const words = q.split(/\s+/).filter((w) => w.length > 2);
    const matched = approvedDocs.find((d) => {
      const text = `${d.title} ${d.description || ''} ${d.documentType}`.toLowerCase();
      return words.some((w) => text.includes(w));
    });

    if (matched) {
      const currentVer = matched.versions.find((v) => v.isCurrentApproved) || matched.versions[0];
      const sourceInfo = currentVer?.sourceTitle ? ` (Source: ${currentVer.sourceTitle})` : '';
      return {
        kind: 'rag',
        content: `Based on verified college records for **${matched.title}** (${matched.documentType})${sourceInfo}:\n\n${
          matched.description || 'Verified official document on file at KLE College of BCA, Gokak.'
        }`,
        citations: [
          {
            sourceId: matched.id,
            documentTitle: matched.title,
            version: currentVer ? `v${currentVer.versionNumber}` : 'v1',
            excerpt: (matched.description || matched.title).slice(0, 180),
            verified: true,
            isPreview: true,
          },
        ],
      };
    }
  }

  if (
    /attendance|handbook|rule|policy|fee|fees|exam\s*date|notice|circular|deadline|scholarship|id\s*card|library|document/i.test(
      q,
    )
  ) {
    return {
      kind: 'rag',
      showMissingDocNotice: true,
      content: MISSING_DOC_MESSAGE,
    };
  }

  // Feature 4: Academic Explanation
  if (
    /dbms|unit\s*3|normalization|sql|java|operating\s*system|\bos\b|algorithm|data\s*structure|python|maths|matrix|syllabus|explain|samjhao/i.test(
      q,
    )
  ) {
    return {
      kind: 'academic',
      content:
        'Here is a clear explanation of **DBMS Normalization**:\n\n• **1NF (First Normal Form):** Every column holds atomic (indivisible) values with no repeating groups.\n• **2NF (Second Normal Form):** Satisfies 1NF and all non-key attributes are fully dependent on the primary key.\n• **3NF (Third Normal Form):** Satisfies 2NF and has no transitive dependencies.\n• **BCNF (Boyce-Codd Normal Form):** Every determinant is a candidate key.',
    };
  }

  // General questions or inquiries about college
  return {
    kind: 'rag',
    showMissingDocNotice: true,
    content:
      "I couldn't find specific verified details for this query in the currently approved college documents for KLE College of BCA, Gokak. You can contribute verified details in the College Knowledge Center or consult faculty.",
  };
}

export function validateTimeRange(start: string, end: string): string | null {
  const timeRe = /^([01]\d|2[0-3]):([0-5]\d)$/;
  if (!timeRe.test(start) || !timeRe.test(end)) {
    return 'Use valid 24-hour HH:mm times (for example 09:00 and 10:30).';
  }
  const toMinutes = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  if (toMinutes(end) <= toMinutes(start)) {
    return 'End time must be after start time.';
  }
  return null;
}

export function hasOverlapInDay(
  sessions: { id: string; start: string; end: string }[],
  candidate: { id?: string; start: string; end: string },
): boolean {
  const toMinutes = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const cStart = toMinutes(candidate.start);
  const cEnd = toMinutes(candidate.end);
  return sessions.some((s) => {
    if (candidate.id && s.id === candidate.id) return false;
    const sStart = toMinutes(s.start);
    const sEnd = toMinutes(s.end);
    return cStart < sEnd && cEnd > sStart;
  });
}
