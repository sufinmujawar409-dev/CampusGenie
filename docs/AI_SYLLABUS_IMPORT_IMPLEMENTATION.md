# CampusGenie AI Syllabus Import — Implementation Specification

## Scope
Build an Admin-managed syllabus import workflow for CampusGenie, limited to KLE Society's College of BCA, Gokak (`collegeId=kle-bca-gokak`). Initial course selectors: BCA, BBA, and B.Com. Course availability and syllabus facts must remain unverified until supported by official college/university documents; never seed invented subjects, codes, credits, schemes, or semester details.

## Confirmed product decisions
- Admin can upload one PDF for one semester, multiple semester PDFs together, or one combined PDF containing multiple semesters.
- Admin chooses the course before upload.
- Do not include OCR. Only text-based PDFs with selectable text are supported; image-only scanned PDFs must be held with a clear unsupported-file explanation.\n- Extract all fields that are actually present: course, semester, academic year, syllabus scheme, subject name/code/type, credits, lecture/practical/tutorial hours, objectives/outcomes, units/chapters/descriptions, practicals/labs, assignments, assessment/marks, textbooks/authors/references.
- Preserve the source language (English, Kannada, or Hindi). Do not translate or rewrite official names.
- Publish automatically only when extraction and validation are sufficiently reliable. Hold incomplete/ambiguous records for correction; do not invent missing data.
- Replacing a syllabus makes the new successful version current and archives the previous version. If processing fails, the previous published version remains current.
- Update only the semester(s) identified in the new upload. Unmentioned semesters remain unchanged. Each semester has independent version history.
- Students see both structured syllabus content and the original official PDF.
- Preserve page-level source references for student citations and RAG.
- Admin gets a dedicated Syllabus Management page with upload history, extraction state, published semesters, and version history.

## Admin workflow
1. Open Admin → Syllabus Management.
2. Select course (BCA, BBA, B.Com), academic year, and syllabus scheme when known.
3. Add one or more PDFs; show file name, size, and upload progress.
4. Validate file type/size and PDF structure; calculate checksum to detect duplicate uploads.
5. Extract text page-by-page. If the PDF is scanned or has no usable text, use a supported OCR/vision extraction path. Preserve page numbers and original language.
6. Ask the AI to return schema-validated structured JSON. Every extracted field must carry source page references where available. Unknown values remain null/empty; never guess.
7. Validate course/semester boundaries, duplicate subjects, required identifiers, page references, and extraction completeness. Display clear warnings and hold ambiguous items.
8. Publish only validated semester records. Keep the prior published version current until the new version is fully extracted and validated.
9. Archive the superseded version and keep the original PDF accessible to students.
10. Write an audit event for upload, extraction, publication, replacement, and failure.

## Student workflow
- Academic Hub → registered course → semester.
- Show a structured subject list and full subject detail (units, outcomes, credits, hours, practicals, assessment, references when present).
- Provide an Open/Download Original PDF action.
- RAG answers must use only current published syllabus data and approved source documents. Cite the syllabus title/version and page number. If a source page cannot be established, do not fabricate one.

## Suggested data model
Keep the source PDF/version separate from extracted syllabus data so a failed extraction cannot damage the active syllabus:
- SyllabusDocument: collegeId, courseId, original file metadata, checksum, storage reference, source language, uploadedBy, createdAt.
- SyllabusVersion: documentId, version number, academicYear, scheme, detected semester IDs/numbers, processing state, publication state, extraction summary, createdAt, supersedesVersionId.
- SyllabusSemesterSnapshot: versionId, courseId, semester number, academic year, scheme, subjects[], source page references, validation state, isCurrent.
- SyllabusSubject: subject name/code/type, credits/hours, outcomes, units/chapters, practicals, assignments, assessment, references, source page references.
- SyllabusAuditEvent: actor, action, target, timestamp, requestId, summary.

Before implementation, reconcile this model with existing AcademicCourse, AcademicSemester, AcademicSubject, Document/DocumentVersion, object storage, and repository contracts. Reuse existing entities and storage where safe; avoid duplicating canonical semester/subject records. Add repository methods and Mongo indexes only after reviewing both memory and Mongo implementations.

## Processing states
UPLOADED → EXTRACTING → VALIDATING → READY_TO_PUBLISH → PUBLISHED
Alternative terminal/review states: NEEDS_CORRECTION, FAILED. Keep the previous current version active until a replacement reaches PUBLISHED.

## Security and governance
- All upload, extraction management, publication, and version restoration endpoints are ADMIN-only.
- Students can read only published/current syllabus snapshots for their registered course and semesters.
- Teachers receive no management access unless a later product decision grants it.
- Enforce collegeId on every record and query.
- Keep private student conversations and personal notes inaccessible to Admin syllabus workflows.
- Apply upload size limits, strict PDF validation, checksum/integrity checks, request rate limits, and audit logging.
- Do not claim a PDF is malware-clean; this workflow does not perform malware scanning.

## Acceptance criteria
1. Uploading a semester PDF updates only that semester after successful validation.
2. Uploading several semester PDFs processes and publishes each independently.
3. A combined PDF detects and separates semester sections without mixing subjects.
4. An unclear semester or subject is held for correction; no guessed record is published.
5. A failed replacement leaves the previous published syllabus and its RAG citations intact.
6. A successful replacement archives the prior version and exposes the new current version.
7. Students can see structured syllabus and open the original PDF.
8. RAG citations resolve to the correct current PDF version and page.
9. English/Kannada/Hindi source text is preserved without automatic translation.\n10. Scanned image-only PDFs are not processed with OCR; they are marked NEEDS_CORRECTION.\n11. The extraction validator rejects missing readable pages, filters out-of-range page citations, and leaves missing values empty rather than inventing them.
10. Tests cover Admin-only writes, student course scoping, version rollback safety, duplicate uploads, extraction failure, and citation correctness.

## Delivery stages
1. Inspect and map current academic/document/storage/RAG architecture.
2. Implement persistence contracts and processing service with tests.
3. Implement Admin Syllabus Management UI and upload experience.
4. Implement student structured syllabus + original PDF display.
5. Integrate current published syllabus snapshots with RAG retrieval and page citations.
6. Run lint, build, security tests, and targeted syllabus tests.

## Important implementation guard
Do not merge this branch into master or deploy it without explicit user approval. Do not replace existing academic data until the new extracted version has passed validation and is ready to publish.
