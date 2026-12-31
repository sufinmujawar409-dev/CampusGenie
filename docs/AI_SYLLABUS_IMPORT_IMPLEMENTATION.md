# CampusGenie AI Syllabus Import — Implementation Specification

## Scope
Build an Admin-managed syllabus import workflow for CampusGenie, limited to KLE Society's College of BCA, Gokak (`collegeId=kle-bca-gokak`). Initial course selectors use existing Academic Hub course records. Course availability and syllabus facts remain unverified until supported by official college/university documents. Never seed invented subjects, codes, credits, schemes, or semester details.

## Confirmed product decisions
- Admin can upload one PDF for one semester, multiple semester PDFs together, or one combined PDF containing multiple semesters.
- Admin chooses the course before upload.
- No OCR. Only text-based PDFs with selectable text are supported. Image-only scanned PDFs must be rejected/held with a clear unsupported-file explanation.
- Extract only fields actually present: course, semester, academic year, syllabus scheme, subject name/code/type, credits, lecture/practical/tutorial hours, objectives/outcomes, units/chapters/descriptions, practicals/labs, assignments, assessment/marks, textbooks/authors/references.
- Preserve source language (English, Kannada, or Hindi). Do not translate or rewrite official names.
- Publish only after extraction and validation are reliable and an Admin explicitly confirms publication. Hold incomplete/ambiguous records for correction; do not invent missing data.
- A new semester version must not replace the current published version until the new version is fully validated and explicitly published.
- Update only semester(s) identified in the new upload. Unmentioned semesters remain unchanged. Each semester has independent version history.
- Students see both structured syllabus content and the original official PDF.
- Preserve page-level source references for student citations and RAG.
- Admin gets a dedicated Syllabus Management page with upload history, extraction state, pending review versions, published semesters, and version history.
- Admin can attach multiple separate PDF learning resources to an existing subject: Notes, Practical Manual, Question Bank, Assignment, Textbook / Reference, Subject Syllabus, or Other. Each file is a separate document record with its own approval/indexing/version lifecycle.

## Admin workflow
1. Open Admin → Syllabus Management.
2. Select a course from the existing Academic Hub records.
3. Upload one or more PDFs; each file may contain one semester or multiple semesters.
4. Validate file type, size, and PDF structure; use the existing checksum/integrity validation.
5. Extract selectable text page-by-page. If no readable text exists, stop and explain that scanned/image-only PDFs are unsupported because OCR is disabled.
6. Ask the AI to return schema-validated structured JSON. Preserve original language and page numbers. Unknown values remain null/empty; never guess.
7. Validate semester boundaries, duplicate subjects, page references, and extraction completeness. Display warnings and hold ambiguous items for correction.
8. Save validated extraction as a separate pending semester-version record. Do not modify current Academic Hub semesters/subjects or RAG content at this stage.
9. Admin reviews the pending semester version before a future explicit publish action.
10. On successful publication, only included semesters are replaced; previous versions are archived. Failed or rejected drafts leave current published records unchanged.
11. Write audit events for upload, extraction, draft save, publication, replacement, and failure.

## Student workflow
- Academic Hub → registered course → semester.
- Show structured subject details (units, outcomes, credits, hours, practicals, assessment, references when present).
- Provide an Open/Download Original PDF action.
- Show approved subject-linked learning PDFs (grouped by document type) inside the matching subject. Students must not see pending or rejected resources; each visible resource should open/download through authenticated document access.
- RAG may use only approved/indexed subject resources and must cite the actual source PDF page.
- RAG answers use only current published syllabus data and approved source documents. Cite the syllabus title/version and page number. Never fabricate page references.

## Subject learning material data model
Each subject resource is a separate `DocumentEntity` with `documentType: 'Subject Material'`, `courseId`, `semesterId`, `subjectId`, and a typed `materialType`. The upload API verifies that the selected subject belongs to the selected semester and course. Multiple PDFs can be attached to the same subject; no resource overwrites another. Existing private storage, checksum protection, approval lifecycle, and RAG indexing are reused.

## Version data model
A separate semester-version record stores:
- College, course, semester number, and independent version number.
- Original document ID and document-version ID.
- Status: `PENDING_REVIEW`, `PUBLISHED`, `ARCHIVED`, or `NEEDS_CORRECTION`.
- Source language and the complete structured semester extraction, including subjects and page references.
- Creator/time and publication/archive actor/time.

The original PDF remains in the existing private document storage. The version record is separate from canonical Academic Hub semester/subject rows so extraction failure cannot damage current published content.

## Processing states
`UPLOADED → TEXT_EXTRACTION → AI_VALIDATION → PENDING_REVIEW → PUBLISHED`

Alternative states: `NEEDS_CORRECTION`, `FAILED`, `ARCHIVED`. The current published version remains active until an explicit successful replacement.

## Security and governance
- Upload, extraction management, review, publication, and version restoration endpoints are ADMIN-only.
- Students can read only published/current syllabus versions for their registered course and semesters.
- Teachers receive no syllabus management access unless a later product decision grants it.
- Enforce `collegeId` on every record and query.
- Keep private student conversations and personal notes inaccessible to Admin syllabus workflows.
- Apply upload size limits, strict PDF validation, checksum/integrity checks, request rate limits, and audit logging.
- Do not claim a PDF is malware-clean; this workflow does not perform malware scanning.
- Generic document approval and generic RAG indexing must not publish a Syllabus document outside the syllabus workflow.

