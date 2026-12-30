import {
  AcademicCourseEntity,
  AcademicResearchSourceEntity,
  COLLEGE_ID,
} from '../types/domain';
import { CampusGenieRepository } from '../repositories/interfaces';

const RETRIEVAL_DATE = '2026-12-29';

/**
 * Verified official Rani Channamma University (RCU), Belagavi & KLE Society source catalog.
 *
 * IMPORTANT GOVERNANCE RULES:
 * 1. Every entry starts in `reviewStatus: 'PENDING_REVIEW'` — nothing is auto-published.
 * 2. Exact subject codes, credit counts, units, and chapters are NEVER invented.
 * 3. Direct subject-level PDFs not retrieved from official portals are explicitly marked UNAVAILABLE
 *    so Admins know to upload/attach the official syllabus PDFs directly.
 */
export const INITIAL_RESEARCH_SOURCES: AcademicResearchSourceEntity[] = [
  {
    id: 'src-rcu-main-portal',
    collegeId: COLLEGE_ID,
    courseCode: 'ALL',
    semesterRange: 'All UG Semesters',
    syllabusScheme: 'RCU-SEP-UG-2024',
    academicYear: '2024-25',
    sourceTitle: 'Rani Channamma University (RCU), Belagavi — Official Portal',
    officialUrl: 'https://rcub.ac.in',
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'VERIFIED_OFFICIAL',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'OFFICIAL_SOURCES',
    monitoringEnabled: false,
    notes:
      'Official university website (now also titled Kitturu Rani Channamma University, Belagavi) confirming UG Syllabus, Academics, Examination, and Calendar of Events sections.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-rcu-ug-syllabus-portal',
    collegeId: COLLEGE_ID,
    courseCode: 'ALL',
    semesterRange: 'All UG Semesters',
    syllabusScheme: 'RCU-SEP-UG-2024',
    academicYear: '2024-25',
    sourceTitle: 'RCU Belagavi — Official UG Syllabus & Scheme Portal (SEP 2024)',
    officialUrl: 'https://rcub.ac.in/ug-syllabus.html',
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'PRELIMINARY_RESEARCH',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'COURSE_SYLLABUS',
    monitoringEnabled: false,
    notes:
      'Official RCU UG Syllabus listing URL referenced for BA, B.Com, BBA, and BCA under RCU-SEP-UG-2024. NOTE: RCU hosting a course syllabus does NOT prove that course is offered at KLE College of BCA, Gokak. Admin must verify live PDF links and campus offerings before marking VERIFIED_OFFICIAL.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-rcu-nep-2020-archive',
    collegeId: COLLEGE_ID,
    courseCode: 'ALL',
    semesterRange: 'All UG Semesters',
    syllabusScheme: 'NEP-2020',
    academicYear: '2021-22 to 2023-24',
    sourceTitle: 'RCU Belagavi — NEP 2020 UG Syllabus Archive (Historical)',
    officialUrl: 'https://rcub.ac.in/nepsyllabus.html',
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'HISTORICAL',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'COURSE_SYLLABUS',
    monitoringEnabled: false,
    notes:
      'Historical NEP 2020 framework applicable to earlier batches prior to the RCU-SEP-UG-2024 transition. Retain strictly for reference; do not present as current SEP syllabus.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-kle-bca-gokak-site',
    collegeId: COLLEGE_ID,
    courseCode: 'BCA',
    semesterRange: 'UG BCA Program',
    syllabusScheme: 'RCU-SEP-UG-2024',
    academicYear: '2024-25',
    sourceTitle: 'KLE Society’s College of BCA, Gokak — Official Website & Profile',
    officialUrl: 'https://klebcagokak.com',
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'VERIFIED_OFFICIAL',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'COLLEGE_PROFILE_DEPARTMENTS',
    monitoringEnabled: false,
    notes:
      'Official website confirms KLE Society’s College of BCA, Gokak was established in 2018 under KLE Society, Belagavi, located near Byalikata Circle, Gokak - 591307, affiliated to Rani Channamma University, Belagavi, focusing on the Bachelor of Computer Applications (BCA) program. Confirm separately whether BBA, B.Com, or BA are offered here before activating them.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-kle-faculty-overview',
    collegeId: COLLEGE_ID,
    courseCode: 'BCA',
    semesterRange: 'College-Wide',
    syllabusScheme: 'N/A',
    academicYear: 'Not Specified on Page',
    sourceTitle: 'KLE College of BCA, Gokak — Faculty & Staff Directory (Preliminary)',
    officialUrl: 'https://klebcagokak.com',
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'PRELIMINARY_RESEARCH',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'FACULTY_STAFF',
    monitoringEnabled: false,
    notes:
      'Official site search snippets reference Principal, Coordinator, teaching faculty, lab instructor, librarian, and administrative staff. Direct faculty sub-page URL and current academic-year roster were not yet fetched and verified individually; Admin must review and enter verified designations/qualifications before approving.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-kle-facilities-overview',
    collegeId: COLLEGE_ID,
    courseCode: 'BCA',
    semesterRange: 'Campus Facilities',
    syllabusScheme: 'N/A',
    academicYear: 'Not Specified on Page',
    sourceTitle: 'KLE College of BCA, Gokak — Labs, Library, Classrooms & Hostel Verification',
    officialUrl: 'https://klebcagokak.com',
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'PRELIMINARY_RESEARCH',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'FACILITIES_CAMPUS',
    monitoringEnabled: false,
    notes:
      'Official site mentions computer laboratories, internet/Wi-Fi connectivity, library with textbooks/reference materials/journals, and classrooms. Hostel availability, room capacity, fees, and lab timings were NOT verified from an official college document and must NOT be stated to students until confirmed by Admin.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-rcu-calendar-notices-portal',
    collegeId: COLLEGE_ID,
    courseCode: 'ALL',
    semesterRange: 'All UG Semesters',
    syllabusScheme: 'RCU-SEP-UG-2024 / NEP-2020',
    academicYear: '2024-25 onwards',
    sourceTitle: 'RCU Belagavi — Academic Calendar, Exam Timetables & Notifications',
    officialUrl: 'https://rcub.ac.in',
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'PRELIMINARY_RESEARCH',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'CALENDAR_NOTICES_EVENTS',
    monitoringEnabled: false,
    notes:
      'RCU publishes UG SEP/NEP examination timetables, internal assessment (IA) marks entry/UUCMS notices, and Calendar of Events circulars on rcub.ac.in. Exact current-semester dates must be verified directly from each official circular PDF before publishing.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-kle-events-notices',
    collegeId: COLLEGE_ID,
    courseCode: 'BCA',
    semesterRange: 'Campus-Wide',
    syllabusScheme: 'N/A',
    academicYear: 'Not Specified on Page',
    sourceTitle: 'KLE College of BCA, Gokak — Campus Events & Announcements',
    officialUrl: 'https://klebcagokak.com',
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'PRELIMINARY_RESEARCH',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'CALENDAR_NOTICES_EVENTS',
    monitoringEnabled: false,
    notes:
      'Official website references technical seminars, workshops, Graduation Days, placement felicitation programs, and student fests/celebrations. Upcoming event dates, venues, and schedules are NOT yet verified; Admin must add dated notices before publication.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-rcu-bca-pdf-unavailable',
    collegeId: COLLEGE_ID,
    courseCode: 'BCA',
    semesterRange: 'Semesters Not Yet Verified',
    syllabusScheme: 'RCU-SEP-UG-2024',
    academicYear: '2024-25',
    sourceTitle: 'RCU BCA Subject-Level Official Syllabus PDFs (Direct Codes/Credits/Units)',
    officialUrl: null,
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'UNAVAILABLE',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'SUBJECTS_UNITS',
    monitoringEnabled: false,
    notes:
      'Individual official RCU-SEP-UG-2024 BCA PDF contents (exact subject codes, credits, unit titles, and chapters) could not be directly parsed during automated research. Admin must download official PDFs from rcub.ac.in, scan via ClamAV when enabled, and verify each semester/subject manually.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-rcu-bba-pdf-unavailable',
    collegeId: COLLEGE_ID,
    courseCode: 'BBA',
    semesterRange: 'Exact Semesters Not Yet Verified',
    syllabusScheme: 'RCU-SEP-UG-2024',
    academicYear: '2024-25',
    sourceTitle: 'RCU BBA Official Course & Subject Syllabus PDFs',
    officialUrl: null,
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'UNAVAILABLE',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'SUBJECTS_UNITS',
    monitoringEnabled: false,
    notes:
      'Direct BBA subject-level PDF syllabus, codes, credits, and campus-level offering confirmation were not verified from official college/university documents. No subject data has been fabricated.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-rcu-bcom-pdf-unavailable',
    collegeId: COLLEGE_ID,
    courseCode: 'BCOM',
    semesterRange: 'Exact Semesters Not Yet Verified',
    syllabusScheme: 'RCU-SEP-UG-2024',
    academicYear: '2024-25',
    sourceTitle: 'RCU B.Com Official Course & Subject Syllabus PDFs',
    officialUrl: null,
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'UNAVAILABLE',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'SUBJECTS_UNITS',
    monitoringEnabled: false,
    notes:
      'Direct B.Com subject-level PDF syllabus, codes, credits, and campus-level offering confirmation were not verified from official college/university documents. No subject data has been fabricated.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'src-rcu-ba-pdf-unavailable',
    collegeId: COLLEGE_ID,
    courseCode: 'BA',
    semesterRange: 'Exact Semesters & Combinations Not Yet Verified',
    syllabusScheme: 'RCU-SEP-UG-2024',
    academicYear: '2024-25',
    sourceTitle: 'RCU BA Official Combinations & Subject Syllabus PDFs',
    officialUrl: null,
    retrievalDate: RETRIEVAL_DATE,
    verificationStatus: 'UNAVAILABLE',
    reviewStatus: 'PENDING_REVIEW',
    contentCategory: 'SUBJECTS_UNITS',
    monitoringEnabled: false,
    notes:
      'Direct BA elective combinations, subject-level PDF syllabus, codes, credits, and campus-level offering confirmation were not verified from official college/university documents. No subject data has been fabricated.',
    submittedBy: 'SYSTEM_RESEARCH',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
];

/**
 * Initial course skeletons (INACTIVE / PENDING ADMIN REVIEW — NEVER auto-published to students).
 * Duration & semester counts are left null where not independently confirmed per campus.
 */
export const INITIAL_COURSE_DRAFTS: AcademicCourseEntity[] = [
  {
    id: 'crs-bca',
    collegeId: COLLEGE_ID,
    code: 'BCA',
    codeNormalized: 'BCA',
    name: 'Bachelor of Computer Applications',
    degreeLevel: 'UG',
    durationYears: null,
    expectedSemesters: null,
    description:
      'Primary undergraduate computer applications program offered by KLE Society’s College of BCA, Gokak (affiliated to RCU, Belagavi). Confirm exact duration and semester structure before activating.',
    universityAffiliation: 'Rani Channamma University (RCU), Belagavi',
    status: 'INACTIVE',
    verificationStatus: 'PRELIMINARY_RESEARCH',
    sourceInfo: {
      sourceTitle: 'KLE Society’s College of BCA, Gokak — Official Website',
      officialUrl: 'https://klebcagokak.com',
      retrievalDate: RETRIEVAL_DATE,
      syllabusScheme: 'RCU-SEP-UG-2024',
      academicYear: '2024-25',
      notes: 'Draft placeholder awaiting Admin verification of exact semester count and official syllabus PDFs.',
    },
    createdBy: 'SYSTEM_RESEARCH',
    updatedBy: 'SYSTEM_RESEARCH',
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'crs-bba',
    collegeId: COLLEGE_ID,
    code: 'BBA',
    codeNormalized: 'BBA',
    name: 'Bachelor of Business Administration',
    degreeLevel: 'UG',
    durationYears: null,
    expectedSemesters: null,
    description:
      'Draft course placeholder for future or sister-campus BBA management program. Not yet verified for publication; Admin must confirm campus offering, duration, semesters, and official RCU syllabus.',
    universityAffiliation: 'Rani Channamma University (RCU), Belagavi',
    status: 'INACTIVE',
    verificationStatus: 'NOT_YET_VERIFIED',
    sourceInfo: {
      sourceTitle: 'RCU Belagavi — Official UG Syllabus Portal',
      officialUrl: 'https://rcub.ac.in',
      retrievalDate: RETRIEVAL_DATE,
      syllabusScheme: 'RCU-SEP-UG-2024',
      academicYear: '2024-25',
      notes: 'Requires Admin verification of campus offering and official PDFs before activation.',
    },
    createdBy: 'SYSTEM_RESEARCH',
    updatedBy: 'SYSTEM_RESEARCH',
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'crs-bcom',
    collegeId: COLLEGE_ID,
    code: 'BCOM',
    codeNormalized: 'BCOM',
    name: 'Bachelor of Commerce',
    degreeLevel: 'UG',
    durationYears: null,
    expectedSemesters: null,
    description:
      'Draft course placeholder for future or sister-campus B.Com commerce program. Not yet verified for publication; Admin must confirm campus offering, duration, semesters, and official RCU syllabus.',
    universityAffiliation: 'Rani Channamma University (RCU), Belagavi',
    status: 'INACTIVE',
    verificationStatus: 'NOT_YET_VERIFIED',
    sourceInfo: {
      sourceTitle: 'RCU Belagavi — Official UG Syllabus Portal',
      officialUrl: 'https://rcub.ac.in',
      retrievalDate: RETRIEVAL_DATE,
      syllabusScheme: 'RCU-SEP-UG-2024',
      academicYear: '2024-25',
      notes: 'Requires Admin verification of campus offering and official PDFs before activation.',
    },
    createdBy: 'SYSTEM_RESEARCH',
    updatedBy: 'SYSTEM_RESEARCH',
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
  {
    id: 'crs-ba',
    collegeId: COLLEGE_ID,
    code: 'BA',
    codeNormalized: 'BA',
    name: 'Bachelor of Arts',
    degreeLevel: 'UG',
    durationYears: null,
    expectedSemesters: null,
    description:
      'Draft course placeholder for future or sister-campus BA arts program. Not yet verified for publication; Admin must confirm discipline combinations, duration, semesters, and official RCU syllabus.',
    universityAffiliation: 'Rani Channamma University (RCU), Belagavi',
    status: 'INACTIVE',
    verificationStatus: 'NOT_YET_VERIFIED',
    sourceInfo: {
      sourceTitle: 'RCU Belagavi — Official UG Syllabus Portal',
      officialUrl: 'https://rcub.ac.in',
      retrievalDate: RETRIEVAL_DATE,
      syllabusScheme: 'RCU-SEP-UG-2024',
      academicYear: '2024-25',
      notes: 'Requires Admin verification of BA combinations, campus offering, and official PDFs before activation.',
    },
    createdBy: 'SYSTEM_RESEARCH',
    updatedBy: 'SYSTEM_RESEARCH',
    createdAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
    updatedAt: `${RETRIEVAL_DATE}T00:00:00.000Z`,
  },
];

let seedAttempted = false;

/**
 * Idempotently seeds unreviewed research source catalog entries (per ID, never overwriting
 * Admin-reviewed rows) and INACTIVE course drafts if empty. Never auto-publishes to students.
 */
export async function ensureAcademicResearchSeeded(repo: CampusGenieRepository): Promise<void> {
  if (seedAttempted) return;
  seedAttempted = true;

  try {
    const existingSources = await repo.listAcademicResearchSources();
    const existingById = new Map(existingSources.map((s) => [s.id, s]));

    for (const source of INITIAL_RESEARCH_SOURCES) {
      const existing = existingById.get(source.id);
      if (!existing) {
        await repo.createAcademicResearchSource(source).catch(() => undefined);
      } else if (!existing.contentCategory && source.contentCategory) {
        // Backfill missing category tag on pre-CG-ACADEMIC-3 seeded sources only
        await repo
          .updateAcademicResearchSource(existing.id, {
            contentCategory: source.contentCategory,
            monitoringEnabled: existing.monitoringEnabled ?? false,
          })
          .catch(() => undefined);
      }
    }

    const existingCourses = await repo.listAcademicCourses();
    if (existingCourses.length === 0) {
      for (const course of INITIAL_COURSE_DRAFTS) {
        await repo.createAcademicCourse(course).catch(() => undefined);
      }
    }
  } catch (err) {
    // Allow retry on subsequent boot/call if DB was briefly unavailable
    seedAttempted = false;
    console.warn(
      '[CampusGenie Academics] Seed skipped:',
      err instanceof Error ? err.message : String(err),
    );
  }
}
