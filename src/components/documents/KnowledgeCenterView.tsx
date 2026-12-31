import {
  AlertTriangle,
  CheckCircle2,
  Filter,
  History,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { DragEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { AcademicCourse, DocumentRecord, UserRole } from '../../types/campusgenie';
import { apiClient, ApiError } from '../../utils/apiClient';
import { formatFileSize, validatePdfLocally } from '../../utils/pdfValidation';

export const KNOWLEDGE_CATEGORIES = [
  'College Profile',
  'Courses and Departments',
  'Faculty Information',
  'Admissions and Eligibility',
  'Academic Information and Syllabus',
  'Examination and Results',
  'Fees and Scholarships',
  'College Handbook and Policies',
  'Hostel and Accommodation',
  'Library and Laboratories',
  'Canteen and Facilities',
  'Sports and Extracurricular Activities',
  'Transport',
  'Campus Events',
  'Notices and Announcements',
  'Placements and Career Information',
  'Other College Information',
] as const;

interface KnowledgeCenterViewProps {
  role: UserRole;
  isAuthenticated?: boolean;
  userName: string;
  documents: DocumentRecord[];
  onAddDocument: (doc: DocumentRecord) => void;
  onUpdateDocumentStatus: (docId: string, status: 'APPROVED' | 'REJECTED', reason?: string) => void;
  onNotify: (msg: string) => void;
}

export function KnowledgeCenterView({
  role,
  isAuthenticated = false,
  userName,
  documents,
  onAddDocument,
  onUpdateDocumentStatus,
  onNotify,
}: KnowledgeCenterViewProps) {
  const [activeTab, setActiveTab] = useState<'directory' | 'manual' | 'pdf' | 'syllabus' | 'admin'>('directory');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [historyDoc, setHistoryDoc] = useState<DocumentRecord | null>(null);
  const [academicCourses, setAcademicCourses] = useState<AcademicCourse[]>([]);
  const [courseId, setCourseId] = useState('ALL');
  const [coursesLoading, setCoursesLoading] = useState(false);
  const [syllabusCourseId, setSyllabusCourseId] = useState('');
  const [subjectUploadSemesterId, setSubjectUploadSemesterId] = useState('');
  const [subjectUploadSubjectId, setSubjectUploadSubjectId] = useState('');
  const [subjectUploadMaterialType, setSubjectUploadMaterialType] = useState<'NOTES' | 'PRACTICAL_MANUAL' | 'QUESTION_BANK' | 'ASSIGNMENT' | 'TEXTBOOK_REFERENCE' | 'SYLLABUS' | 'OTHER'>('NOTES');
  const [subjectUploadSemesters, setSubjectUploadSemesters] = useState<Array<{ id: string; name: string }>>([]);
  const [subjectUploadSubjects, setSubjectUploadSubjects] = useState<Array<{ id: string; name: string; code?: string | null }>>([]);
  const [subjectUploadBusy, setSubjectUploadBusy] = useState(false);
  const [subjectUploadFeedback, setSubjectUploadFeedback] = useState<string | null>(null);
  const subjectPdfInputRef = useRef<HTMLInputElement | null>(null);

  const [syllabusBusy, setSyllabusBusy] = useState(false);
  const [syllabusResults, setSyllabusResults] = useState<Array<{ fileName: string; documentId?: string; pageCount?: number; warnings?: string[]; semesters?: Array<{ semesterNumber: number; semesterName: string | null; versionNumber: number; status: string; subjects: Array<{ name: string; code: string | null; sourcePages: number[]; units: Array<{ unitNumber: number; title: string }> }> }>; error?: string }>>([]);
  const syllabusInputRef = useRef<HTMLInputElement | null>(null);
  const [syllabusHistory, setSyllabusHistory] = useState<Array<{
    id: string;
    documentId: string;
    semesterNumber: number;
    versionNumber: number;
    status: string;
    sourceLanguage: string;
    createdAt: string;
    semester: { semesterName: string | null; subjects: Array<{ name: string; code: string | null }> };
  }>>([]);
  const [syllabusHistoryLoading, setSyllabusHistoryLoading] = useState(false);
  const [syllabusReview, setSyllabusReview] = useState<{
    version: { id: string; status: string; correctionReason?: string | null; sourceLanguage: string; semester: {
      semesterNumber: number; semesterName: string | null; academicYear: string | null;
      syllabusScheme: string | null; sourcePages: number[];
      subjects: Array<{ name: string; code: string | null; category: string | null; credits: number | null;
        lectureHours: number | null; practicalHours: number | null; tutorialHours: number | null;
        objectives: string[]; outcomes: string[]; sourcePages: number[]; units: Array<{ unitNumber: number; title: string; chapters: string[]; sourcePages: number[] }>;
        practicals: string[]; assignments: string[]; assessment: string[]; textbooks: string[]; references: string[] }>;
    }};
    course: { code: string; name: string };
    source: { title: string; fileName: string; pageCount: number | null } | null;
  } | null>(null);
  const [syllabusReviewBusy, setSyllabusReviewBusy] = useState(false);
  const [syllabusReindexingId, setSyllabusReindexingId] = useState<string | null>(null);
  const [syllabusEditDraft, setSyllabusEditDraft] = useState<NonNullable<typeof syllabusReview>['version']['semester'] | null>(null);
  const [syllabusCorrectionReason, setSyllabusCorrectionReason] = useState('');


  const isAdmin = role === 'ADMIN';
  const isTeacherOrAdmin = role === 'TEACHER' || role === 'ADMIN';

  useEffect(() => {
    if (!isAuthenticated || !isTeacherOrAdmin) return;
    let active = true;
    setCoursesLoading(true);
    apiClient.get<{ courses: AcademicCourse[] }>(role === 'ADMIN' ? '/academics/courses' : '/academics/my-teaching-courses')
      .then((res) => {
        if (!active) return;
        const courses = res.courses ?? [];
        setAcademicCourses(courses);
        if (role === 'ADMIN' && courses.length > 0) setSyllabusCourseId((current) => courses.some((course) => course.id === current) ? current : courses[0].id);
        if (role === 'TEACHER' && courses.length > 0) setCourseId((current) => courses.some((course) => course.id === current) ? current : courses[0].id);
      })
      .catch(() => { if (active) setAcademicCourses([]); })
      .finally(() => { if (active) setCoursesLoading(false); });
    return () => { active = false; };
  }, [isAuthenticated, isTeacherOrAdmin, role]);

  useEffect(() => {
    if (!isAuthenticated || !isAdmin || !syllabusCourseId) { setSubjectUploadSemesters([]); setSubjectUploadSemesterId(''); setSubjectUploadSubjects([]); setSubjectUploadSubjectId(''); return; }
    let active = true;
    apiClient.get<{ semesters: Array<{ id: string; name: string }> }>(`/academics/courses/${encodeURIComponent(syllabusCourseId)}/semesters`)
      .then((result) => { if (active) { setSubjectUploadSemesters(result.semesters ?? []); setSubjectUploadSemesterId(''); setSubjectUploadSubjects([]); setSubjectUploadSubjectId(''); } })
      .catch(() => { if (active) setSubjectUploadSemesters([]); });
    return () => { active = false; };
  }, [isAuthenticated, isAdmin, syllabusCourseId]);

  useEffect(() => {
    if (!isAuthenticated || !isAdmin || !syllabusCourseId || !subjectUploadSemesterId) { setSubjectUploadSubjects([]); setSubjectUploadSubjectId(''); return; }
    let active = true;
    apiClient.get<{ subjects: Array<{ id: string; name: string; code?: string | null }> }>(`/academics/courses/${encodeURIComponent(syllabusCourseId)}/semesters/${encodeURIComponent(subjectUploadSemesterId)}/subjects`)
      .then((result) => { if (active) { setSubjectUploadSubjects(result.subjects ?? []); setSubjectUploadSubjectId(''); } })
      .catch(() => { if (active) setSubjectUploadSubjects([]); });
    return () => { active = false; };
  }, [isAuthenticated, isAdmin, syllabusCourseId, subjectUploadSemesterId]);

  const uploadSubjectMaterials = async (files: File[]) => {
    if (subjectUploadBusy || !syllabusCourseId || !subjectUploadSemesterId || !subjectUploadSubjectId || !files.length) return;
    setSubjectUploadBusy(true); setSubjectUploadFeedback(null);
    const outcomes: string[] = [];
    try {
      for (const file of files) {
        try {
          const checked = await validatePdfLocally(file);
          if (!checked.valid) throw new Error(checked.reason || 'Invalid PDF.');
          const uploaded = await apiClient.uploadBinary<{ document: DocumentRecord }>('/documents/upload', file, { headers: {
            'X-Doc-Title': file.name.replace(/\\.[^/.]+$/, ''),
            'X-Doc-Description': `Subject resource: ${subjectUploadMaterialType}`,
            'X-Doc-Type': 'Subject Material', 'X-Doc-Course-Id': syllabusCourseId,
            'X-Doc-Semester-Id': subjectUploadSemesterId, 'X-Doc-Subject-Id': subjectUploadSubjectId,
            'X-Doc-Material-Type': subjectUploadMaterialType, 'X-Doc-File-Name': file.name,
          } });
          if (uploaded.document) onAddDocument(uploaded.document);
          outcomes.push(`${file.name}: uploaded; awaiting Admin approval`);
        } catch (error) { outcomes.push(`${file.name}: ${error instanceof ApiError ? error.message : error instanceof Error ? error.message : 'Upload failed'}`); }
      }
      setSubjectUploadFeedback(outcomes.join(' · '));
      onNotify(`Subject PDF upload finished: ${outcomes.filter((item) => item.includes('awaiting Admin approval')).length} of ${files.length} uploaded.`);
    } finally { setSubjectUploadBusy(false); }
  };

  useEffect(() => {
    if (!isAuthenticated || !isAdmin || activeTab !== 'syllabus' || !syllabusCourseId) {
      setSyllabusHistory([]);
      return;
    }
    let active = true;
    setSyllabusHistoryLoading(true);
    apiClient.get<{ versions: typeof syllabusHistory }>(
      `/documents/syllabus-versions?courseId=${encodeURIComponent(syllabusCourseId)}`,
    )
      .then((res) => { if (active) setSyllabusHistory(res.versions ?? []); })
      .catch(() => { if (active) setSyllabusHistory([]); })
      .finally(() => { if (active) setSyllabusHistoryLoading(false); });
    return () => { active = false; };
  }, [isAuthenticated, isAdmin, activeTab, syllabusCourseId]);

  // Manual Entry Form State
  const [category, setCategory] = useState<(typeof KNOWLEDGE_CATEGORIES)[number]>('College Profile');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [sourceTitle, setSourceTitle] = useState('');
  const [sourceTypeRef, setSourceTypeRef] = useState('Official Website URL');
  const [sourceUrl, setSourceUrl] = useState('');
  const [pageOrSection, setPageOrSection] = useState('');
  const [verificationNotes, setVerificationNotes] = useState('');
  const [submittingManual, setSubmittingManual] = useState(false);
  const [manualFeedback, setManualFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // PDF Upload State
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pdfFeedback, setPdfFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Admin Review State
  const [rejectModalDocId, setRejectModalDocId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const handleManualSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingManual || !title.trim() || !description.trim() || !sourceTitle.trim()) return;

    setSubmittingManual(true);
    setManualFeedback(null);
    try {
      const res = await apiClient.post<{ document: DocumentRecord }>('/documents/manual', {
        category,
        courseId,
        title: title.trim(),
        description: description.trim(),
        sourceTitle: sourceTitle.trim(),
        sourceTypeRef: sourceTypeRef.trim(),
        sourceUrl: sourceUrl.trim() || undefined,
        pageOrSection: pageOrSection.trim() || undefined,
        verificationNotes: verificationNotes.trim() || undefined,
      });

      if (res?.document) {
        onAddDocument(res.document);
      }
      setManualFeedback({
        ok: true,
        text: 'Manual knowledge entry submitted successfully. Queued for Admin review.',
      });
      onNotify('Manual entry submitted.');
      setTitle('');
      setDescription('');
      setSourceTitle('');
      setSourceUrl('');
      setPageOrSection('');
      setVerificationNotes('');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to submit manual knowledge entry.';
      setManualFeedback({ ok: false, text: msg });
    } finally {
      setSubmittingManual(false);
    }
  };

  const processPdfFile = async (file: File) => {
    const localCheck = await validatePdfLocally(file);
    if (!localCheck.valid) {
      setPdfFeedback({ ok: false, text: localCheck.reason || 'Invalid PDF file.' });
      return;
    }

    try {
      const res = await apiClient.uploadBinary<{
        document: DocumentRecord;
        uploadSummary?: { scanStatus?: string; processingState?: string; readyForApproval?: boolean };
      }>('/documents/upload', file, {
        headers: {
          'X-Doc-Title': file.name.replace(/\.[^/.]+$/, ''),
          'X-Doc-Description': `Uploaded by ${userName} (${role})`,
          'X-Doc-Type': 'Handbook',
          'X-Doc-Course-Id': courseId,
          'X-Doc-File-Name': file.name,
        },
      });

      if (res?.document) {
        onAddDocument(res.document);
      }
      setPdfFeedback({
        ok: true,
        text: `PDF uploaded to private quarantine and queued for Admin approval without malware scanning (${formatFileSize(file.size)}).`,
      });
      onNotify('PDF uploaded and queued for Admin approval. No malware scan was performed.');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'PDF upload failed.';
      setPdfFeedback({ ok: false, text: msg });
    }
  };

  const retrySyllabusIndex = async (versionId: string) => {
    setSyllabusReindexingId(versionId);
    try {
      const result = await apiClient.post<{ indexing?: { chunkCount?: number } }>(
        `/documents/syllabus-versions/${encodeURIComponent(versionId)}/reindex`,
        {},
      );
      onNotify(`Syllabus source PDF indexed successfully (${result.indexing?.chunkCount ?? 0} chunks).`);
    } catch (error) {
      onNotify(error instanceof ApiError ? error.message : 'Syllabus RAG re-indexing failed.');
    } finally {
      setSyllabusReindexingId(null);
    }
  };

  const openSyllabusReview = async (versionId: string) => {
    setSyllabusReviewBusy(true);
    setSyllabusReview(null);
    try {
      const result = await apiClient.get<NonNullable<typeof syllabusReview>>(
        `/documents/syllabus-versions/${encodeURIComponent(versionId)}`,
      );
      setSyllabusReview(result);
      setSyllabusEditDraft(result.version.semester);
      setSyllabusCorrectionReason('');
    } catch (error) {
      onNotify(error instanceof ApiError ? error.message : 'Could not load syllabus review details.');
    } finally {
      setSyllabusReviewBusy(false);
    }
  };

  const saveSyllabusCorrections = async () => {
    if (!syllabusReview || !syllabusEditDraft) return;
    setSyllabusReviewBusy(true);
    try {
      const result = await apiClient.patch<{ version: NonNullable<typeof syllabusReview>['version'] }>(
        `/documents/syllabus-versions/${encodeURIComponent(syllabusReview.version.id)}`,
        { semester: syllabusEditDraft },
      );
      setSyllabusReview({ ...syllabusReview, version: { ...syllabusReview.version, ...result.version } });
      setSyllabusEditDraft(result.version.semester);
      onNotify('Syllabus corrections saved. Review the updated draft before publishing.');
      const history = await apiClient.get<{ versions: typeof syllabusHistory }>(
        `/documents/syllabus-versions?courseId=${encodeURIComponent(syllabusCourseId)}`,
      );
      setSyllabusHistory(history.versions ?? []);
    } catch (error) {
      onNotify(error instanceof ApiError ? error.message : 'Could not save syllabus corrections.');
    } finally {
      setSyllabusReviewBusy(false);
    }
  };

  const publishSyllabusSemester = async () => {
    if (!syllabusReview) return;
    const semester = syllabusEditDraft ?? syllabusReview.version.semester;
    if (!semester.academicYear?.trim() || !semester.syllabusScheme?.trim() || semester.subjects.length === 0) {
      onNotify('This draft needs an academic year, syllabus scheme, and at least one subject before publishing.');
      return;
    }
    setSyllabusReviewBusy(true);
    try {
      // Persist any edits still present in the review form before publishing.
      if (syllabusEditDraft) {
        await apiClient.patch(
          `/documents/syllabus-versions/${encodeURIComponent(syllabusReview.version.id)}`,
          { semester: syllabusEditDraft },
        );
      }
      const result = await apiClient.post<{
        subjectCount: number;
        indexingWarning: string | null;
      }>(
        `/documents/syllabus-versions/${encodeURIComponent(syllabusReview.version.id)}/publish`,
        {},
      );
      onNotify(result.indexingWarning
        ? `Semester published with ${result.subjectCount} subjects, but RAG indexing needs attention.`
        : `Semester published successfully with ${result.subjectCount} subjects.`);
      setSyllabusReview(null);
      const history = await apiClient.get<{ versions: typeof syllabusHistory }>(
        `/documents/syllabus-versions?courseId=${encodeURIComponent(syllabusCourseId)}`,
      );
      setSyllabusHistory(history.versions ?? []);
    } catch (error) {
      onNotify(error instanceof ApiError ? error.message : 'Semester publication failed. The previous published syllabus should remain available.');
    } finally {
      setSyllabusReviewBusy(false);
    }
  };

  const requestSyllabusCorrection = async () => {
    if (!syllabusReview || !syllabusCorrectionReason.trim()) return;
    setSyllabusReviewBusy(true);
    try {
      await apiClient.post(
        `/documents/syllabus-versions/${encodeURIComponent(syllabusReview.version.id)}/needs-correction`,
        { reason: syllabusCorrectionReason.trim() },
      );
      onNotify('Draft marked as needing correction. It is still unpublished.');
      setSyllabusReview(null);
      const history = await apiClient.get<{ versions: typeof syllabusHistory }>(
        `/documents/syllabus-versions?courseId=${encodeURIComponent(syllabusCourseId)}`,
      );
      setSyllabusHistory(history.versions ?? []);
    } catch (error) {
      onNotify(error instanceof ApiError ? error.message : 'Could not update the syllabus review status.');
    } finally {
      setSyllabusReviewBusy(false);
    }
  };

  const handleSyllabusBatch = async (files: File[]) => {
    if (syllabusBusy || !syllabusCourseId || files.length === 0) return;
    setSyllabusBusy(true);
    setSyllabusResults([]);
    const results: typeof syllabusResults = [];
    try {
      for (const file of files) {
        try {
          const localCheck = await validatePdfLocally(file);
          if (!localCheck.valid) {
            results.push({ fileName: file.name, error: localCheck.reason || 'Invalid PDF file.' });
            setSyllabusResults([...results]);
            continue;
          }
          const upload = await apiClient.uploadBinary<{ document: DocumentRecord }>(
            '/documents/upload',
            file,
            {
              headers: {
                'X-Doc-Title': file.name.replace(/\.[^/.]+$/, ''),
                'X-Doc-Description': `Official syllabus uploaded by ${userName}`,
                'X-Doc-Type': 'Syllabus',
                'X-Doc-Course-Id': syllabusCourseId,
                'X-Doc-File-Name': file.name,
              },
            },
          );
          if (!upload.document) throw new Error('The server did not return the uploaded syllabus record.');
          onAddDocument(upload.document);

          const saved = await apiClient.post<{
            documentId: string;
            pageCount: number;
            warnings: string[];
            semesters: Array<{
              semesterNumber: number;
              semesterName: string | null;
              versionNumber: number;
              status: string;
              subjects: Array<{ name: string; code: string | null; sourcePages: number[]; units: Array<{ unitNumber: number; title: string }> }>;
            }>;
            publicationStatus: string;
          }>(`/documents/${encodeURIComponent(upload.document.id)}/syllabus-import-draft`, {});
          results.push({
            fileName: file.name,
            documentId: saved.documentId,
            pageCount: saved.pageCount,
            warnings: saved.warnings,
            semesters: saved.semesters,
          });
        } catch (err) {
          results.push({
            fileName: file.name,
            error: err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Syllabus processing failed.',
          });
        }
        setSyllabusResults([...results]);
      }
      if (syllabusCourseId) {
        try {
          const history = await apiClient.get<{ versions: typeof syllabusHistory }>(
            `/documents/syllabus-versions?courseId=${encodeURIComponent(syllabusCourseId)}`,
          );
          setSyllabusHistory(history.versions ?? []);
        } catch {
          // The saved draft result remains visible even if refreshing history fails.
        }
      }
      const successful = results.filter((item) => item.semesters?.length).length;
      onNotify(`Syllabus extraction finished: ${successful} of ${files.length} PDF(s) saved a review draft. Nothing has been published yet.`);
    } finally {
      setSyllabusBusy(false);
    }
  };

  const handleAdminApprove = async (docId: string) => {
    try {
      const res = await apiClient.post<{
        document: DocumentRecord;
        indexing?: { state: string; chunkCount: number; error: string | null };
      }>(`/admin/documents/${encodeURIComponent(docId)}/approve`, {});
      if (res?.document) {
        onAddDocument(res.document);
      }
      if (res?.indexing && res.indexing.state !== 'INDEXED') {
        onNotify(
          `Entry approved, but RAG indexing failed: ${res.indexing.error ?? res.indexing.state}. Use Re-index to retry.`,
        );
      } else {
        onNotify(
          `Knowledge entry approved and indexed (${res?.indexing?.chunkCount ?? 0} chunks).`,
        );
      }
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Approval failed.');
    }
  };

  const handleAdminReindex = async (docId: string) => {
    try {
      const res = await apiClient.post<{
        document: DocumentRecord;
        indexing?: { chunkCount: number };
      }>(`/admin/documents/${encodeURIComponent(docId)}/reindex`, {});
      if (res?.document) {
        onAddDocument(res.document);
      }
      onNotify(`Re-indexed successfully (${res?.indexing?.chunkCount ?? 0} chunks).`);
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Re-indexing failed.');
    }
  };

  const handleAdminReject = async (docId: string) => {
    if (!rejectionReason.trim()) return;
    try {
      const res = await apiClient.post<{ document: DocumentRecord }>(
        `/admin/documents/${encodeURIComponent(docId)}/reject`,
        {
          reason: rejectionReason.trim(),
        },
      );
      if (res?.document) {
        onAddDocument(res.document);
      } else {
        onUpdateDocumentStatus(docId, 'REJECTED', rejectionReason.trim());
      }
      setRejectModalDocId(null);
      setRejectionReason('');
      onNotify('Knowledge entry rejected with feedback.');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Rejection failed.');
    }
  };

  // Dashboard Stats
  const totalEntries = documents.length;
  const pendingCount = documents.filter((d) => d.approvalStatus === 'PENDING' && d.documentType !== 'Syllabus').length;
  const approvedCount = documents.filter((d) => d.approvalStatus === 'APPROVED').length;
  const indexedCount = documents.filter((d) => {
    const ver = d.versions.find((v) => v.versionId === d.currentVersionId);
    return (ver?.processingState ?? d.processingState) === 'INDEXED';
  }).length;
  const rejectedCount = documents.filter((d) => d.approvalStatus === 'REJECTED').length;
  const pdfCount = documents.filter((d) => d.sourceType === 'PDF' || !d.sourceType).length;
  const manualCount = documents.filter((d) => d.sourceType === 'MANUAL').length;

  const filteredDocs = documents.filter((doc) => {
    const matchesSearch =
      doc.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (doc.description || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      doc.submittedBy.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesCategory =
      categoryFilter === 'ALL' || doc.documentType === categoryFilter;

    const matchesStatus =
      statusFilter === 'ALL' || doc.approvalStatus === statusFilter;

    return matchesSearch && matchesCategory && matchesStatus;
  });

  return (
    <div className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-7 sm:px-8 sm:py-9">
      {/* Header */}
      <div className="mb-6 flex flex-col justify-between gap-4 border-b border-[var(--line)] pb-5 sm:flex-row sm:items-center">
        <div>
          <p className="mb-1 text-xs font-medium text-[var(--teal)]">
            KLE College of BCA, Gokak · Centralized Knowledge Governance
          </p>
          <h1 className="font-display text-[clamp(1.8rem,2.8vw,2.4rem)] font-semibold leading-tight tracking-[-0.02em] text-[var(--ink)]">
            College Knowledge Center
          </h1>
          <p className="mt-1 max-w-[66ch] text-sm text-[var(--muted)]">
            Contribute verified college facts via Official PDF upload or Category Manual Entry with mandatory source evidence. Admin approval is strictly required before information enters RAG indexing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isTeacherOrAdmin && (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('manual')}
                className={`cg-btn h-9 px-3.5 text-[13px] font-semibold ${
                  activeTab === 'manual' ? 'cg-btn-solid' : 'cg-btn-ghost'
                }`}
              >
                <PlusCircle className="h-4 w-4 shrink-0" />
                <span>Add Manual Entry</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('pdf')}
                className={`cg-btn h-9 px-3.5 text-[13px] font-semibold ${
                  activeTab === 'pdf' ? 'cg-btn-solid' : 'cg-btn-ghost'
                }`}
              >
                <UploadCloud className="h-4 w-4 shrink-0" />
                <span>Upload PDF</span>
              </button>
            </>
          )}
          {isAdmin && pendingCount > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className={`cg-btn h-9 px-3.5 text-[13px] font-semibold ${
                activeTab === 'admin'
                  ? 'bg-[var(--amber)] text-white'
                  : 'border-[var(--amber)]/40 bg-[var(--amber-soft)] text-[var(--amber)] hover:bg-[var(--amber)] hover:text-white'
              }`}
            >
              <span>Pending Reviews ({pendingCount})</span>
            </button>
          )}
        </div>
      </div>

      {/* Admin Knowledge Dashboard Metrics Row */}
      <div className="mb-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-6">
        <div
          onClick={() => {
            setStatusFilter('ALL');
            setActiveTab('directory');
          }}
          className="cursor-pointer rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)] transition-transform hover:-translate-y-0.5"
        >
          <p className="text-xs font-medium text-[var(--muted)]">Total Entries</p>
          <p className="font-mono-tabular mt-1.5 text-2xl font-semibold text-[var(--ink)]">
            {totalEntries}
          </p>
          <p className="mt-0.5 text-xs text-[var(--muted)]">{pdfCount} PDFs · {manualCount} Manual</p>
        </div>

        <div
          onClick={() => {
            setStatusFilter('PENDING');
            setActiveTab('directory');
          }}
          className="cursor-pointer rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)] transition-transform hover:-translate-y-0.5"
        >
          <p className="text-xs font-medium text-[var(--muted)]">Pending Approval</p>
          <p className="font-mono-tabular mt-1.5 text-2xl font-semibold text-[var(--amber)]">
            {pendingCount}
          </p>
          <p className="mt-0.5 text-xs text-[var(--muted)]">Awaiting Admin review</p>
        </div>

        <div
          onClick={() => {
            setStatusFilter('APPROVED');
            setActiveTab('directory');
          }}
          className="cursor-pointer rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)] transition-transform hover:-translate-y-0.5"
        >
          <p className="text-xs font-medium text-[var(--muted)]">Approved Knowledge</p>
          <p className="font-mono-tabular mt-1.5 text-2xl font-semibold text-[var(--teal)]">
            {approvedCount}
          </p>
          <p className="mt-0.5 text-xs text-[var(--muted)]">Indexed / Ready for RAG</p>
        </div>

        <div
          onClick={() => {
            setStatusFilter('REJECTED');
            setActiveTab('directory');
          }}
          className="cursor-pointer rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)] transition-transform hover:-translate-y-0.5"
        >
          <p className="text-xs font-medium text-[var(--muted)]">Rejected Entries</p>
          <p className="font-mono-tabular mt-1.5 text-2xl font-semibold text-[var(--danger)]">
            {rejectedCount}
          </p>
          <p className="mt-0.5 text-xs text-[var(--muted)]">Returned for correction</p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)]">
          <p className="text-xs font-medium text-[var(--muted)]">Categories Covered</p>
          <p className="font-mono-tabular mt-1.5 text-2xl font-semibold text-[var(--ink)]">
            {new Set(documents.map((d) => d.documentType)).size} / 17
          </p>
          <p className="mt-0.5 text-xs text-[var(--muted)]">Structured governance</p>
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-sm)]">
          <p className="text-xs font-medium text-[var(--muted)]">RAG Indexed</p>
          <p className="font-mono-tabular mt-1.5 text-2xl font-semibold text-[var(--teal)]">
            {isAuthenticated ? indexedCount : 'Preview'}
          </p>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            {isAuthenticated ? `${indexedCount} active in vector index` : 'Sign in for live index'}
          </p>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="mb-5 flex flex-wrap items-center gap-2 border-b border-[var(--line)] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('directory')}
          className={`h-9 rounded-lg px-4 text-xs font-semibold transition-colors ${
            activeTab === 'directory'
              ? 'bg-[var(--ink)] text-[var(--surface)] dark:bg-white dark:text-black'
              : 'text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]'
          }`}
        >
          Knowledge Directory ({filteredDocs.length})
        </button>
        {isTeacherOrAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('manual')}
            className={`h-9 rounded-lg px-4 text-xs font-semibold transition-colors ${
              activeTab === 'manual'
                ? 'bg-[var(--ink)] text-[var(--surface)] dark:bg-white dark:text-black'
                : 'text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]'
            }`}
          >
            Category Manual Entry
          </button>
        )}
        {isTeacherOrAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('pdf')}
            className={`h-9 rounded-lg px-4 text-xs font-semibold transition-colors ${
              activeTab === 'pdf'
                ? 'bg-[var(--ink)] text-[var(--surface)] dark:bg-white dark:text-black'
                : 'text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]'
            }`}
          >
            Official PDF Upload
          </button>
        )}
        {isAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('syllabus')}
            className={`h-9 rounded-lg px-4 text-xs font-semibold transition-colors ${
              activeTab === 'syllabus'
                ? 'bg-[var(--ink)] text-[var(--surface)] dark:bg-white dark:text-black'
                : 'text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]'
            }`}
          >
            Syllabus Management
          </button>
        )}
        {isAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('admin')}
            className={`h-9 rounded-lg px-4 text-xs font-semibold transition-colors ${
              activeTab === 'admin'
                ? 'bg-[var(--ink)] text-[var(--surface)] dark:bg-white dark:text-black'
                : 'text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]'
            }`}
          >
            Admin Review Queue ({pendingCount})
          </button>
        )}
      </div>

      {/* TAB 1: KNOWLEDGE DIRECTORY */}
      {activeTab === 'directory' && (
        <div>
          {/* Filters & Search */}
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search knowledge entries, titles, or submitters..."
                className="cg-input h-10 w-full pl-9 pr-4 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <Filter className="h-3.5 w-3.5 text-[var(--muted)]" />
                <select
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="cg-input h-10 px-3 text-xs"
                >
                  <option value="ALL">All Categories (17)</option>
                  {KNOWLEDGE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <select
                aria-label="Filter by approval status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="cg-input h-10 px-3 text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING">Pending Approval</option>
                <option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>
          </div>

          {/* Directory Table */}
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)]">
            <table className="w-full min-w-[800px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)]">
                  <th className="px-4 py-3 font-semibold">Entry / Document Title</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 font-semibold">Source Type</th>
                  <th className="px-4 py-3 font-semibold">Submitted by</th>
                  <th className="px-4 py-3 font-semibold">Approval Status</th>
                  <th className="px-4 py-3 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredDocs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-[var(--muted)]">
                      No matching knowledge entries or documents found.
                    </td>
                  </tr>
                ) : (
                  filteredDocs.map((doc) => {
                    const currentVer = doc.versions.find((v) => v.versionId === doc.currentVersionId);
                    return (
                      <tr
                        key={doc.id}
                        className="border-b border-[var(--line)] last:border-b-0 hover:bg-[var(--bg)]"
                      >
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[var(--ink)]">{doc.title}</p>
                          <p className="max-w-[42ch] truncate text-[11.5px] text-[var(--muted)]">
                            {doc.description}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-block rounded-[5px] border border-[var(--line)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                            {doc.documentType}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs font-mono-tabular text-[var(--ink-secondary)]">
                          {doc.sourceType ?? 'PDF'}
                        </td>
                        <td className="px-4 py-3 text-xs text-[var(--muted)]">{doc.submittedBy}</td>
                        <td className="px-4 py-3">
                          <span className="font-mono-tabular text-xs text-[var(--muted)]">
                            v{doc.currentVersionNumber ?? currentVer?.versionNumber ?? doc.versions.length} ·{' '}
                          </span>
                          <span
                            className={`text-xs font-semibold ${
                              doc.approvalStatus === 'APPROVED'
                                ? 'text-[var(--teal)]'
                                : doc.approvalStatus === 'REJECTED'
                                  ? 'text-[var(--danger)]'
                                  : 'text-[var(--amber)]'
                            }`}
                          >
                            {doc.approvalStatus}
                          </span>
                          {currentVer?.processingState && doc.approvalStatus === 'APPROVED' && (
                            <p
                              className={`mt-0.5 text-[11px] font-medium ${
                                currentVer.processingState === 'INDEXED'
                                  ? 'text-[var(--teal)]'
                                  : currentVer.processingState === 'INDEXING_FAILED'
                                    ? 'text-[var(--danger)]'
                                    : 'text-[var(--muted)]'
                              }`}
                            >
                              {currentVer.processingState === 'INDEXED'
                                ? `Indexed (${currentVer.chunkCount ?? 0} chunks)`
                                : currentVer.processingState}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
                            {isAdmin && doc.documentType !== 'Syllabus' && doc.approvalStatus === 'PENDING' && doc.versions.some((v) => v.versionId === doc.currentVersionId) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleAdminApprove(doc.id)}
                                  className="inline-flex items-center gap-1 text-[var(--teal)] hover:underline"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>Approve</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRejectModalDocId(doc.id)}
                                  className="inline-flex items-center gap-1 text-[var(--danger)] hover:underline"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  <span>Reject</span>
                                </button>
                              </>
                            )}
                            {isAdmin && doc.documentType === 'Syllabus' && doc.approvalStatus === 'PENDING' && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (doc.courseId && doc.courseId !== 'ALL') setSyllabusCourseId(doc.courseId);
                                  setActiveTab('syllabus');
                                }}
                                className="inline-flex items-center gap-1 text-[var(--amber)] hover:underline"
                              >
                                <UploadCloud className="h-3.5 w-3.5" />
                                <span>Open Syllabus Manager</span>
                              </button>
                            )}
                            {isAdmin &&
                              doc.approvalStatus === 'APPROVED' &&
                              (currentVer?.processingState === 'INDEXING_FAILED' ||
                                currentVer?.processingState !== 'INDEXED') && (
                                <button
                                  type="button"
                                  onClick={() => void handleAdminReindex(doc.id)}
                                  className="inline-flex items-center gap-1 text-[var(--amber)] hover:underline"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  <span>Re-index</span>
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => setHistoryDoc(doc)}
                              className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                            >
                              <History className="h-3.5 w-3.5" />
                              <span>Versions ({doc.versions.length})</span>
                            </button>
                          </div>
                          {currentVer?.sourceTitle && (
                            <p className="mt-1 text-[11px] text-[var(--muted)]">
                              Source: {currentVer.sourceTitle}
                            </p>
                          )}
                          {currentVer?.processingState === 'INDEXING_FAILED' &&
                            currentVer.lastErrorCode && (
                              <p className="mt-0.5 max-w-[32ch] truncate text-[11px] text-[var(--danger)]">
                                {currentVer.lastErrorCode}
                              </p>
                            )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: MANUAL ENTRY FORM (17 Categories + Source Verification) */}
      {activeTab === 'manual' && isTeacherOrAdmin && (
        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-6 shadow-[var(--shadow-sm)]">
          {role === 'TEACHER' && academicCourses.length === 0 && !coursesLoading && <p className="mb-4 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-xs text-[var(--muted)]">No courses have been assigned to your teacher account yet. Ask an Admin to assign your courses before submitting knowledge.</p>}
          <div className="border-b border-[var(--line)] pb-4">
            <h2 className="font-display text-xl font-semibold text-[var(--ink)]">
              Contribute Verified Manual Knowledge Entry
            </h2>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Select one of the 17 verified college categories and provide supporting source evidence. Submitted entries require Admin review before entering RAG indexing.
            </p>
          </div>

          {manualFeedback && (
            <div
              className={`mt-4 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs font-medium ${
                manualFeedback.ok
                  ? 'border-[var(--line)] bg-[var(--teal-soft)] text-[var(--teal)]'
                  : 'border-[var(--line)] bg-[var(--danger-soft)] text-[var(--danger)]'
              }`}
            >
              {manualFeedback.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{manualFeedback.text}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleManualSubmit(e)} className="mt-5 space-y-4 text-sm">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
                  Knowledge Category
                </label>
                <select
                  aria-label="Knowledge category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as any)}
                  className="cg-input h-10 w-full px-3 text-xs"
                >
                  {KNOWLEDGE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">Course Access</label>
                <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className="cg-input h-10 w-full px-3 text-xs" disabled={coursesLoading}>
                  {role === 'ADMIN' && <option value="ALL">All courses / College-wide</option>}
                  {academicCourses.map((course) => <option key={course.id} value={course.id}>{course.code} — {course.name}</option>)}
                </select>
                <p className="mt-1 text-[11px] text-[var(--muted)]">Choose who can use this information. College-wide information is available to all courses.</p>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
                  Entry Title
                </label>
                <input
                  type="text"
                  required
                  maxLength={180}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., BCA Semester 4 Internal Examination Passing Rules"
                  className="cg-input h-10 w-full px-3 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
                Information Details (Verified College Fact)
              </label>
              <textarea
                required
                rows={5}
                maxLength={5000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Provide accurate, comprehensive details regarding KLE College of BCA, Gokak..."
                className="cg-input w-full p-3 text-xs leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
                  Source Title
                </label>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={sourceTitle}
                  onChange={(e) => setSourceTitle(e.target.value)}
                  placeholder="e.g., KLE BCA Academic Handbook 2025"
                  className="cg-input h-10 w-full px-3 text-xs"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
                  Source Type
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={sourceTypeRef}
                  onChange={(e) => setSourceTypeRef(e.target.value)}
                  placeholder="e.g., Official Website URL / Circular"
                  className="cg-input h-10 w-full px-3 text-xs"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
                  Official Website URL / Ref (Optional)
                </label>
                <input
                  type="url"
                  maxLength={500}
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  placeholder="https://klebca.edu.in/handbook"
                  className="cg-input h-10 w-full px-3 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
                  Relevant Page or Section (Optional)
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={pageOrSection}
                  onChange={(e) => setPageOrSection(e.target.value)}
                  placeholder="e.g., Page 14, Section 4.2"
                  className="cg-input h-10 w-full px-3 text-xs"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">
                  Verification Notes (Optional)
                </label>
                <input
                  type="text"
                  maxLength={1000}
                  value={verificationNotes}
                  onChange={(e) => setVerificationNotes(e.target.value)}
                  placeholder="Confirmed by Principal / Exam Controller"
                  className="cg-input h-10 w-full px-3 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={submittingManual || (role === 'TEACHER' && !academicCourses.some((course) => course.id === courseId))}
                className="cg-btn cg-btn-solid h-10 px-6 text-[13.5px] font-semibold disabled:opacity-50"
              >
                {submittingManual ? 'Submitting entry…' : 'Submit Manual Entry for Approval'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 3: OFFICIAL PDF UPLOAD */}
      {activeTab === 'pdf' && isTeacherOrAdmin && (
        <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-6 shadow-[var(--shadow-sm)]">
          {role === 'TEACHER' && academicCourses.length === 0 && !coursesLoading && <p className="mb-4 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-xs text-[var(--muted)]">No courses have been assigned to your teacher account yet. Ask an Admin to assign your courses before uploading course documents.</p>}
          <div className="border-b border-[var(--line)] pb-4">
            <h2 className="font-display text-xl font-semibold text-[var(--ink)]">
              Upload Official College PDF
            </h2>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Securely upload official PDF circulars, handbooks, and syllabi (max 20 MB). Files are stored privately and sent to Admin review. Malware scanning is not required.
            </p>
          </div>

          <div className="mb-4">
            <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-secondary)]">Course Access</label>
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className="cg-input h-10 w-full px-3 text-xs" disabled={coursesLoading}>
              <option value="ALL">All courses / College-wide</option>
              {academicCourses.map((course) => <option key={course.id} value={course.id}>{course.code} — {course.name}</option>)}
            </select>
          </div>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void processPdfFile(file);
            }}
            className={`my-5 rounded-xl border-[1.5px] border-dashed px-6 py-10 text-center transition-colors ${
              dragging
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                : 'border-[var(--line-strong)] bg-[var(--bg)]'
            }`}
          >
            <UploadCloud className="mx-auto h-8 w-8 text-[var(--accent)]" />
            <h3 className="mt-3 text-[15.5px] font-semibold text-[var(--ink)]">
              Drag and drop official PDF here
            </h3>
            <p className="mx-auto mt-1 max-w-[50ch] text-xs text-[var(--muted)]">
              Must be a valid PDF file with signature verification under 20 MB.
            </p>
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void processPdfFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={role === 'TEACHER' && (coursesLoading || !academicCourses.some((course) => course.id === courseId))}
              className="mt-4 h-9 rounded-lg bg-[var(--accent)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Browse PDF
            </button>
          </div>

          {pdfFeedback && (
            <div
              className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs font-medium ${
                pdfFeedback.ok
                  ? 'border-[var(--line)] bg-[var(--teal-soft)] text-[var(--teal)]'
                  : 'border-[var(--line)] bg-[var(--danger-soft)] text-[var(--danger)]'
              }`}
            >
              {pdfFeedback.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{pdfFeedback.text}</span>
            </div>
          )}
        </div>
      )}

      {/* ADMIN: AI SYLLABUS MANAGEMENT */}
      {activeTab === 'syllabus' && isAdmin && (
        <div className="space-y-4">
          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]">
            <h2 className="font-display text-lg font-semibold text-[var(--ink)]">Subject Learning Materials</h2>
            <p className="mt-1 text-xs text-[var(--muted)]">Upload multiple PDFs for one subject. Every file has its own approval record; students see approved files only.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-[var(--ink-secondary)]">Semester
                <select value={subjectUploadSemesterId} onChange={(event) => setSubjectUploadSemesterId(event.target.value)} className="cg-input mt-1 h-10 w-full px-3 text-xs" disabled={!syllabusCourseId || subjectUploadBusy}>
                  <option value="">Choose semester</option>{subjectUploadSemesters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-[var(--ink-secondary)]">Subject
                <select value={subjectUploadSubjectId} onChange={(event) => setSubjectUploadSubjectId(event.target.value)} className="cg-input mt-1 h-10 w-full px-3 text-xs" disabled={!subjectUploadSemesterId || subjectUploadBusy}>
                  <option value="">Choose subject</option>{subjectUploadSubjects.map((item) => <option key={item.id} value={item.id}>{item.name}{item.code ? ` — ${item.code}` : ''}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-[var(--ink-secondary)]">Document Type
                <select value={subjectUploadMaterialType} onChange={(event) => setSubjectUploadMaterialType(event.target.value as typeof subjectUploadMaterialType)} className="cg-input mt-1 h-10 w-full px-3 text-xs">
                  <option value="NOTES">Notes</option><option value="PRACTICAL_MANUAL">Practical Manual</option><option value="QUESTION_BANK">Question Bank</option><option value="ASSIGNMENT">Assignment</option><option value="TEXTBOOK_REFERENCE">Textbook / Reference</option><option value="SYLLABUS">Subject Syllabus</option><option value="OTHER">Other</option>
                </select>
              </label>
              <div className="flex items-end">
                <input ref={subjectPdfInputRef} type="file" accept=".pdf,application/pdf" multiple className="hidden" onChange={(event) => { const files = Array.from(event.target.files ?? []); if (files.length) void uploadSubjectMaterials(files); event.target.value = ''; }} />
                <button type="button" onClick={() => subjectPdfInputRef.current?.click()} disabled={!syllabusCourseId || !subjectUploadSemesterId || !subjectUploadSubjectId || subjectUploadBusy} className="cg-btn cg-btn-solid h-10 w-full px-4 text-xs font-semibold disabled:opacity-50">{subjectUploadBusy ? 'Uploading PDFs…' : 'Choose subject PDF(s)'}</button>
              </div>
            </div>
            {subjectUploadFeedback && <p className="mt-3 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-xs text-[var(--ink-secondary)]">{subjectUploadFeedback}</p>}
          </section>

          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]">
            <h2 className="font-display text-xl font-semibold text-[var(--ink)]">AI Syllabus Management</h2>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Upload one or multiple text-based PDFs. A combined PDF can contain several semesters. Scanned/image-only PDFs are not supported. AI extraction is saved as a semester-wise review draft; nothing is published in this stage.
            </p>
            <div className="mt-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-[var(--ink)]">Select course</span>
                <select
                  value={syllabusCourseId}
                  onChange={(event) => setSyllabusCourseId(event.target.value)}
                  disabled={coursesLoading || syllabusBusy}
                  className="h-10 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)]"
                >
                  <option value="">Choose course</option>
                  {academicCourses.map((course) => (
                    <option key={course.id} value={course.id}>{course.code} — {course.name}</option>
                  ))}
                </select>
              </label>
              <input
                ref={syllabusInputRef}
                type="file"
                accept=".pdf,application/pdf"
                multiple
                className="hidden"
                onChange={(event) => {
                  const selected = Array.from(event.target.files ?? []);
                  if (selected.length) void handleSyllabusBatch(selected);
                  event.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => syllabusInputRef.current?.click()}
                disabled={!syllabusCourseId || syllabusBusy || coursesLoading}
                className="cg-btn cg-btn-solid h-10 px-5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              >
                {syllabusBusy ? 'Processing PDFs…' : 'Choose PDF file(s)'}
              </button>
            </div>
            <p className="mt-3 text-[11px] text-[var(--muted)]">
              Each file is uploaded privately and extracted in sequence. If extraction fails, that file remains unpublished and the current syllabus is not replaced.
            </p>
          </section>

          <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--ink)]">Semester Version History</h3>
                <p className="mt-1 text-[11px] text-[var(--muted)]">Each semester keeps its own versions. Pending drafts do not replace the current published syllabus.</p>
              </div>
              {syllabusHistoryLoading && <span className="text-[11px] text-[var(--muted)]">Loading history…</span>}
            </div>
            {!syllabusHistoryLoading && syllabusHistory.length === 0 ? (
              <p className="mt-4 text-xs text-[var(--muted)]">No saved syllabus versions for this course yet.</p>
            ) : (
              <div className="mt-4 space-y-2">
                {syllabusHistory.map((version) => (
                  <div key={version.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--line)] p-3">
                    <div>
                      <p className="text-xs font-semibold text-[var(--ink)]">
                        Semester {version.semesterNumber} · Version {version.versionNumber}
                        {version.semester.semesterName ? ` — ${version.semester.semesterName}` : ''}
                      </p>
                      <p className="mt-1 text-[10px] text-[var(--muted)]">
                        {version.semester.subjects.length} subjects · {version.sourceLanguage} · {new Date(version.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-md border border-[var(--line)] px-2 py-1 text-[10px] font-semibold text-[var(--amber)]">{version.status.replace(/_/g, ' ')}</span>
                      {(version.status === 'PENDING_REVIEW' || version.status === 'NEEDS_CORRECTION') && (
                        <button type="button" onClick={() => void openSyllabusReview(version.id)} className="cg-btn cg-btn-outline px-3 py-1.5 text-[10px] font-semibold" disabled={syllabusReviewBusy}>
                          Review draft
                        </button>
                      )}
                      {version.status === 'PUBLISHED' && (
                        <button type="button" onClick={() => void retrySyllabusIndex(version.id)} className="cg-btn cg-btn-outline px-3 py-1.5 text-[10px] font-semibold" disabled={syllabusReindexingId === version.id}>
                          {syllabusReindexingId === version.id ? 'Indexing…' : 'Retry RAG index'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {syllabusReview && (
            <section className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ink)]">Review extracted syllabus · Semester {syllabusReview.version.semester.semesterNumber}</h3>
                  <p className="mt-1 text-[11px] text-[var(--muted)]">
                    {syllabusReview.course.code} · {syllabusReview.source?.fileName ?? 'Source PDF unavailable'} · {syllabusReview.version.sourceLanguage}
                  </p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <label className="text-[10px] font-semibold text-[var(--muted)]">Academic year
                      <input value={syllabusEditDraft?.academicYear ?? ''} onChange={(event) => setSyllabusEditDraft((current) => current ? { ...current, academicYear: event.target.value || null } : current)} placeholder="e.g. 2026-27" className="mt-1 h-9 w-full rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)]" />
                    </label>
                    <label className="text-[10px] font-semibold text-[var(--muted)]">Syllabus scheme
                      <input value={syllabusEditDraft?.syllabusScheme ?? ''} onChange={(event) => setSyllabusEditDraft((current) => current ? { ...current, syllabusScheme: event.target.value || null } : current)} placeholder="Enter the exact scheme from the PDF" className="mt-1 h-9 w-full rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)]" />
                    </label>
                  </div>
                </div>
                <button type="button" onClick={() => setSyllabusReview(null)} className="cg-btn cg-btn-outline px-3 py-1.5 text-xs">Close</button>
              </div>
              {syllabusReview.version.correctionReason && (
                <div className="mt-3 rounded-lg border border-[var(--amber)]/30 bg-[var(--amber-soft)] p-3 text-[11px] text-[var(--ink-secondary)]">
                  <strong>Correction requested:</strong> {syllabusReview.version.correctionReason}
                </div>
              )}
              <div className="mt-4 space-y-3">
                {syllabusReview.version.semester.subjects.map((subject, index) => (
                  <article key={`${subject.code ?? subject.name}-${index}`} className="rounded-lg border border-[var(--line)] p-3">
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)_100px]">
                      <input aria-label="Subject name" value={syllabusEditDraft?.subjects[index]?.name ?? subject.name} onChange={(event) => setSyllabusEditDraft((current) => current ? { ...current, subjects: current.subjects.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item) } : current)} className="h-8 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-xs font-semibold text-[var(--ink)]" />
                      <input aria-label="Subject code" value={syllabusEditDraft?.subjects[index]?.code ?? ''} onChange={(event) => setSyllabusEditDraft((current) => current ? { ...current, subjects: current.subjects.map((item, itemIndex) => itemIndex === index ? { ...item, code: event.target.value || null } : item) } : current)} placeholder="Subject code" className="h-8 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)]" />
                      <input aria-label="Credits" type="number" min="0" step="0.5" value={syllabusEditDraft?.subjects[index]?.credits ?? ''} onChange={(event) => setSyllabusEditDraft((current) => current ? { ...current, subjects: current.subjects.map((item, itemIndex) => itemIndex === index ? { ...item, credits: event.target.value === '' ? null : Number(event.target.value) } : item) } : current)} placeholder="Credits" className="h-8 rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)]" />
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--muted)]">
                      Credits: {subject.credits ?? 'Not stated'} · Lecture: {subject.lectureHours ?? '—'} · Practical: {subject.practicalHours ?? '—'} · Tutorial: {subject.tutorialHours ?? '—'}
                    </p>
                    {subject.sourcePages.length > 0 && <p className="mt-1 text-[10px] text-[var(--muted)]">Source PDF pages: {subject.sourcePages.join(', ')}</p>}
                    {subject.objectives.length > 0 && <p className="mt-2 text-[11px] text-[var(--ink-secondary)]"><strong>Objectives:</strong> {subject.objectives.join('; ')}</p>}
                    {subject.outcomes.length > 0 && <p className="mt-1 text-[11px] text-[var(--ink-secondary)]"><strong>Outcomes:</strong> {subject.outcomes.join('; ')}</p>}
                    {subject.units.map((unit) => (
                      <p key={unit.unitNumber} className="mt-1 text-[11px] text-[var(--ink-secondary)]">
                        Unit {unit.unitNumber}: {unit.title}{unit.chapters.length ? ` — ${unit.chapters.join(', ')}` : ''}{unit.sourcePages.length ? ` (PDF pages ${unit.sourcePages.join(', ')})` : ''}
                      </p>
                    ))}
                    {subject.practicals.length > 0 && <p className="mt-1 text-[11px] text-[var(--ink-secondary)]"><strong>Practicals:</strong> {subject.practicals.join('; ')}</p>}
                    {subject.assignments.length > 0 && <p className="mt-1 text-[11px] text-[var(--ink-secondary)]"><strong>Assignments:</strong> {subject.assignments.join('; ')}</p>}
                    {subject.assessment.length > 0 && <p className="mt-1 text-[11px] text-[var(--ink-secondary)]"><strong>Assessment:</strong> {subject.assessment.join('; ')}</p>}
                    {subject.textbooks.length > 0 && <p className="mt-1 text-[11px] text-[var(--ink-secondary)]"><strong>Textbooks:</strong> {subject.textbooks.join('; ')}</p>}
                    {subject.references.length > 0 && <p className="mt-1 text-[11px] text-[var(--ink-secondary)]"><strong>References:</strong> {subject.references.join('; ')}</p>}
                  </article>
                ))}
              </div>
              <div className="mt-4 border-t border-[var(--line)] pt-4">
                <label className="block text-xs font-semibold text-[var(--ink)]">Request correction</label>
                <textarea value={syllabusCorrectionReason} onChange={(event) => setSyllabusCorrectionReason(event.target.value)} rows={2} maxLength={1000} placeholder="Explain what the Admin needs to correct before publication…" className="mt-2 w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3 text-xs text-[var(--ink)]" />
                <div className="mt-2 flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => void saveSyllabusCorrections()} disabled={syllabusReviewBusy || !syllabusEditDraft} className="cg-btn cg-btn-outline px-4 py-2 text-xs font-semibold disabled:opacity-50">
                    Save Corrections
                  </button>
                  <button type="button" onClick={() => void requestSyllabusCorrection()} disabled={syllabusReviewBusy || !syllabusCorrectionReason.trim()} className="cg-btn cg-btn-outline px-4 py-2 text-xs font-semibold disabled:opacity-50">
                    Mark Needs Correction
                  </button>
                  <button
                    type="button"
                    onClick={() => void publishSyllabusSemester()}
                    disabled={syllabusReviewBusy || !syllabusReview.version.semester.academicYear?.trim() || !syllabusReview.version.semester.syllabusScheme?.trim() || syllabusReview.version.semester.subjects.length === 0}
                    className="cg-btn cg-btn-solid px-4 py-2 text-xs font-semibold disabled:opacity-50"
                  >
                    {syllabusReviewBusy ? 'Working…' : 'Publish this semester'}
                  </button>
                </div>
                <p className="mt-2 text-[10px] text-[var(--muted)]">Publishing replaces only this semester. Other semesters and archived syllabus versions are kept separately.</p>
              </div>
            </section>
          )}

          {syllabusResults.length > 0 && (
            <section className="space-y-3">
              {syllabusResults.map((result, index) => (
                <article key={`${result.fileName}-${index}`} className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--ink)]">{result.fileName}</h3>
                    <span className={`rounded-md px-2 py-1 text-[10px] font-semibold ${result.error ? 'bg-[var(--danger-soft)] text-[var(--danger)]' : 'bg-[var(--teal-soft)] text-[var(--teal)]'}`}>
                      {result.error ? 'NEEDS REVIEW' : 'SAVED REVIEW DRAFT'}
                    </span>
                  </div>
                  {result.error ? (
                    <p className="mt-2 text-xs text-[var(--danger)]">{result.error}</p>
                  ) : (
                    <>
                      <p className="mt-2 text-xs text-[var(--muted)]">{result.pageCount} readable PDF pages · Not published</p>
                      {result.warnings && result.warnings.length > 0 && (
                        <div className="mt-3 rounded-lg border border-[var(--amber)]/30 bg-[var(--amber-soft)] p-3">
                          <p className="text-[11px] font-semibold text-[var(--amber)]">AI extraction warnings</p>
                          <ul className="mt-1 list-disc space-y-1 pl-4 text-[11px] text-[var(--ink-secondary)]">
                            {result.warnings.map((warning, warningIndex) => <li key={warningIndex}>{warning}</li>)}
                          </ul>
                        </div>
                      )}
                      <div className="mt-3 space-y-3">
                        {(result.semesters ?? []).map((semester) => (
                          <div key={semester.semesterNumber} className="rounded-lg border border-[var(--line)] p-3">
                            <h4 className="text-xs font-semibold text-[var(--ink)]">Semester {semester.semesterNumber}{semester.semesterName ? ` — ${semester.semesterName}` : ''} · v{semester.versionNumber} · {semester.status}</h4>
                            <ul className="mt-2 space-y-1.5">
                              {semester.subjects.map((subject, subjectIndex) => (
                                <li key={`${subject.code ?? subject.name}-${subjectIndex}`} className="text-xs text-[var(--ink-secondary)]">
                                  <span className="font-medium">{subject.name}</span>{subject.code ? ` · ${subject.code}` : ''} · {subject.units.length} units
                                  {subject.sourcePages?.length ? <span className="ml-1 text-[var(--muted)]">· PDF pages {subject.sourcePages.join(', ')}</span> : null}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </article>
              ))}
            </section>
          )}
        </div>
      )}

      {/* TAB 4: ADMIN REVIEW WORKBENCH */}
      {activeTab === 'admin' && isAdmin && (
        <div className="space-y-4">
          <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]">
            <h2 className="font-display text-xl font-semibold text-[var(--ink)]">
              Pending Admin Approval Queue ({pendingCount})
            </h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Review pending college knowledge entries here. Official syllabus PDFs are managed separately in Syllabus Management.
            </p>
          </div>

          {documents.filter((d) => d.approvalStatus === 'PENDING' && d.documentType !== 'Syllabus').length === 0 ? (
            <div className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-8 text-center text-xs text-[var(--muted)]">
              <ShieldCheck className="mx-auto mb-2 h-7 w-7 text-[var(--teal)]" />
              <span>No pending knowledge submissions require review at this time.</span>
            </div>
          ) : (
            <div className="space-y-3">
              {documents
                .filter((d) => d.approvalStatus === 'PENDING' && d.documentType !== 'Syllabus')
                .map((doc) => {
                  const currentVer = doc.versions.find((v) => v.versionId === doc.currentVersionId);
                  return (
                    <div
                      key={doc.id}
                      className="rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-sm)]"
                    >
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="rounded-[5px] border border-[var(--line)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                              {doc.documentType}
                            </span>
                            <span className="text-xs font-semibold text-[var(--amber)]">Pending Review</span>
                          </div>
                          <h3 className="font-display mt-1.5 text-lg font-semibold text-[var(--ink)]">
                            {doc.title}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                            {doc.description}
                          </p>

                          {currentVer && (
                            <div className="mt-3 rounded-lg border border-[var(--line)] bg-[var(--bg)] p-3 text-xs space-y-1">
                              <p className="font-semibold text-[var(--ink)]">Source Evidence:</p>
                              <p className="text-[var(--muted)]">
                                Title: <span className="text-[var(--ink)]">{currentVer.sourceTitle || 'N/A'}</span> · Type: <span className="text-[var(--ink)]">{currentVer.sourceTypeRef || doc.sourceType}</span>
                              </p>
                              {currentVer.sourceUrl && (
                                <p className="truncate text-[var(--accent)]">
                                  URL: {currentVer.sourceUrl}
                                </p>
                              )}
                              {currentVer.pageOrSection && (
                                <p className="text-[var(--muted)]">Section: {currentVer.pageOrSection}</p>
                              )}
                              {currentVer.verificationNotes && (
                                <p className="text-[var(--muted)]">Notes: {currentVer.verificationNotes}</p>
                              )}
                              <p className="text-[11px] text-[var(--muted)]">Submitted by: {doc.submittedBy}</p>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleAdminApprove(doc.id)}
                            className="cg-btn cg-btn-solid h-9 px-4 text-xs font-semibold bg-[var(--teal)] text-white hover:opacity-90"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Approve</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* Version History Modal */}
      {historyDoc && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-5"
          role="dialog"
          aria-modal="true"
          onClick={() => setHistoryDoc(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <h2 className="font-display text-xl font-semibold">Version History & Governance</h2>
            <p className="mt-1 text-xs text-[var(--muted)]">{historyDoc.title}</p>

            <div className="mt-4 max-h-[360px] space-y-2.5 overflow-y-auto">
              {historyDoc.versions.map((v) => (
                <div
                  key={v.versionId}
                  className="rounded-lg border border-[var(--line)] bg-[var(--bg)] p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="font-mono-tabular">Version {v.versionNumber}</span>
                    <span
                      className={
                        v.approvalStatus === 'APPROVED'
                          ? 'text-[var(--teal)]'
                          : v.approvalStatus === 'REJECTED'
                            ? 'text-[var(--danger)]'
                            : 'text-[var(--amber)]'
                      }
                    >
                      {v.approvalStatus} {v.isCurrentApproved ? '(Active Approved)' : ''}
                    </span>
                  </div>
                  <p className="mt-1 text-[var(--muted)]">
                    Source: {v.sourceTitle || v.fileName} · Submitted by: {v.submittedBy}
                  </p>
                  {v.processingState && (
                    <p className="mt-0.5 text-[var(--muted)]">
                      RAG State: {v.processingState}
                      {typeof v.chunkCount === 'number' ? ` · ${v.chunkCount} chunks` : ''}
                      {typeof v.pageCount === 'number' ? ` · ${v.pageCount} pages` : ''}
                    </p>
                  )}
                  {v.lastErrorCode && (
                    <p className="mt-0.5 text-[var(--danger)]">Error: {v.lastErrorCode}</p>
                  )}
                  {v.sourceUrl && (
                    <p className="mt-0.5 truncate text-[var(--accent)]">URL: {v.sourceUrl}</p>
                  )}
                  {v.rejectionReason && (
                    <p className="mt-1 text-[var(--danger)]">Rejection Reason: {v.rejectionReason}</p>
                  )}
                </div>
              ))}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setHistoryDoc(null)}
                className="h-9 rounded-lg border border-[var(--line-strong)] px-4 text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rejection Reason Modal */}
      {rejectModalDocId && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/55 p-5"
          role="dialog"
          aria-modal="true"
          onClick={() => setRejectModalDocId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <h2 className="font-display text-lg font-semibold text-[var(--ink)]">
              Reject Knowledge Entry
            </h2>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Provide a clear reason for rejection so the submitter can correct and resubmit.
            </p>

            <textarea
              required
              rows={3}
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="e.g., Supporting website URL is inaccessible or lacks official verification."
              className="cg-input mt-4 w-full p-3 text-xs leading-relaxed"
            />

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalDocId(null)}
                className="cg-btn cg-btn-ghost h-9 px-4 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleAdminReject(rejectModalDocId)}
                disabled={!rejectionReason.trim()}
                className="cg-btn h-9 px-4 text-xs font-semibold bg-[var(--danger)] text-white hover:opacity-90 disabled:opacity-50"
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
