import {
  Archive,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  GraduationCap,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  AcademicCourse,
  AcademicCourseStatus,
  AcademicDegreeLevel,
  AcademicPublicationStatus,
  AcademicResearchSource,
  AcademicSemester,
  AcademicSubject,
  AcademicSubmission,
  AcademicSubmissionType,
  AcademicVerificationStatus,
  DocumentRecord,
  StudentAcademicProfile,
  SubjectClassification,
  SubjectUnit,
  UserRole,
} from '../../types/campusgenie';
import { apiClient, ApiError } from '../../utils/apiClient';
import { validatePdfLocally } from '../../utils/pdfValidation';
import SyllabusImportPanel from './SyllabusImportPanel';

interface AcademicHubViewProps {
  role: UserRole;
  isAuthenticated: boolean;
  approvedDocuments: DocumentRecord[];
  onOpenAuth: () => void;
  onNotify: (message: string) => void;
}

type HubTab = 'catalog' | 'submissions' | 'research';

function safeHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

const VERIFICATION_META: Record<
  AcademicVerificationStatus,
  { label: string; className: string }
> = {
  VERIFIED_OFFICIAL: {
    label: 'VERIFIED OFFICIAL',
    className:
      'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  HISTORICAL: {
    label: 'HISTORICAL',
    className: 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
  PRELIMINARY_RESEARCH: {
    label: 'PRELIMINARY RESEARCH',
    className: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
  },
  NOT_YET_VERIFIED: {
    label: 'NOT YET VERIFIED',
    className: 'border-slate-500/35 bg-slate-500/12 text-slate-700 dark:text-slate-300',
  },
  UNAVAILABLE: {
    label: 'UNAVAILABLE',
    className: 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  },
};

const PUB_STATUS_CLASSES: Record<string, string> = {
  ACTIVE: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  APPROVED: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  INACTIVE: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
  PENDING: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
  PENDING_REVIEW: 'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300',
  DRAFT: 'border-slate-500/35 bg-slate-500/12 text-slate-700 dark:text-slate-300',
  REJECTED: 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  ARCHIVED: 'border-zinc-500/35 bg-zinc-500/12 text-zinc-600 dark:text-zinc-400',
};

const CLASSIFICATION_LABELS: Record<SubjectClassification, string> = {
  THEORY: 'Theory',
  PRACTICAL: 'Practical',
  THEORY_AND_PRACTICAL: 'Theory + Practical',
  PROJECT: 'Project',
  INTERNSHIP: 'Internship',
  ELECTIVE: 'Elective',
  LANGUAGE: 'Language',
  UNSPECIFIED: 'Not specified',
};

function VerificationBadge({ status }: { status: AcademicVerificationStatus }) {
  const meta = VERIFICATION_META[status] ?? VERIFICATION_META.NOT_YET_VERIFIED;
  return (
    <span
      className={`inline-flex items-center rounded-[5px] border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const cls = PUB_STATUS_CLASSES[status] ?? PUB_STATUS_CLASSES.DRAFT;
  return (
    <span
      className={`inline-flex items-center rounded-[5px] border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${cls}`}
    >
      {status.replace(/_/g, ' ')}
    </span>
  );
}

function parseUnitsText(raw: string): SubjectUnit[] {
  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const units: SubjectUnit[] = [];
  for (const line of lines) {
    const [headPart, chaptersPart] = line.split('|').map((s) => s.trim());
    const match = headPart.match(/^(\d+)\s*[:.-]\s*(.+)$/);
    const unitNumber = match ? Number(match[1]) : units.length + 1;
    const title = match ? match[2].trim() : headPart;
    const chapters = chaptersPart
      ? chaptersPart
          .split(';')
          .map((c) => c.trim())
          .filter(Boolean)
      : [];
    if (title) {
      units.push({ unitNumber, title, chapters });
    }
  }
  return units;
}

export function AcademicHubView({
  role,
  isAuthenticated,
  approvedDocuments,
  onOpenAuth,
  onNotify,
}: AcademicHubViewProps) {
  const isAdmin = role === 'ADMIN';
  const isTeacher = role === 'TEACHER';
  const isStudent = role === 'STUDENT';

  const [tab, setTab] = useState<HubTab>('catalog');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [courses, setCourses] = useState<AcademicCourse[]>([]);
  const [semesters, setSemesters] = useState<AcademicSemester[]>([]);
  const [subjects, setSubjects] = useState<AcademicSubject[]>([]);
  const [submissions, setSubmissions] = useState<AcademicSubmission[]>([]);
  const [researchSources, setResearchSources] = useState<AcademicResearchSource[]>([]);

  // Student registered profile vs separate browsing selection
  const [profile, setProfile] = useState<StudentAcademicProfile | null>(null);
  const [browseMode, setBrowseMode] = useState<'registered' | 'explore'>('registered');
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [selectedSemesterId, setSelectedSemesterId] = useState<string>('');
  const [expandedSubjectId, setExpandedSubjectId] = useState<string | null>(null);
  const [subjectMaterials, setSubjectMaterials] = useState<DocumentRecord[]>([]);
  const [subjectMaterialsLoading, setSubjectMaterialsLoading] = useState(false);
  const [materialUploadType, setMaterialUploadType] = useState<'NOTES' | 'PRACTICAL_MANUAL' | 'QUESTION_BANK' | 'ASSIGNMENT' | 'TEXTBOOK_REFERENCE' | 'SYLLABUS' | 'OTHER'>('NOTES');
  const [materialUploadFile, setMaterialUploadFile] = useState<File | null>(null);
  const [materialUploadBusy, setMaterialUploadBusy] = useState(false);
  const [materialUploadFeedback, setMaterialUploadFeedback] = useState<string | null>(null);
  const materialUploadInputRef = useRef<HTMLInputElement | null>(null);

  // Student registration picker state
  const [editingProfile, setEditingProfile] = useState(false);
  const [regCourseId, setRegCourseId] = useState('');
  const [regSemesterId, setRegSemesterId] = useState('');
  const [regSemesters, setRegSemesters] = useState<AcademicSemester[]>([]);

  // Admin Course Form
  const [showCourseForm, setShowCourseForm] = useState(false);
  const [courseCode, setCourseCode] = useState('');
  const [courseName, setCourseName] = useState('');
  const [courseDegree, setCourseDegree] = useState<AcademicDegreeLevel>('UG');
  const [courseDuration, setCourseDuration] = useState('');
  const [courseExpectedSems, setCourseExpectedSems] = useState('');
  const [courseDesc, setCourseDesc] = useState('');
  const [courseAffil, setCourseAffil] = useState('Rani Channamma University (RCU), Belagavi');
  const [courseStatus, setCourseStatus] = useState<AcademicCourseStatus>('INACTIVE');
  const [courseVerif, setCourseVerif] = useState<AcademicVerificationStatus>('NOT_YET_VERIFIED');
  const [courseSourceTitle, setCourseSourceTitle] = useState('');
  const [courseSourceUrl, setCourseSourceUrl] = useState('');

  // Admin Semester Form
  const [showSemesterForm, setShowSemesterForm] = useState(false);
  const [semNum, setSemNum] = useState('1');
  const [semName, setSemName] = useState('Semester 1');
  const [semYear, setSemYear] = useState('2024-25');
  const [semScheme, setSemScheme] = useState('RCU-SEP-UG-2024');
  const [semPubStatus, setSemPubStatus] = useState<AcademicPublicationStatus>('DRAFT');
  const [semVerif, setSemVerif] = useState<AcademicVerificationStatus>('NOT_YET_VERIFIED');
  const [semSourceTitle, setSemSourceTitle] = useState('');
  const [semSourceUrl, setSemSourceUrl] = useState('');

  // Admin Subject Form
  const [showSubjectForm, setShowSubjectForm] = useState(false);
  const [subName, setSubName] = useState('');
  const [subCode, setSubCode] = useState('');
  const [subDesc, setSubDesc] = useState('');
  const [subCredits, setSubCredits] = useState('');
  const [subClass, setSubClass] = useState<SubjectClassification>('UNSPECIFIED');
  const [subUnitsRaw, setSubUnitsRaw] = useState('');
  const [subDocId, setSubDocId] = useState('');
  const [subPubStatus, setSubPubStatus] = useState<AcademicPublicationStatus>('DRAFT');
  const [subVerif, setSubVerif] = useState<AcademicVerificationStatus>('NOT_YET_VERIFIED');
  const [subSourceTitle, setSubSourceTitle] = useState('');
  const [subSourceUrl, setSubSourceUrl] = useState('');

  // Teacher Submission Form
  const [showSubmissionForm, setShowSubmissionForm] = useState(false);
  const [proposalType, setProposalType] = useState<AcademicSubmissionType>('CREATE_SUBJECT');
  const [proposalTitle, setProposalTitle] = useState('');
  const [proposalName, setProposalName] = useState('');
  const [proposalCode, setProposalCode] = useState('');
  const [proposalDesc, setProposalDesc] = useState('');
  const [proposalCredits, setProposalCredits] = useState('');
  const [proposalClass, setProposalClass] = useState<SubjectClassification>('UNSPECIFIED');
  const [proposalUnitsRaw, setProposalUnitsRaw] = useState('');
  const [proposalSemNum, setProposalSemNum] = useState('1');
  const [proposalYear, setProposalYear] = useState('2024-25');
  const [proposalScheme, setProposalScheme] = useState('RCU-SEP-UG-2024');
  const [proposalSourceTitle, setProposalSourceTitle] = useState('');
  const [proposalSourceUrl, setProposalSourceUrl] = useState('');
  const [proposalVerif, setProposalVerif] = useState<AcademicVerificationStatus>('PRELIMINARY_RESEARCH');

  // Admin Reject Reason Modal/Inline
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Research Source Form
  const [showResearchForm, setShowResearchForm] = useState(false);
  const [resCourseCode, setResCourseCode] = useState('BCA');
  const [resSemRange, setResSemRange] = useState('');
  const [resScheme, setResScheme] = useState('RCU-SEP-UG-2024');
  const [resYear, setResYear] = useState('2024-25');
  const [resTitle, setResTitle] = useState('');
  const [resUrl, setResUrl] = useState('');
  const [resNotes, setResNotes] = useState('');
  const [resVerif, setResVerif] = useState<AcademicVerificationStatus>('PRELIMINARY_RESEARCH');

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      const msg = err instanceof ApiError ? err.message : fallback;
      setError(msg);
      onNotify(msg);
    },
    [onNotify],
  );

  const loadCoreData = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setError(null);
    try {
      const [coursesRes, profileRes] = await Promise.all([
        apiClient.get<{ courses: AcademicCourse[] }>('/academics/courses'),
        apiClient.get<{ profile: StudentAcademicProfile }>('/academics/my-profile'),
      ]);
      const loadedCourses = coursesRes.courses ?? [];
      setCourses(loadedCourses);
      setProfile(profileRes.profile);

      if (isStudent && profileRes.profile.registeredCourseId && browseMode === 'registered') {
        setSelectedCourseId(profileRes.profile.registeredCourseId);
        setSelectedSemesterId(profileRes.profile.registeredSemesterId ?? '');
      } else if (!selectedCourseId && loadedCourses.length > 0) {
        setSelectedCourseId(loadedCourses[0].id);
      }

      if (isAdmin || isTeacher) {
        const [subRes, resRes] = await Promise.all([
          apiClient.get<{ submissions: AcademicSubmission[] }>('/academics/submissions'),
          apiClient.get<{ sources: AcademicResearchSource[] }>('/academics/research-sources'),
        ]);
        setSubmissions(subRes.submissions ?? []);
        setResearchSources(resRes.sources ?? []);
      }
    } catch (err) {
      handleApiError(err, 'Failed to load Academic Hub data.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, isAdmin, isTeacher, isStudent, browseMode, selectedCourseId, handleApiError]);

  useEffect(() => {
    void loadCoreData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, role]);

  useEffect(() => {
    if (!isAuthenticated || !selectedCourseId) {
      setSemesters([]);
      setSubjects([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient.get<{ semesters: AcademicSemester[] }>(
          `/academics/courses/${encodeURIComponent(selectedCourseId)}/semesters`,
        );
        if (cancelled) return;
        const list = res.semesters ?? [];
        setSemesters(list);
        if (!list.some((s) => s.id === selectedSemesterId)) {
          if (
            isStudent &&
            browseMode === 'registered' &&
            profile?.registeredSemesterId &&
            list.some((s) => s.id === profile.registeredSemesterId)
          ) {
            setSelectedSemesterId(profile.registeredSemesterId);
          } else {
            setSelectedSemesterId(list[0]?.id ?? '');
          }
        }
      } catch {
        if (!cancelled) setSemesters([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, selectedCourseId, selectedSemesterId, isStudent, browseMode, profile?.registeredSemesterId]);

  useEffect(() => {
    if (!isAuthenticated || !selectedCourseId || !selectedSemesterId) {
      setSubjects([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient.get<{ subjects: AcademicSubject[] }>(
          `/academics/courses/${encodeURIComponent(selectedCourseId)}/semesters/${encodeURIComponent(selectedSemesterId)}/subjects`,
        );
        if (!cancelled) setSubjects(res.subjects ?? []);
      } catch {
        if (!cancelled) setSubjects([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, selectedCourseId, selectedSemesterId]);

  useEffect(() => {
    if (!isAuthenticated || !expandedSubjectId) {
      setSubjectMaterials([]);
      setSubjectMaterialsLoading(false);
      return;
    }
    let cancelled = false;
    setSubjectMaterials([]);
    setSubjectMaterialsLoading(true);
    apiClient
      .get<{ documents: DocumentRecord[] }>(`/documents/subjects/${encodeURIComponent(expandedSubjectId)}/materials`)
      .then((res) => {
        if (!cancelled) setSubjectMaterials(res.documents ?? []);
      })
      .catch(() => {
        if (!cancelled) setSubjectMaterials([]);
      })
      .finally(() => {
        if (!cancelled) setSubjectMaterialsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, expandedSubjectId]);

  useEffect(() => {
    if (!editingProfile || !regCourseId || !isAuthenticated) {
      setRegSemesters([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient.get<{ semesters: AcademicSemester[] }>(
          `/academics/courses/${encodeURIComponent(regCourseId)}/semesters`,
        );
        if (!cancelled) setRegSemesters(res.semesters ?? []);
      } catch {
        if (!cancelled) setRegSemesters([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editingProfile, regCourseId, isAuthenticated]);

  const selectedCourse = courses.find((c) => c.id === selectedCourseId) ?? null;
  const submitSubjectMaterial = async (subject: AcademicSubject) => {
    if (!materialUploadFile || materialUploadBusy || !selectedCourseId || !selectedSemesterId) return;
    setMaterialUploadBusy(true);
    setMaterialUploadFeedback(null);
    try {
      const validation = await validatePdfLocally(materialUploadFile);
      if (!validation.valid) throw new Error(validation.reason || 'Please choose a valid PDF file.');
      await apiClient.uploadBinary('/documents/upload', materialUploadFile, { headers: {
        'X-Doc-Title': materialUploadFile.name.replace(/\\.pdf$/i, ''),
        'X-Doc-Description': `Subject resource: ${materialUploadType}`,
        'X-Doc-Type': 'Subject Material', 'X-Doc-Course-Id': selectedCourseId,
        'X-Doc-Semester-Id': selectedSemesterId, 'X-Doc-Subject-Id': subject.id,
        'X-Doc-Material-Type': materialUploadType, 'X-Doc-File-Name': materialUploadFile.name,
      }});
      setMaterialUploadFeedback('PDF submitted. It will appear to students after Admin approval.');
      setMaterialUploadFile(null);
      if (materialUploadInputRef.current) materialUploadInputRef.current.value = '';
      const refreshed = await apiClient.get<{ documents: DocumentRecord[] }>(`/documents/subjects/${encodeURIComponent(subject.id)}/materials`);
      setSubjectMaterials(refreshed.documents ?? []);
      onNotify('Subject PDF submitted for Admin approval.');
    } catch (error) {
      const message = error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'PDF upload failed.';
      setMaterialUploadFeedback(message);
      onNotify(message);
    } finally { setMaterialUploadBusy(false); }
  };
  const selectedSemester = semesters.find((s) => s.id === selectedSemesterId) ?? null;

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiClient.patch('/academics/my-profile', {
        registeredCourseId: regCourseId || null,
        registeredSemesterId: regSemesterId || null,
      });
      setEditingProfile(false);
      onNotify('Registered course & semester saved.');
      setBrowseMode('registered');
      await loadCoreData();
      if (regCourseId) setSelectedCourseId(regCourseId);
      if (regSemesterId) setSelectedSemesterId(regSemesterId);
    } catch (err) {
      handleApiError(err, 'Could not update registered academic profile.');
    }
  };

  const handleCreateCourse = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiClient.post<{ course: AcademicCourse }>('/academics/courses', {
        code: courseCode.trim().toUpperCase(),
        name: courseName.trim(),
        degreeLevel: courseDegree,
        durationYears: courseDuration ? Number(courseDuration) : null,
        expectedSemesters: courseExpectedSems ? Number(courseExpectedSems) : null,
        description: courseDesc.trim(),
        universityAffiliation: courseAffil.trim(),
        status: courseStatus,
        verificationStatus: courseVerif,
        sourceInfo: courseSourceTitle.trim()
          ? {
              sourceTitle: courseSourceTitle.trim(),
              officialUrl: courseSourceUrl.trim() || null,
              retrievalDate: new Date().toISOString().slice(0, 10),
            }
          : null,
      });
      setCourses((prev) => [...prev, res.course].sort((a, b) => a.code.localeCompare(b.code)));
      setSelectedCourseId(res.course.id);
      setShowCourseForm(false);
      setCourseCode('');
      setCourseName('');
      setCourseDuration('');
      setCourseExpectedSems('');
      setCourseDesc('');
      setCourseSourceTitle('');
      setCourseSourceUrl('');
      onNotify(`Course ${res.course.code} created.`);
    } catch (err) {
      handleApiError(err, 'Could not create course.');
    }
  };

  const handleCourseStatus = async (course: AcademicCourse, nextStatus: AcademicCourseStatus) => {
    try {
      const res = await apiClient.patch<{ course: AcademicCourse }>(
        `/academics/courses/${encodeURIComponent(course.id)}`,
        { status: nextStatus },
      );
      setCourses((prev) => prev.map((c) => (c.id === course.id ? res.course : c)));
      onNotify(`${course.code} marked ${nextStatus}.`);
    } catch (err) {
      handleApiError(err, 'Could not update course status.');
    }
  };

  const handleCreateSemester = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId) return;
    try {
      const res = await apiClient.post<{ semester: AcademicSemester }>(
        `/academics/courses/${encodeURIComponent(selectedCourseId)}/semesters`,
        {
          semesterNumber: Number(semNum),
          name: semName.trim(),
          academicYear: semYear.trim(),
          syllabusScheme: semScheme.trim(),
          publicationStatus: semPubStatus,
          verificationStatus: semVerif,
          sourceInfo: semSourceTitle.trim()
            ? {
                sourceTitle: semSourceTitle.trim(),
                officialUrl: semSourceUrl.trim() || null,
                retrievalDate: new Date().toISOString().slice(0, 10),
                syllabusScheme: semScheme.trim(),
                academicYear: semYear.trim(),
              }
            : null,
        },
      );
      setSemesters((prev) =>
        [...prev, res.semester].sort((a, b) => a.semesterNumber - b.semesterNumber),
      );
      setSelectedSemesterId(res.semester.id);
      setShowSemesterForm(false);
      onNotify(`${res.semester.name} created.`);
    } catch (err) {
      handleApiError(err, 'Could not create semester.');
    }
  };

  const handleSemesterStatus = async (
    sem: AcademicSemester,
    publicationStatus: AcademicPublicationStatus,
  ) => {
    try {
      const res = await apiClient.patch<{ semester: AcademicSemester }>(
        `/academics/semesters/${encodeURIComponent(sem.id)}`,
        { publicationStatus },
      );
      setSemesters((prev) => prev.map((s) => (s.id === sem.id ? res.semester : s)));
      onNotify(`${sem.name} marked ${publicationStatus}.`);
    } catch (err) {
      handleApiError(err, 'Could not update semester status.');
    }
  };

  const handleCreateSubject = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || !selectedSemesterId) return;
    try {
      const res = await apiClient.post<{ subject: AcademicSubject }>(
        `/academics/courses/${encodeURIComponent(selectedCourseId)}/semesters/${encodeURIComponent(selectedSemesterId)}/subjects`,
        {
          name: subName.trim(),
          code: subCode.trim() ? subCode.trim().toUpperCase() : null,
          description: subDesc.trim(),
          credits: subCredits.trim() ? Number(subCredits) : null,
          classification: subClass,
          units: parseUnitsText(subUnitsRaw),
          syllabusDocumentId: subDocId || null,
          publicationStatus: subPubStatus,
          verificationStatus: subVerif,
          sourceInfo: subSourceTitle.trim()
            ? {
                sourceTitle: subSourceTitle.trim(),
                officialUrl: subSourceUrl.trim() || null,
                retrievalDate: new Date().toISOString().slice(0, 10),
              }
            : null,
        },
      );
      setSubjects((prev) => [...prev, res.subject].sort((a, b) => a.name.localeCompare(b.name)));
      setShowSubjectForm(false);
      setSubName('');
      setSubCode('');
      setSubDesc('');
      setSubCredits('');
      setSubUnitsRaw('');
      setSubDocId('');
      setSubSourceTitle('');
      setSubSourceUrl('');
      onNotify(`Subject "${res.subject.name}" created.`);
    } catch (err) {
      handleApiError(err, 'Could not create subject.');
    }
  };

  const viewSubjectMaterialPdf = async (documentId: string, title: string) => {
    const viewer = window.open('', '_blank');
    if (!viewer) {
      onNotify('Please allow pop-ups to open the PDF viewer.');
      return;
    }
    viewer.opener = null;
    try {
      const blob = await apiClient.downloadFile(`/documents/${encodeURIComponent(documentId)}/file`);
      const objectUrl = window.URL.createObjectURL(blob);
      viewer.document.title = title;
      viewer.location.href = objectUrl;
      window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 60_000);
    } catch (err) {
      viewer.close();
      handleApiError(err, 'Could not open this subject PDF.');
    }
  };

  const downloadSubjectMaterialPdf = async (documentId: string, title: string) => {
    try {
      const blob = await apiClient.downloadFile(`/documents/${encodeURIComponent(documentId)}/file`);
      const objectUrl = window.URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = objectUrl;
      link.download = `${title.replace(/[^a-z0-9-_ ]/gi, '').trim() || 'subject-material'}.pdf`;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      handleApiError(err, 'Could not download this subject PDF.');
    }
  };

  const downloadSyllabusPdf = async (documentId: string, subjectName: string) => {
    try {
      const blob = await apiClient.downloadFile(
        `/documents/${encodeURIComponent(documentId)}/file`,
      );
      const objectUrl = window.URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = objectUrl;
      link.download = `${subjectName.replace(/[^a-z0-9-_ ]/gi, '').trim() || 'official-syllabus'}.pdf`;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      handleApiError(err, 'Could not download the official syllabus PDF.');
    }
  };

  const handleSubjectStatus = async (
    sub: AcademicSubject,
    publicationStatus: AcademicPublicationStatus,
  ) => {
    try {
      const res = await apiClient.patch<{ subject: AcademicSubject }>(
        `/academics/subjects/${encodeURIComponent(sub.id)}`,
        { publicationStatus },
      );
      setSubjects((prev) => prev.map((s) => (s.id === sub.id ? res.subject : s)));
      onNotify(`Subject "${sub.name}" marked ${publicationStatus}.`);
    } catch (err) {
      handleApiError(err, 'Could not update subject status.');
    }
  };

  const handleTeacherSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      let proposedData: Record<string, unknown> = {};
      if (proposalType === 'CREATE_COURSE') {
        proposedData = {
          code: proposalCode.trim().toUpperCase(),
          name: proposalName.trim(),
          description: proposalDesc.trim(),
          degreeLevel: 'UG',
        };
      } else if (proposalType === 'CREATE_SEMESTER') {
        proposedData = {
          semesterNumber: Number(proposalSemNum),
          name: proposalName.trim() || `Semester ${proposalSemNum}`,
          academicYear: proposalYear.trim(),
          syllabusScheme: proposalScheme.trim(),
        };
      } else if (proposalType === 'CREATE_SUBJECT') {
        proposedData = {
          name: proposalName.trim(),
          code: proposalCode.trim() ? proposalCode.trim().toUpperCase() : null,
          description: proposalDesc.trim(),
          credits: proposalCredits.trim() ? Number(proposalCredits) : null,
          classification: proposalClass,
          units: parseUnitsText(proposalUnitsRaw),
        };
      }

      const res = await apiClient.post<{ submission: AcademicSubmission }>(
        '/academics/submissions',
        {
          submissionType: proposalType,
          courseId: proposalType === 'CREATE_COURSE' ? null : selectedCourseId || null,
          semesterId: proposalType === 'CREATE_SUBJECT' ? selectedSemesterId || null : null,
          summaryTitle: proposalTitle.trim(),
          proposedData,
          verificationStatus: proposalVerif,
          sourceInfo: proposalSourceTitle.trim()
            ? {
                sourceTitle: proposalSourceTitle.trim(),
                officialUrl: proposalSourceUrl.trim() || null,
                retrievalDate: new Date().toISOString().slice(0, 10),
                syllabusScheme: proposalScheme.trim() || null,
                academicYear: proposalYear.trim() || null,
              }
            : null,
        },
      );
      setSubmissions((prev) => [res.submission, ...prev]);
      setShowSubmissionForm(false);
      setProposalTitle('');
      setProposalName('');
      setProposalCode('');
      setProposalDesc('');
      setProposalCredits('');
      setProposalUnitsRaw('');
      setProposalSourceTitle('');
      setProposalSourceUrl('');
      setTab('submissions');
      onNotify('Submission saved as PENDING for Admin review.');
    } catch (err) {
      handleApiError(err, 'Could not submit academic proposal.');
    }
  };

  const handleApproveSubmission = async (id: string) => {
    try {
      await apiClient.post(`/academics/submissions/${encodeURIComponent(id)}/approve`);
      onNotify('Submission approved and published.');
      await loadCoreData();
    } catch (err) {
      handleApiError(err, 'Could not approve submission.');
    }
  };

  const handleRejectSubmission = async (id: string) => {
    if (rejectReason.trim().length < 3) {
      onNotify('Please provide a rejection reason (at least 3 characters).');
      return;
    }
    try {
      await apiClient.post(`/academics/submissions/${encodeURIComponent(id)}/reject`, {
        reason: rejectReason.trim(),
      });
      setRejectingId(null);
      setRejectReason('');
      onNotify('Submission rejected with reason.');
      await loadCoreData();
    } catch (err) {
      handleApiError(err, 'Could not reject submission.');
    }
  };

  const handleAddResearchSource = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiClient.post<{ source: AcademicResearchSource }>(
        '/academics/research-sources',
        {
          courseCode: resCourseCode.trim().toUpperCase(),
          semesterRange: resSemRange.trim(),
          syllabusScheme: resScheme.trim(),
          academicYear: resYear.trim(),
          sourceTitle: resTitle.trim(),
          officialUrl: resUrl.trim() || null,
          retrievalDate: new Date().toISOString().slice(0, 10),
          verificationStatus: resVerif,
          notes: resNotes.trim(),
        },
      );
      setResearchSources((prev) => [res.source, ...prev]);
      setShowResearchForm(false);
      setResTitle('');
      setResUrl('');
      setResSemRange('');
      setResNotes('');
      onNotify('Research source saved for Admin review.');
    } catch (err) {
      handleApiError(err, 'Could not add research source.');
    }
  };

  const handleReviewResearchSource = async (
    id: string,
    reviewStatus: 'APPROVED' | 'REJECTED',
    verificationStatus?: AcademicVerificationStatus,
  ) => {
    try {
      const res = await apiClient.patch<{ source: AcademicResearchSource }>(
        `/academics/research-sources/${encodeURIComponent(id)}`,
        {
          reviewStatus,
          ...(verificationStatus ? { verificationStatus } : {}),
        },
      );
      setResearchSources((prev) => prev.map((s) => (s.id === id ? res.source : s)));
      onNotify(`Research source marked ${reviewStatus}.`);
    } catch (err) {
      handleApiError(err, 'Could not update research source.');
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-4 py-16 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--line)] bg-[var(--surface)]/80 backdrop-blur-md">
          <Lock className="h-6 w-6 text-[var(--teal)]" />
        </div>
        <h1 className="font-display mt-5 text-2xl font-semibold tracking-tight text-[var(--ink)]">
          Sign in to access the Academic Hub
        </h1>
        <p className="mt-2 max-w-lg text-sm text-[var(--muted)]">
          Official courses, RCU syllabus schemes, semesters, subjects, and verification statuses are
          protected by CampusGenie authentication and role permissions. No placeholder syllabus data
          is fabricated in preview mode.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="cg-btn cg-btn-solid mt-6 h-10 px-5 text-sm font-semibold"
        >
          Sign in to continue
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/78 p-5 backdrop-blur-md">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--teal)]">
            <GraduationCap className="h-4 w-4" />
            <span>KLE College of BCA, Gokak · RCU Affiliated</span>
          </div>
          <h1 className="font-display mt-1 text-2xl font-semibold tracking-tight text-[var(--ink)]">
            Academic Hub
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
            {isStudent
              ? 'View your registered course and semester or explore all published courses, semesters, and verified syllabus details.'
              : isTeacher
                ? 'Browse academic structure, submit new syllabus entries or updates for Admin approval, and track official RCU sources.'
                : 'Manage courses, semesters, subjects, teacher submissions, and official RCU/KLE research source verification.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadCoreData()}
            disabled={loading}
            className="cg-btn cg-btn-ghost h-9 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {(isTeacher || isAdmin) && (
            <button
              type="button"
              onClick={() => setShowSubmissionForm((v) => !v)}
              className="cg-btn cg-btn-solid h-9 px-3.5 text-xs font-semibold"
            >
              <Send className="h-3.5 w-3.5" />
              Submit Proposal
            </button>
          )}
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="rounded-[8px] border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Student Registered Course Banner (separate from browsing selection!) */}
      {isStudent && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--line)] bg-[var(--surface)]/72 px-4 py-3 backdrop-blur-md">
          <div className="text-sm">
            <span className="font-semibold text-[var(--ink)]">My Registered Program: </span>
            {profile?.course ? (
              <span className="text-[var(--ink)]">
                {profile.course.code} — {profile.course.name}
                {profile.semester ? ` · ${profile.semester.name} (${profile.semester.academicYear})` : ''}
              </span>
            ) : (
              <span className="text-[var(--muted)]">Not set yet</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setBrowseMode('registered');
                if (profile?.registeredCourseId) {
                  setSelectedCourseId(profile.registeredCourseId);
                  setSelectedSemesterId(profile.registeredSemesterId ?? '');
                }
              }}
              className={`cg-btn h-8 px-3 text-xs ${
                browseMode === 'registered' ? 'cg-btn-solid' : 'cg-btn-ghost'
              }`}
            >
              My Registered
            </button>
            <button
              type="button"
              onClick={() => setBrowseMode('explore')}
              className={`cg-btn h-8 px-3 text-xs ${
                browseMode === 'explore' ? 'cg-btn-solid' : 'cg-btn-ghost'
              }`}
            >
              Explore All Courses
            </button>
            <button
              type="button"
              onClick={() => {
                setRegCourseId(profile?.registeredCourseId ?? '');
                setRegSemesterId(profile?.registeredSemesterId ?? '');
                setEditingProfile((v) => !v);
              }}
              className="cg-btn cg-btn-ghost h-8 px-3 text-xs"
            >
              {editingProfile ? 'Cancel' : 'Update Registration'}
            </button>
          </div>
        </div>
      )}

      {isStudent && editingProfile && (
        <form
          onSubmit={handleSaveProfile}
          className="grid gap-3 rounded-[10px] border border-[var(--line)] bg-[var(--surface)]/80 p-4 sm:grid-cols-3"
        >
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
              Registered Course
            </label>
            <select
              value={regCourseId}
              onChange={(e) => {
                setRegCourseId(e.target.value);
                setRegSemesterId('');
              }}
              className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 text-sm text-[var(--ink)]"
            >
              <option value="">— Select course —</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--muted)]">
              Registered Semester
            </label>
            <select
              value={regSemesterId}
              onChange={(e) => setRegSemesterId(e.target.value)}
              className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 text-sm text-[var(--ink)]"
              disabled={!regCourseId}
            >
              <option value="">— Select semester —</option>
              {regSemesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.academicYear} · {s.syllabusScheme})
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <button type="submit" className="cg-btn cg-btn-solid h-9 w-full text-xs font-semibold">
              Save Registered Details
            </button>
          </div>
        </form>
      )}

      {/* Teacher/Admin Tabs */}
      {(isAdmin || isTeacher) && (
        <div className="flex flex-wrap gap-1 border-b border-[var(--line)] pb-2">
          <button
            type="button"
            onClick={() => setTab('catalog')}
            className={`cg-btn h-9 px-3.5 text-xs font-medium ${
              tab === 'catalog' ? 'cg-btn-solid' : 'cg-btn-ghost'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Courses & Syllabi ({courses.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('submissions')}
            className={`cg-btn h-9 px-3.5 text-xs font-medium ${
              tab === 'submissions' ? 'cg-btn-solid' : 'cg-btn-ghost'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            {isAdmin ? 'Approval Queue' : 'My Submissions'} ({submissions.filter((s) => s.status === 'PENDING').length} pending)
          </button>
          <button
            type="button"
            onClick={() => setTab('research')}
            className={`cg-btn h-9 px-3.5 text-xs font-medium ${
              tab === 'research' ? 'cg-btn-solid' : 'cg-btn-ghost'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Official RCU/KLE Sources ({researchSources.length})
          </button>
        </div>
      )}

      {/* Teacher Submission Drawer */}
      {(isTeacher || isAdmin) && showSubmissionForm && (
        <form
          onSubmit={handleTeacherSubmit}
          className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/85 p-5 backdrop-blur-md"
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-[var(--ink)]">
              Submit Academic Proposal (Saved as PENDING)
            </h2>
            <button
              type="button"
              onClick={() => setShowSubmissionForm(false)}
              className="text-xs text-[var(--muted)] hover:text-[var(--ink)]"
            >
              Close
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs">
              <span className="mb-1 block text-[var(--muted)]">Submission Type</span>
              <select
                value={proposalType}
                onChange={(e) => setProposalType(e.target.value as AcademicSubmissionType)}
                className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 text-sm text-[var(--ink)]"
              >
                <option value="CREATE_SUBJECT">New Subject</option>
                <option value="CREATE_SEMESTER">New Semester</option>
                <option value="CREATE_COURSE">New Course</option>
              </select>
            </label>
            <label className="text-xs sm:col-span-2">
              <span className="mb-1 block text-[var(--muted)]">Summary Title *</span>
              <input
                required
                value={proposalTitle}
                onChange={(e) => setProposalTitle(e.target.value)}
                placeholder="e.g., Add BCA Sem 1 Problem Solving Techniques"
                className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-[var(--muted)]">Name *</span>
              <input
                required
                value={proposalName}
                onChange={(e) => setProposalName(e.target.value)}
                placeholder={proposalType === 'CREATE_SEMESTER' ? 'Semester 1' : 'Course or Subject Name'}
                className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
              />
            </label>
            {proposalType !== 'CREATE_SEMESTER' && (
              <label className="text-xs">
                <span className="mb-1 block text-[var(--muted)]">
                  Code {proposalType === 'CREATE_COURSE' ? '*' : '(leave blank if unverified)'}
                </span>
                <input
                  required={proposalType === 'CREATE_COURSE'}
                  value={proposalCode}
                  onChange={(e) => setProposalCode(e.target.value)}
                  placeholder={proposalType === 'CREATE_COURSE' ? 'BCA' : 'Official code only'}
                  className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
                />
              </label>
            )}
            {proposalType === 'CREATE_SEMESTER' && (
              <>
                <label className="text-xs">
                  <span className="mb-1 block text-[var(--muted)]">Semester Number *</span>
                  <input
                    required
                    type="number"
                    min={1}
                    max={16}
                    value={proposalSemNum}
                    onChange={(e) => setProposalSemNum(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
                  />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-[var(--muted)]">Academic Year *</span>
                  <input
                    required
                    value={proposalYear}
                    onChange={(e) => setProposalYear(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
                  />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-[var(--muted)]">Syllabus Scheme *</span>
                  <input
                    required
                    value={proposalScheme}
                    onChange={(e) => setProposalScheme(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
                  />
                </label>
              </>
            )}
            {proposalType === 'CREATE_SUBJECT' && (
              <>
                <label className="text-xs">
                  <span className="mb-1 block text-[var(--muted)]">Credits (blank if unverified)</span>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    max={30}
                    value={proposalCredits}
                    onChange={(e) => setProposalCredits(e.target.value)}
                    className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
                  />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-[var(--muted)]">Classification</span>
                  <select
                    value={proposalClass}
                    onChange={(e) => setProposalClass(e.target.value as SubjectClassification)}
                    className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 text-sm text-[var(--ink)]"
                  >
                    {(Object.keys(CLASSIFICATION_LABELS) as SubjectClassification[]).map((k) => (
                      <option key={k} value={k}>
                        {CLASSIFICATION_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label className="text-xs">
              <span className="mb-1 block text-[var(--muted)]">Verification Label</span>
              <select
                value={proposalVerif}
                onChange={(e) => setProposalVerif(e.target.value as AcademicVerificationStatus)}
                className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 text-sm text-[var(--ink)]"
              >
                {(Object.keys(VERIFICATION_META) as AcademicVerificationStatus[]).map((k) => (
                  <option key={k} value={k}>
                    {VERIFICATION_META[k].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-[var(--muted)]">Official Source Title</span>
              <input
                value={proposalSourceTitle}
                onChange={(e) => setProposalSourceTitle(e.target.value)}
                placeholder="e.g., RCU-SEP-UG-2024 Official PDF"
                className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-[var(--muted)]">Official Source URL (http/https)</span>
              <input
                value={proposalSourceUrl}
                onChange={(e) => setProposalSourceUrl(e.target.value)}
                placeholder="https://rcub.ac.in/..."
                className="h-9 w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-sm text-[var(--ink)]"
              />
            </label>
            {proposalType !== 'CREATE_SEMESTER' && (
              <label className="text-xs sm:col-span-2 lg:col-span-3">
                <span className="mb-1 block text-[var(--muted)]">Description</span>
                <textarea
                  rows={2}
                  value={proposalDesc}
                  onChange={(e) => setProposalDesc(e.target.value)}
                  className="w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] p-2.5 text-sm text-[var(--ink)]"
                />
              </label>
            )}
            {proposalType === 'CREATE_SUBJECT' && (
              <label className="text-xs sm:col-span-2 lg:col-span-3">
                <span className="mb-1 block text-[var(--muted)]">
                  Units & Chapters (one per line: <code>1: Unit Title | Chapter A; Chapter B</code>)
                </span>
                <textarea
                  rows={3}
                  value={proposalUnitsRaw}
                  onChange={(e) => setProposalUnitsRaw(e.target.value)}
                  placeholder="Leave blank if official syllabus units are not yet verified."
                  className="w-full rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] p-2.5 text-sm text-[var(--ink)]"
                />
              </label>
            )}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSubmissionForm(false)}
              className="cg-btn cg-btn-ghost h-9 px-3 text-xs"
            >
              Cancel
            </button>
            <button type="submit" className="cg-btn cg-btn-solid h-9 px-4 text-xs font-semibold">
              Submit as Pending
            </button>
          </div>
        </form>
      )}

      {/* TAB 1: CATALOG (Courses → Semesters → Subjects) */}
      {(isStudent || tab === 'catalog') && (
        <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
          {/* Courses List */}
          <div className="flex flex-col gap-3 rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/78 p-4 backdrop-blur-md">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--ink)]">Courses</h2>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowCourseForm((v) => !v)}
                  className="cg-btn cg-btn-ghost h-7 px-2 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              )}
            </div>

            {isAdmin && showCourseForm && (
              <form
                onSubmit={handleCreateCourse}
                className="flex flex-col gap-2 rounded-[8px] border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-xs"
              >
                <input
                  required
                  value={courseCode}
                  onChange={(e) => setCourseCode(e.target.value)}
                  placeholder="Code (e.g., BCA, MCA)"
                  className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                />
                <input
                  required
                  value={courseName}
                  onChange={(e) => setCourseName(e.target.value)}
                  placeholder="Full course name"
                  className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={courseDegree}
                    onChange={(e) => setCourseDegree(e.target.value as AcademicDegreeLevel)}
                    className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
                  >
                    <option value="UG">UG</option>
                    <option value="PG">PG</option>
                    <option value="DIPLOMA">Diploma</option>
                    <option value="CERTIFICATE">Certificate</option>
                    <option value="OTHER">Other</option>
                  </select>
                  <select
                    value={courseStatus}
                    onChange={(e) => setCourseStatus(e.target.value as AcademicCourseStatus)}
                    className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
                  >
                    <option value="INACTIVE">Inactive</option>
                    <option value="ACTIVE">Active</option>
                    <option value="ARCHIVED">Archived</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    step="0.5"
                    min={0.5}
                    max={8}
                    value={courseDuration}
                    onChange={(e) => setCourseDuration(e.target.value)}
                    placeholder="Years (opt)"
                    className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                  />
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={courseExpectedSems}
                    onChange={(e) => setCourseExpectedSems(e.target.value)}
                    placeholder="Semesters (opt)"
                    className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                  />
                </div>
                <input
                  value={courseAffil}
                  onChange={(e) => setCourseAffil(e.target.value)}
                  placeholder="University affiliation"
                  className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                />
                <select
                  value={courseVerif}
                  onChange={(e) => setCourseVerif(e.target.value as AcademicVerificationStatus)}
                  className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
                >
                  {(Object.keys(VERIFICATION_META) as AcademicVerificationStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {VERIFICATION_META[k].label}
                    </option>
                  ))}
                </select>
                <input
                  value={courseSourceTitle}
                  onChange={(e) => setCourseSourceTitle(e.target.value)}
                  placeholder="Official source title (opt)"
                  className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                />
                <input
                  value={courseSourceUrl}
                  onChange={(e) => setCourseSourceUrl(e.target.value)}
                  placeholder="Source URL (https://...)"
                  className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                />
                <textarea
                  rows={2}
                  value={courseDesc}
                  onChange={(e) => setCourseDesc(e.target.value)}
                  placeholder="Description"
                  className="rounded-[5px] border border-[var(--line)] bg-[var(--surface)] p-2 text-[var(--ink)]"
                />
                <button type="submit" className="cg-btn cg-btn-solid h-8 text-xs font-semibold">
                  Save Course
                </button>
              </form>
            )}

            {courses.length === 0 ? (
              <p className="rounded-[8px] border border-dashed border-[var(--line)] p-4 text-xs text-[var(--muted)]">
                {isStudent
                  ? 'No courses have been approved and published yet. Admin review is required before courses appear here.'
                  : 'No courses added yet.'}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {courses.map((c) => {
                  const active = c.id === selectedCourseId;
                  return (
                    <div
                      key={c.id}
                      className={`rounded-[8px] border p-3 transition-colors ${
                        active
                          ? 'border-[var(--teal)]/60 bg-[var(--teal)]/10'
                          : 'border-[var(--line)] bg-[var(--surface-subtle)]/70 hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCourseId(c.id);
                          setSelectedSemesterId('');
                          if (isStudent && c.id !== profile?.registeredCourseId) {
                            setBrowseMode('explore');
                          }
                        }}
                        className="w-full text-left"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular text-sm font-bold text-[var(--ink)]">
                            {c.code}
                          </span>
                          <StatusBadge status={c.status} />
                        </div>
                        <p className="mt-0.5 text-xs font-medium text-[var(--ink)]">{c.name}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <VerificationBadge status={c.verificationStatus} />
                          <span className="text-[11px] text-[var(--muted)]">
                            {c.durationYears ? `${c.durationYears} yrs` : 'Duration unverified'} ·{' '}
                            {c.expectedSemesters ? `${c.expectedSemesters} sems` : 'Sems unverified'}
                          </span>
                        </div>
                      </button>

                      {isAdmin && (
                        <div className="mt-2 flex flex-wrap gap-1 border-t border-[var(--line)] pt-2">
                          {c.status !== 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() => void handleCourseStatus(c, 'ACTIVE')}
                              className="rounded border border-emerald-500/35 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                            >
                              Activate
                            </button>
                          )}
                          {c.status === 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() => void handleCourseStatus(c, 'INACTIVE')}
                              className="rounded border border-amber-500/35 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-500/10 dark:text-amber-300"
                            >
                              Deactivate
                            </button>
                          )}
                          {c.status !== 'ARCHIVED' && (
                            <button
                              type="button"
                              onClick={() => void handleCourseStatus(c, 'ARCHIVED')}
                              className="inline-flex items-center gap-1 rounded border border-[var(--line)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted)] hover:text-[var(--ink)]"
                            >
                              <Archive className="h-2.5 w-2.5" />
                              Archive
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Pane: Semesters & Subjects */}
          <div className="flex flex-col gap-4">
            {!selectedCourse ? (
              <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/75 p-8 text-center text-sm text-[var(--muted)]">
                Select a course to view its semesters, syllabus scheme, and subjects.
              </div>
            ) : (
              <>
                {/* Selected Course Detail Card */}
                <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/78 p-5 backdrop-blur-md">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-display text-xl font-semibold text-[var(--ink)]">
                          {selectedCourse.code} — {selectedCourse.name}
                        </h2>
                        <VerificationBadge status={selectedCourse.verificationStatus} />
                        <StatusBadge status={selectedCourse.status} />
                      </div>
                      <p className="mt-1 text-xs text-[var(--muted)]">
                        {selectedCourse.universityAffiliation} · {selectedCourse.degreeLevel}
                      </p>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowSemesterForm((v) => !v)}
                        className="cg-btn cg-btn-solid h-8 px-3 text-xs font-semibold"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Semester
                      </button>
                    )}
                  </div>
                  {selectedCourse.description && (
                    <p className="mt-2 text-sm text-[var(--ink)]/90">{selectedCourse.description}</p>
                  )}
                  {selectedCourse.sourceInfo && (
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
                      <span>Source: {selectedCourse.sourceInfo.sourceTitle}</span>
                      {selectedCourse.sourceInfo.retrievalDate && (
                        <span>Retrieved: {selectedCourse.sourceInfo.retrievalDate}</span>
                      )}
                      {safeHref(selectedCourse.sourceInfo.officialUrl) && (
                        <a
                          href={safeHref(selectedCourse.sourceInfo.officialUrl)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-[var(--teal)] hover:underline"
                        >
                          Official link <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  )}

                  {/* Admin Add Semester Form */}
                  {isAdmin && showSemesterForm && (
                    <form
                      onSubmit={handleCreateSemester}
                      className="mt-4 grid gap-2.5 rounded-[8px] border border-[var(--line)] bg-[var(--surface-subtle)] p-3.5 text-xs sm:grid-cols-3"
                    >
                      <input
                        required
                        type="number"
                        min={1}
                        max={16}
                        value={semNum}
                        onChange={(e) => {
                          setSemNum(e.target.value);
                          setSemName(`Semester ${e.target.value}`);
                        }}
                        placeholder="Semester #"
                        className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                      />
                      <input
                        required
                        value={semName}
                        onChange={(e) => setSemName(e.target.value)}
                        placeholder="Semester Name"
                        className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                      />
                      <input
                        required
                        value={semYear}
                        onChange={(e) => setSemYear(e.target.value)}
                        placeholder="Academic Year (2024-25)"
                        className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                      />
                      <input
                        required
                        value={semScheme}
                        onChange={(e) => setSemScheme(e.target.value)}
                        placeholder="Syllabus Scheme"
                        className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                      />
                      <select
                        value={semPubStatus}
                        onChange={(e) => setSemPubStatus(e.target.value as AcademicPublicationStatus)}
                        className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
                      >
                        <option value="DRAFT">Draft</option>
                        <option value="APPROVED">Approved (Publish)</option>
                        <option value="PENDING">Pending</option>
                        <option value="ARCHIVED">Archived</option>
                      </select>
                      <select
                        value={semVerif}
                        onChange={(e) => setSemVerif(e.target.value as AcademicVerificationStatus)}
                        className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
                      >
                        {(Object.keys(VERIFICATION_META) as AcademicVerificationStatus[]).map((k) => (
                          <option key={k} value={k}>
                            {VERIFICATION_META[k].label}
                          </option>
                        ))}
                      </select>
                      <input
                        value={semSourceTitle}
                        onChange={(e) => setSemSourceTitle(e.target.value)}
                        placeholder="Source title (opt)"
                        className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                      />
                      <input
                        value={semSourceUrl}
                        onChange={(e) => setSemSourceUrl(e.target.value)}
                        placeholder="Official URL (opt)"
                        className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                      />
                      <button type="submit" className="cg-btn cg-btn-solid h-8 text-xs font-semibold">
                        Create Semester
                      </button>
                    </form>
                  )}

                  {isAdmin && <SyllabusImportPanel course={selectedCourse} onNotify={onNotify} />}

                  {/* Semester Selector Pills */}
                  <div className="mt-4 flex flex-wrap gap-2">
                    {semesters.length === 0 ? (
                      <p className="text-xs text-[var(--muted)]">
                        {isStudent
                          ? 'No approved semesters published for this course yet.'
                          : 'No semesters configured for this course yet.'}
                      </p>
                    ) : (
                      semesters.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setSelectedSemesterId(s.id)}
                          className={`rounded-[7px] border px-3 py-1.5 text-left text-xs transition-colors ${
                            s.id === selectedSemesterId
                              ? 'border-[var(--teal)] bg-[var(--teal)]/12 font-semibold text-[var(--ink)]'
                              : 'border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--muted)] hover:text-[var(--ink)]'
                          }`}
                        >
                          <span>{s.name}</span>
                          <span className="ml-1.5 opacity-75">· {s.academicYear}</span>
                          {!isStudent && (
                            <span className="ml-1.5 text-[10px] uppercase">({s.publicationStatus})</span>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>

                {/* Selected Semester + Subjects */}
                {selectedSemester && (
                  <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/78 p-5 backdrop-blur-md">
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--line)] pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <BookOpen className="h-4 w-4 text-[var(--teal)]" />
                          <h3 className="text-base font-semibold text-[var(--ink)]">
                            {selectedSemester.name} · {selectedSemester.syllabusScheme}
                          </h3>
                          <VerificationBadge status={selectedSemester.verificationStatus} />
                          {!isStudent && <StatusBadge status={selectedSemester.publicationStatus} />}
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--muted)]">
                          Academic Year: {selectedSemester.academicYear}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {isAdmin && selectedSemester.publicationStatus !== 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() => void handleSemesterStatus(selectedSemester, 'APPROVED')}
                            className="cg-btn cg-btn-ghost h-8 px-2.5 text-xs text-emerald-700 dark:text-emerald-300"
                          >
                            Approve & Publish
                          </button>
                        )}
                        {isAdmin && selectedSemester.publicationStatus === 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() => void handleSemesterStatus(selectedSemester, 'ARCHIVED')}
                            className="cg-btn cg-btn-ghost h-8 px-2.5 text-xs"
                          >
                            Archive
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setShowSubjectForm((v) => !v)}
                            className="cg-btn cg-btn-solid h-8 px-3 text-xs font-semibold"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add Subject
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Admin Add Subject Form */}
                    {isAdmin && showSubjectForm && (
                      <form
                        onSubmit={handleCreateSubject}
                        className="mt-4 grid gap-2.5 rounded-[8px] border border-[var(--line)] bg-[var(--surface-subtle)] p-3.5 text-xs sm:grid-cols-3"
                      >
                        <input
                          required
                          value={subName}
                          onChange={(e) => setSubName(e.target.value)}
                          placeholder="Subject Name *"
                          className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                        />
                        <input
                          value={subCode}
                          onChange={(e) => setSubCode(e.target.value)}
                          placeholder="Subject Code (blank if unverified)"
                          className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                        />
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          max={30}
                          value={subCredits}
                          onChange={(e) => setSubCredits(e.target.value)}
                          placeholder="Credits (blank if unverified)"
                          className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                        />
                        <select
                          value={subClass}
                          onChange={(e) => setSubClass(e.target.value as SubjectClassification)}
                          className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
                        >
                          {(Object.keys(CLASSIFICATION_LABELS) as SubjectClassification[]).map((k) => (
                            <option key={k} value={k}>
                              {CLASSIFICATION_LABELS[k]}
                            </option>
                          ))}
                        </select>
                        <select
                          value={subPubStatus}
                          onChange={(e) => setSubPubStatus(e.target.value as AcademicPublicationStatus)}
                          className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
                        >
                          <option value="DRAFT">Draft</option>
                          <option value="APPROVED">Approved (Publish)</option>
                          <option value="PENDING">Pending</option>
                          <option value="ARCHIVED">Archived</option>
                        </select>
                        <select
                          value={subVerif}
                          onChange={(e) => setSubVerif(e.target.value as AcademicVerificationStatus)}
                          className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
                        >
                          {(Object.keys(VERIFICATION_META) as AcademicVerificationStatus[]).map((k) => (
                            <option key={k} value={k}>
                              {VERIFICATION_META[k].label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={subDocId}
                          onChange={(e) => setSubDocId(e.target.value)}
                          className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
                        >
                          <option value="">No linked syllabus document</option>
                          {approvedDocuments
                            .filter((d) => d.approvalStatus === 'APPROVED')
                            .map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.title}
                              </option>
                            ))}
                        </select>
                        <input
                          value={subSourceTitle}
                          onChange={(e) => setSubSourceTitle(e.target.value)}
                          placeholder="Official source title"
                          className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                        />
                        <input
                          value={subSourceUrl}
                          onChange={(e) => setSubSourceUrl(e.target.value)}
                          placeholder="Official source URL"
                          className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
                        />
                        <textarea
                          rows={2}
                          value={subDesc}
                          onChange={(e) => setSubDesc(e.target.value)}
                          placeholder="Description (leave blank if unavailable)"
                          className="rounded-[5px] border border-[var(--line)] bg-[var(--surface)] p-2 text-[var(--ink)] sm:col-span-3"
                        />
                        <textarea
                          rows={2}
                          value={subUnitsRaw}
                          onChange={(e) => setSubUnitsRaw(e.target.value)}
                          placeholder="Units & chapters (one per line): 1: Unit Title | Chapter A; Chapter B"
                          className="rounded-[5px] border border-[var(--line)] bg-[var(--surface)] p-2 text-[var(--ink)] sm:col-span-3"
                        />
                        <div className="sm:col-span-3 flex justify-end">
                          <button type="submit" className="cg-btn cg-btn-solid h-8 px-4 text-xs font-semibold">
                            Save Subject
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Subjects List */}
                    <div className="mt-4 flex flex-col gap-2.5">
                      {subjects.length === 0 ? (
                        <p className="rounded-[8px] border border-dashed border-[var(--line)] p-6 text-center text-xs text-[var(--muted)]">
                          {isStudent
                            ? 'No approved subjects published for this semester yet.'
                            : 'No subjects added for this semester yet.'}
                        </p>
                      ) : (
                        subjects.map((sub) => {
                          const expanded = expandedSubjectId === sub.id;
                          return (
                            <div
                              key={sub.id}
                              className="rounded-[9px] border border-[var(--line)] bg-[var(--surface-subtle)]/70 p-3.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => setExpandedSubjectId(expanded ? null : sub.id)}
                                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                                >
                                  {expanded ? (
                                    <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-[var(--muted)]" />
                                  ) : (
                                    <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-[var(--muted)]" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-sm font-semibold text-[var(--ink)]">
                                        {sub.name}
                                      </span>
                                      <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                                        {sub.code ?? 'Code unverified'}
                                      </span>
                                      <VerificationBadge status={sub.verificationStatus} />
                                      {!isStudent && <StatusBadge status={sub.publicationStatus} />}
                                    </div>
                                    <p className="mt-0.5 text-xs text-[var(--muted)]">
                                      {CLASSIFICATION_LABELS[sub.classification]} ·{' '}
                                      {sub.credits !== null ? `${sub.credits} credits` : 'Credits unverified'} ·{' '}
                                      {sub.units.length} unit{sub.units.length === 1 ? '' : 's'}
                                    </p>
                                  </div>
                                </button>
                                {isAdmin && (
                                  <div className="flex gap-1">
                                    {sub.publicationStatus !== 'APPROVED' && (
                                      <button
                                        type="button"
                                        onClick={() => void handleSubjectStatus(sub, 'APPROVED')}
                                        className="rounded border border-emerald-500/35 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                                      >
                                        Publish
                                      </button>
                                    )}
                                    {sub.publicationStatus === 'APPROVED' && (
                                      <button
                                        type="button"
                                        onClick={() => void handleSubjectStatus(sub, 'ARCHIVED')}
                                        className="rounded border border-[var(--line)] px-2 py-0.5 text-[10px] text-[var(--muted)]"
                                      >
                                        Archive
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>

                              {expanded && (
                                <div className="mt-3 space-y-2.5 border-t border-[var(--line)] pt-3 text-xs">
                                  {sub.description && (
                                    <p className="text-[var(--ink)]/90">{sub.description}</p>
                                  )}
                                  {(sub.lectureHours !== null && sub.lectureHours !== undefined) ||
                                    (sub.practicalHours !== null && sub.practicalHours !== undefined) ||
                                    (sub.tutorialHours !== null && sub.tutorialHours !== undefined) ? (
                                    <p className="text-[11px] text-[var(--muted)]">
                                      Hours — Lecture: {sub.lectureHours ?? '—'} · Practical: {sub.practicalHours ?? '—'} · Tutorial: {sub.tutorialHours ?? '—'}
                                    </p>
                                  ) : null}
                                  {sub.objectives && sub.objectives.length > 0 && (
                                    <div><p className="font-semibold text-[var(--ink)]">Course objectives</p><ul className="mt-1 list-disc pl-4 text-[var(--muted)]">{sub.objectives.map((item, idx) => <li key={idx}>{item}</li>)}</ul></div>
                                  )}
                                  {sub.outcomes && sub.outcomes.length > 0 && (
                                    <div><p className="font-semibold text-[var(--ink)]">Learning outcomes</p><ul className="mt-1 list-disc pl-4 text-[var(--muted)]">{sub.outcomes.map((item, idx) => <li key={idx}>{item}</li>)}</ul></div>
                                  )}
                                  {sub.units.length > 0 ? (
                                    <div className="space-y-1.5">
                                      {sub.units.map((u) => (
                                        <div
                                          key={u.unitNumber}
                                          className="rounded-[6px] border border-[var(--line)] bg-[var(--surface)]/70 p-2.5"
                                        >
                                          <p className="font-semibold text-[var(--ink)]">
                                            Unit {u.unitNumber}: {u.title}
                                          </p>
                                          {u.description && <p className="mt-1 text-[var(--muted)]">{u.description}</p>}
                                          {u.chapters.length > 0 && (
                                            <ul className="mt-1 list-disc pl-4 text-[var(--muted)]">
                                              {u.chapters.map((ch, idx) => (
                                                <li key={idx}>{ch}</li>
                                              ))}
                                            </ul>
                                          )}
                                          {u.sourcePages && u.sourcePages.length > 0 && <p className="mt-1 text-[10px] text-[var(--muted)]">PDF pages: {u.sourcePages.join(', ')}</p>}
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-[var(--muted)]">
                                      Detailed unit breakdown is not yet verified/added.
                                    </p>
                                  )}
                                  {sub.practicals && sub.practicals.length > 0 && <div><p className="font-semibold text-[var(--ink)]">Practicals / Labs</p><ul className="mt-1 list-disc pl-4 text-[var(--muted)]">{sub.practicals.map((item, idx) => <li key={idx}>{item}</li>)}</ul></div>}
                                  {sub.assignments && sub.assignments.length > 0 && <div><p className="font-semibold text-[var(--ink)]">Assignments</p><ul className="mt-1 list-disc pl-4 text-[var(--muted)]">{sub.assignments.map((item, idx) => <li key={idx}>{item}</li>)}</ul></div>}
                                  {sub.assessment && sub.assessment.length > 0 && <div><p className="font-semibold text-[var(--ink)]">Assessment</p><ul className="mt-1 list-disc pl-4 text-[var(--muted)]">{sub.assessment.map((item, idx) => <li key={idx}>{item}</li>)}</ul></div>}
                                  {sub.textbooks && sub.textbooks.length > 0 && <div><p className="font-semibold text-[var(--ink)]">Textbooks</p><ul className="mt-1 list-disc pl-4 text-[var(--muted)]">{sub.textbooks.map((item, idx) => <li key={idx}>{item}</li>)}</ul></div>}
                                  {sub.references && sub.references.length > 0 && <div><p className="font-semibold text-[var(--ink)]">References</p><ul className="mt-1 list-disc pl-4 text-[var(--muted)]">{sub.references.map((item, idx) => <li key={idx}>{item}</li>)}</ul></div>}
                                  {sub.sourcePages && sub.sourcePages.length > 0 && <p className="text-[10px] text-[var(--muted)]">Subject source PDF pages: {sub.sourcePages.join(', ')}</p>}
                                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted)]">
                                  <div className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)]/70 p-3">
                                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                      <p className="font-semibold text-[var(--ink)]">Subject Learning Materials</p>
                                      <span className="text-[10px] text-[var(--muted)]">Admin-approved PDFs</span>
                                    </div>
                                    {isTeacher && (
                                      <form onSubmit={(event) => { event.preventDefault(); void submitSubjectMaterial(sub); }} className="mb-3 grid gap-2 rounded-[7px] border border-dashed border-[var(--line)] p-3 sm:grid-cols-[1fr_1fr_auto]">
                                        <select value={materialUploadType} onChange={(event) => setMaterialUploadType(event.target.value as typeof materialUploadType)} className="h-9 rounded border border-[var(--line)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)]">
                                          <option value="NOTES">Notes</option><option value="PRACTICAL_MANUAL">Practical Manual</option><option value="QUESTION_BANK">Question Bank</option><option value="ASSIGNMENT">Assignment</option><option value="TEXTBOOK_REFERENCE">Textbook / Reference</option><option value="SYLLABUS">Subject Syllabus</option><option value="OTHER">Other</option>
                                        </select>
                                        <input ref={materialUploadInputRef} type="file" accept="application/pdf,.pdf" onChange={(event) => setMaterialUploadFile(event.target.files?.[0] ?? null)} className="min-w-0 text-[11px] text-[var(--muted)]" />
                                        <button type="submit" disabled={!materialUploadFile || materialUploadBusy} className="cg-btn cg-btn-solid h-9 px-3 text-xs font-semibold disabled:opacity-50">{materialUploadBusy ? 'Submitting…' : 'Save / Submit'}</button>
                                        {materialUploadFeedback && <p className="sm:col-span-3 text-[11px] text-[var(--muted)]">{materialUploadFeedback}</p>}
                                      </form>
                                    )}
                                    {subjectMaterialsLoading ? (
                                      <p className="text-[11px] text-[var(--muted)]">Loading subject PDFs…</p>
                                    ) : subjectMaterials.length === 0 ? (
                                      <p className="text-[11px] text-[var(--muted)]">No approved learning PDFs are available for this subject yet.</p>
                                    ) : (
                                      <div className="space-y-2">
                                        {subjectMaterials.map((material) => {
                                          const kindLabels: Record<string, string> = {
                                            NOTES: 'Notes',
                                            PRACTICAL_MANUAL: 'Practical Manual',
                                            QUESTION_BANK: 'Question Bank',
                                            ASSIGNMENT: 'Assignment',
                                            TEXTBOOK_REFERENCE: 'Textbook / Reference',
                                            SYLLABUS: 'Subject Syllabus',
                                            OTHER: 'Other',
                                          };
                                          return (
                                            <div key={material.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--line)] px-2.5 py-2">
                                              <div className="flex min-w-0 items-start gap-2">
                                                <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--teal)]" />
                                                <div className="min-w-0">
                                                  <p className="break-words font-medium text-[var(--ink)]">{material.title}</p>
                                                  <p className="text-[10px] text-[var(--muted)]">
                                                    {kindLabels[material.materialType ?? 'OTHER'] ?? 'Learning Material'} · {material.approvalStatus === 'APPROVED' ? 'Approved' : 'Pending Admin approval'}
                                                    {material.currentVersionNumber ? ` · v${material.currentVersionNumber}` : ''}
                                                  </p>
                                                </div>
                                              </div>
                                              {material.approvalStatus === 'APPROVED' && (
                                                <div className="flex shrink-0 gap-1.5">
                                                  <button type="button" onClick={() => void viewSubjectMaterialPdf(material.id, material.title)} className="cg-btn cg-btn-ghost h-7 px-2.5 text-[10px] font-semibold">View PDF</button>
                                                  <button type="button" onClick={() => void downloadSubjectMaterialPdf(material.id, material.title)} className="cg-btn cg-btn-ghost h-7 px-2.5 text-[10px] font-semibold">Download</button>
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>

                                    {sub.syllabusDocumentId && (
                                      <button
                                        type="button"
                                        onClick={() => void downloadSyllabusPdf(sub.syllabusDocumentId!, sub.name)}
                                        className="inline-flex items-center gap-1 rounded border border-[var(--line)] px-2.5 py-1.5 font-semibold text-[var(--teal)] hover:bg-[var(--surface)]"
                                      >
                                        <FileText className="h-3 w-3" />
                                        Download Official Syllabus PDF
                                      </button>
                                    )}
                                    {sub.sourceInfo && (
                                      <>
                                        <span>Source: {sub.sourceInfo.sourceTitle}</span>
                                        {safeHref(sub.sourceInfo.officialUrl) && (
                                          <a
                                            href={safeHref(sub.sourceInfo.officialUrl)!}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 text-[var(--teal)] hover:underline"
                                          >
                                            Official link <ExternalLink className="h-3 w-3" />
                                          </a>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SUBMISSIONS (Teacher own / Admin approval queue) */}
      {(isAdmin || isTeacher) && tab === 'submissions' && (
        <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/78 p-5 backdrop-blur-md">
          <h2 className="text-base font-semibold text-[var(--ink)]">
            {isAdmin ? 'Teacher Academic Submissions Queue' : 'My Academic Submissions'}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            All teacher proposals stay PENDING until Admin approval. Students never see pending or
            rejected entries.
          </p>

          <div className="mt-4 flex flex-col gap-3">
            {submissions.length === 0 ? (
              <p className="rounded-[8px] border border-dashed border-[var(--line)] p-6 text-center text-xs text-[var(--muted)]">
                No academic submissions found.
              </p>
            ) : (
              submissions.map((sub) => (
                <div
                  key={sub.id}
                  className="rounded-[9px] border border-[var(--line)] bg-[var(--surface-subtle)]/70 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--ink)]">
                          {sub.summaryTitle}
                        </span>
                        <StatusBadge status={sub.status} />
                        <VerificationBadge status={sub.verificationStatus} />
                      </div>
                      <p className="mt-1 text-[var(--muted)]">
                        {sub.submissionType.replace(/_/g, ' ')} · Submitted by {sub.submittedByName}{' '}
                        · {new Date(sub.createdAt).toLocaleDateString()}
                      </p>
                      {sub.rejectionReason && (
                        <p className="mt-1.5 rounded bg-rose-500/10 px-2.5 py-1 text-rose-700 dark:text-rose-300">
                          Rejection reason: {sub.rejectionReason}
                        </p>
                      )}
                      {sub.sourceInfo && (
                        <p className="mt-1 text-[var(--muted)]">
                          Source: {sub.sourceInfo.sourceTitle}{' '}
                          {safeHref(sub.sourceInfo.officialUrl) && (
                            <a
                              href={safeHref(sub.sourceInfo.officialUrl)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ml-1 inline-flex items-center gap-0.5 text-[var(--teal)] hover:underline"
                            >
                              Link <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </p>
                      )}
                    </div>

                    {isAdmin && sub.status === 'PENDING' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleApproveSubmission(sub.id)}
                          className="cg-btn h-8 border border-emerald-500/40 bg-emerald-500/12 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve & Publish
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(rejectingId === sub.id ? null : sub.id);
                            setRejectReason('');
                          }}
                          className="cg-btn h-8 border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject
                        </button>
                      </div>
                    )}
                  </div>

                  {isAdmin && rejectingId === sub.id && (
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--line)] pt-3">
                      <input
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Mandatory rejection reason..."
                        className="h-8 flex-1 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRejectSubmission(sub.id)}
                        className="cg-btn cg-btn-solid h-8 px-3 text-xs font-semibold"
                      >
                        Confirm Rejection
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: OFFICIAL RCU & KLE RESEARCH SOURCES */}
      {(isAdmin || isTeacher) && tab === 'research' && (
        <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface)]/78 p-5 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[var(--ink)]">
                Official Syllabus Research Catalog (RCU & KLE)
              </h2>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                Research sources are NEVER automatically published or indexed into RAG. Admin must
                review and verify each entry directly against official portals.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowResearchForm((v) => !v)}
              className="cg-btn cg-btn-solid h-8 px-3 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Source Reference
            </button>
          </div>

          {showResearchForm && (
            <form
              onSubmit={handleAddResearchSource}
              className="mt-4 grid gap-2.5 rounded-[8px] border border-[var(--line)] bg-[var(--surface-subtle)] p-3.5 text-xs sm:grid-cols-3"
            >
              <input
                required
                value={resCourseCode}
                onChange={(e) => setResCourseCode(e.target.value)}
                placeholder="Course Code (BCA, BBA, ALL)"
                className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
              />
              <input
                required
                value={resSemRange}
                onChange={(e) => setResSemRange(e.target.value)}
                placeholder="Semester Range"
                className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
              />
              <input
                required
                value={resYear}
                onChange={(e) => setResYear(e.target.value)}
                placeholder="Academic Year (2024-25)"
                className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
              />
              <input
                required
                value={resScheme}
                onChange={(e) => setResScheme(e.target.value)}
                placeholder="Syllabus Scheme"
                className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
              />
              <select
                value={resVerif}
                onChange={(e) => setResVerif(e.target.value as AcademicVerificationStatus)}
                className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-1.5 text-[var(--ink)]"
              >
                {(Object.keys(VERIFICATION_META) as AcademicVerificationStatus[]).map((k) => (
                  <option key={k} value={k}>
                    {VERIFICATION_META[k].label}
                  </option>
                ))}
              </select>
              <input
                value={resUrl}
                onChange={(e) => setResUrl(e.target.value)}
                placeholder="Official URL (blank if unavailable)"
                className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)]"
              />
              <input
                required
                value={resTitle}
                onChange={(e) => setResTitle(e.target.value)}
                placeholder="Source Title *"
                className="h-8 rounded-[5px] border border-[var(--line)] bg-[var(--surface)] px-2 text-[var(--ink)] sm:col-span-3"
              />
              <textarea
                rows={2}
                value={resNotes}
                onChange={(e) => setResNotes(e.target.value)}
                placeholder="Notes & verification details"
                className="rounded-[5px] border border-[var(--line)] bg-[var(--surface)] p-2 text-[var(--ink)] sm:col-span-3"
              />
              <div className="flex justify-end sm:col-span-3">
                <button type="submit" className="cg-btn cg-btn-solid h-8 px-4 text-xs font-semibold">
                  Save for Review
                </button>
              </div>
            </form>
          )}

          <div className="mt-4 flex flex-col gap-2.5">
            {researchSources.map((src) => {
              const url = safeHref(src.officialUrl);
              return (
                <div
                  key={src.id}
                  className="rounded-[9px] border border-[var(--line)] bg-[var(--surface-subtle)]/70 p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular rounded border border-[var(--line)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ink)]">
                          {src.courseCode}
                        </span>
                        <span className="text-sm font-semibold text-[var(--ink)]">
                          {src.sourceTitle}
                        </span>
                        <VerificationBadge status={src.verificationStatus} />
                        <StatusBadge status={src.reviewStatus} />
                      </div>
                      <p className="mt-1 text-[var(--muted)]">
                        {src.semesterRange} · Scheme: {src.syllabusScheme} · Year: {src.academicYear}{' '}
                        · Retrieved: {src.retrievalDate}
                      </p>
                      {src.notes && <p className="mt-1 text-[var(--ink)]/90">{src.notes}</p>}
                      <div className="mt-1.5">
                        {url ? (
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-[var(--teal)] hover:underline"
                          >
                            {url} <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-rose-600 dark:text-rose-400">
                            Direct official URL unavailable — Admin must attach verified PDF.
                          </span>
                        )}
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="flex flex-wrap gap-1.5">
                        {src.reviewStatus !== 'APPROVED' && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleReviewResearchSource(
                                src.id,
                                'APPROVED',
                                src.officialUrl ? 'VERIFIED_OFFICIAL' : src.verificationStatus,
                              )
                            }
                            className="rounded border border-emerald-500/40 bg-emerald-500/12 px-2.5 py-1 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                          >
                            Mark Reviewed & Approved
                          </button>
                        )}
                        {src.reviewStatus !== 'REJECTED' && (
                          <button
                            type="button"
                            onClick={() => void handleReviewResearchSource(src.id, 'REJECTED')}
                            className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[10px] font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                          >
                            Reject
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
