import { CitationRef } from '../types/domain';
import { MISSING_DOC_MESSAGE, REFUSAL_MESSAGE } from '../utils/apiResponse';

const OUT_OF_SCOPE_PATTERNS = [
  /\b(cricket|ipl|virat|dhoni|rohit|football|fifa|soccer|nba|tennis|match score|world cup)\b/i,
  /\b(movie|film|bollywood|hollywood|web series|netflix|trailer|song|music|lyric|singer|actor|actress|celebrity)\b/i,
  /\b(recipe|biryani|cooking|bake|cake|pizza|burger|pasta|maggi|chai recipe|restaurant)\b/i,
  /\b(stock market|stocks|share market|crypto|bitcoin|ethereum|forex|trading tips|mutual fund)\b/i,
  /\b(weather|forecast|temperature in|horoscope|astrology|zodiac|politics|election|prime minister|president|gossip|joke|shayari|love letter|poem about)\b/i,
  /\b(flight|hotel|vacation|tourist place|itinerary|buy a phone|best laptop under|gaming pc)\b/i,
];

const CAMPUS_SCOPE_HINTS = [
  /\b(college|campus|bca|kle|gokak|exam|syllabus|handbook|semester|sem\b|timetable|study|note|notes|event|events|fest|attendance|fee|fees|library|lab|internal|assignment|project|faculty|teacher|student|admin|department|holiday|calendar|placement|seminar|workshop|hackathon|scholarship|admission|result|hall ticket|grade|passing|rule|policy|notice|announcement)\b/i,
  /\b(dbms|rdbms|sql|mysql|mongodb|java|python|c\+\+|c language|html|css|javascript|typescript|react|node|express|dsa|data structure|algorithm|linked list|stack|queue|tree|graph|sorting|binary search|os|operating system|deadlock|paging|cpu scheduling|network|tcp|udp|http|osi|oop|inheritance|polymorphism|abstraction|encapsulation|normalization|acid|big o|complexity|software engineering|sdlc|math|discrete|statistics|accounting|english grammar)\b/i,
];

const EVENT_QUERY_HINTS = [
  /\b(event|events|fest|hackathon|seminar|workshop|webinar|program|programs|activity|activities|competition|upcoming|this week|this month|next week|schedule.*event|college.*happening)\b/i,
];

/**
 * Matches queries asking specifically for official KLE College of BCA / Gokak
 * policies, rules, dates, fees, attendance thresholds, exam schedules, or
 * syllabus/handbook clauses. In Stage 6 (before RAG), these MUST deterministically
 * return the exact MISSING_DOC_MESSAGE with zero citations.
 */
const OFFICIAL_COLLEGE_FACT_PATTERNS = [
  /\b(attendance\s*(requirement|policy|rule|percentage|minimum|shortage|condonation|kitni|kitna|criteria))\b/i,
  /\b(minimum\s+attendance|75%|80%|mandatory\s+attendance)\b/i,
  /\b(tuition\s*fee|exam\s*fee|semester\s*fee|college\s*fee|admission\s*fee|hostel\s*fee|fee\s*structure|fees?\s*(kitni|kitna|amount|last date|due|deadline|kya))\b/i,
  /\b(exam\s*(date|dates|time\s*table|timetable|schedule|fee|form|last date|hall\s*ticket|admit\s*card|result|notice|pattern|rule|rules|passing\s*marks))\b/i,
  /\b(internal\s*(marks|assessment|exam|test)\s*(date|dates|rule|policy|weightage|kitne))\b/i,
  /\b(college\s*(handbook|rule|rules|policy|policies|timing|timings|holiday|holidays|calendar|dress\s*code|uniform|id\s*card|bus|transport|hostel|scholarship|refund|fine|penalty))\b/i,
  /\b(kle\s*(college)?|gokak)\b.*\b(fee|fees|rule|rules|policy|policies|date|dates|timing|timings|attendance|holiday|exam|admission|syllabus|handbook|scholarship|principal|hod|contact|number|address|percentage|passing|marks|credit)\b/i,
  /\b(handbook|official\s*(syllabus|notice|document|circular|calendar|guideline))\b/i,
  /\b(academic\s*calendar|last\s*date\s*(of|for|to)\s*(fee|exam|admission|form|submission|project))\b/i,
  /\b(passing\s*(marks|percentage|criteria)|revaluation\s*(fee|date|rule)|backlog\s*(rule|fee|limit)|detention\s*(rule|policy)|grace\s*marks)\b/i,
  /\b(bca\s*(syllabus|subjects?|fees?|sem|semester)\s*(at|in|of|for)\s*(kle|gokak|our\s*college|this\s*college))\b/i,
  /\b(our\s*college|this\s*college|apne\s*college|college\s*me)\b.*\b(fee|fees|rule|rules|policy|attendance|date|dates|timing|holiday|exam|scholarship|fine|uniform|dress\s*code|passing|marks|handbook|circular)\b/i,
];