## Current implementation status
- Structured AI extraction schema and text-only Gemini extraction engine are implemented.
- Admin-only upload, extraction preview, and pending-draft persistence are implemented.
- MongoDB and in-memory repositories support independent semester version history.
- Admin can open a draft review panel, inspect extracted fields and source pages, edit semester academic year/scheme and subject name/code/credits, and save corrections.
- Admin can mark a draft as `NEEDS_CORRECTION` with a reason.
- Admin can explicitly publish one semester at a time.
- Admin Syllabus Management includes a Subject Learning Materials uploader with course/semester/subject selectors, multi-file PDF upload, and document-type selection. Uploads are linked to the exact Academic Hub subject.
- Subject resource upload metadata is validated server-side, including course/semester/subject relationship checks; Admin-uploaded resources use the existing Admin approval/indexing path.
- An access-controlled API returns only approved subject resources to students and enforces the registered/assigned course plus current approved semester/subject version. The publication route stages new canonical rows as PENDING, archives replaced subject rows, approves the source PDF through the existing document approval path, then activates the new semester and subjects.
- Replacement subjects are stored with their own syllabus-version ID. The semester's `currentSyllabusVersionId` pointer switches only after the replacement records and source PDF are ready, so students continue seeing the previous published syllabus while the replacement is staged. Failed publication attempts roll back the pointer/version state and keep the previous version active.
- The original PDF is approved and sent through the existing RAG indexing pipeline after the structured semester is published. If indexing fails, the semester remains published and Admin can retry indexing from version history.
- RAG retrieval now filters Syllabus PDF passages to page numbers referenced by currently `PUBLISHED` semester snapshots for that exact document version. Archived/replaced semester pages are excluded; missing page metadata fails closed. A combined PDF can therefore continue serving still-published semesters while hiding pages belonging only to replaced semesters.
- Archived subject rows remain available as history. Subject uniqueness is scoped to a syllabus version, allowing old and replacement records to coexist while the current-version pointer controls student visibility. The legacy MongoDB unique index is replaced with a partial unique index.
- Generic document approval and generic RAG re-indexing remain blocked for Syllabus PDFs to prevent bypassing the dedicated workflow.
- Student Academic Hub displays published syllabus objectives, outcomes, hours, unit descriptions/chapters, practicals, assignments, assessment, textbooks, references, and source page numbers when present. It also provides an authenticated download of the original approved PDF. RAG continues to index the original approved PDF/page chunks; the retrieval layer now applies published-semester page visibility filtering. Structured semester snapshots are not separately embedded.
- GitHub Actions validation passed on commit `9fc224243373c80a3fba8c99faf16abf474d9b58`: TypeScript check, security/authentication tests, syllabus extraction schema tests, syllabus version repository tests, syllabus subject version-isolation tests, syllabus RAG page-visibility tests, and production build. These checks ran in GitHub's Node.js 22 environment; no local Windows build was run in this session.

## Acceptance criteria
12. Admin can upload multiple independent PDFs to one existing subject and select a document type for each batch.
13. Subject resource metadata cannot link a subject to a different course or semester.
14. Students can retrieve only approved resources for their own current published subject; other courses and pending/rejected files remain hidden.
1. Uploading a semester PDF creates a pending version for that semester only.
2. Uploading several semester PDFs creates independent semester versions.
3. A combined PDF can detect and separate semester sections without mixing subjects.
4. Unclear semester or subject data is held for correction; no guessed record is published.
5. A failed replacement leaves the previous published syllabus and its RAG citations intact.
6. A successful replacement archives the prior version and exposes the new current version.
7. Students can see structured syllabus and open the original PDF after publication.
8. RAG citations resolve to the correct current PDF version and page.
9. English/Kannada/Hindi source text is preserved without automatic translation.
10. Scanned image-only PDFs are not processed with OCR; they are marked unsupported/needs correction.
11. Tests cover Admin-only writes, student course scoping, version rollback safety, duplicate uploads, extraction failure, and citation correctness.

## Delivery stages
1. Inspect and map current academic/document/storage/RAG architecture. (Completed)
2. Implement persistence contracts and processing service with tests. (Implemented; targeted tests passed in GitHub Actions)
3. Implement Admin Syllabus Management upload and version-history UI. (Implemented)
4. Implement explicit Admin review, correction, and semester publish workflow. (Implemented; TypeScript, security, and syllabus tests passed)
5. Implement Student structured syllabus + original PDF display. (Implemented; TypeScript, security, and syllabus tests passed)
6. Integrate current published syllabus snapshots with RAG retrieval and page citations. (Published-page visibility filter implemented; structured snapshot embedding remains future work)
7. Run lint, build, security tests, and targeted syllabus tests. (Passed in GitHub Actions on commit `9fc224243373c80a3fba8c99faf16abf474d9b58`)

## Important implementation guard
Do not merge this branch into master or deploy it without explicit user approval. Do not replace existing academic data until the new extracted version has passed validation and is ready to publish.