const GENERAL_ACADEMIC_OVERRIDE = [
  /\b(explain|what is|define|difference between|compare|example of|how does|samjhao|batao.*concept|normalization|acid|tcp|udp|linked list|stack|queue|binary search|oop|polymorphism|sql join|deadlock|paging|big o)\b/i,
];

export function isClearlyOutOfScope(text: string): boolean {
  const normalized = text.trim();
  if (!normalized) return false;
  if (CAMPUS_SCOPE_HINTS.some((re) => re.test(normalized))) {
    return false;
  }
  return OUT_OF_SCOPE_PATTERNS.some((re) => re.test(normalized));
}

export function isEventRelatedQuery(text: string): boolean {
  return EVENT_QUERY_HINTS.some((re) => re.test(text));
}

/**
 * Identifies queries requesting official college-specific rules, policies, fees,
 * dates, or handbook clauses that cannot be answered honestly until approved RAG
 * documents are indexed (Stage 7+).
 */
export function isOfficialCollegeFactWithoutRag(text: string): boolean {
  const normalized = text.trim();
  if (!normalized) return false;

  // Never intercept clear approved event queries (handled via getLiveEvents())
  if (
    isEventRelatedQuery(normalized) &&
    !/\b(fee|fees|attendance|handbook|rule|rules|policy|policies|exam\s*date|passing\s*marks|syllabus)\b/i.test(
      normalized,
    )
  ) {
    return false;
  }

  // If the user explicitly asks to explain a general CS/academic concept without citing college policy
  const mentionsCollegeEntity = /\b(kle|gokak|our\s*college|this\s*college|apne\s*college|handbook|official|attendance\s*(rule|policy|requirement|percentage|minimum)|fee|fees|exam\s*(date|timetable|schedule|fee|hall\s*ticket))\b/i.test(
    normalized,
  );
  if (!mentionsCollegeEntity && GENERAL_ACADEMIC_OVERRIDE.some((re) => re.test(normalized))) {
    return false;
  }

  return OFFICIAL_COLLEGE_FACT_PATTERNS.some((re) => re.test(normalized));
}

export function sanitizeCitations(citations: unknown): CitationRef[] {
  if (!Array.isArray(citations)) return [];
  const valid: CitationRef[] = [];
  for (const c of citations) {
    if (
      c &&
      typeof c === 'object' &&
      typeof (c as CitationRef).sourceId === 'string' &&
      typeof (c as CitationRef).documentTitle === 'string'
    ) {
      valid.push({
        sourceId: (c as CitationRef).sourceId,
        documentTitle: (c as CitationRef).documentTitle,
        version: typeof (c as CitationRef).version === 'string' ? (c as CitationRef).version : undefined,
        pageNumber: typeof (c as CitationRef).pageNumber === 'number' ? (c as CitationRef).pageNumber : undefined,
        sectionTitle: typeof (c as CitationRef).sectionTitle === 'string' ? (c as CitationRef).sectionTitle : undefined,
        excerpt: typeof (c as CitationRef).excerpt === 'string' ? (c as CitationRef).excerpt : undefined,
        previewUrl: typeof (c as CitationRef).previewUrl === 'string' ? (c as CitationRef).previewUrl : undefined,
      });
    }
  }
  return valid;
}

/**
 * Post-checks model text to preserve exact required refusal / missing-doc copy
 * when the model emits refusal or fallback phrasing with extra wrapper text.
 */
export function enforceExactSpecialResponses(rawText: string): {
  text: string;
  refused: boolean;
  missingDoc: boolean;
} {
  const trimmed = rawText.trim();

  if (
    trimmed.includes(REFUSAL_MESSAGE) ||
    /mai campusgenie hu aur mai sirf campus se related sawalo ke jawab deta hu/i.test(trimmed)
  ) {
    return { text: REFUSAL_MESSAGE, refused: true, missingDoc: false };
  }

  if (trimmed === MISSING_DOC_MESSAGE || trimmed.includes(MISSING_DOC_MESSAGE)) {
    return { text: MISSING_DOC_MESSAGE, refused: false, missingDoc: true };
  }

  return { text: trimmed, refused: false, missingDoc: false };
}
