import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Readable } from 'stream';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  assertValidStorageKey,
  buildStorageKey,
  SupabaseObjectStorageAdapter,
} from '../storage/supabaseObjectStorage';
import { COLLEGE_ID } from '../types/domain';

function createValidPdfBuffer(uniqueContent = 'Test Document'): Buffer {
  const body = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>
endobj
4 0 obj
<< /Length ${uniqueContent.length + 20} >>
stream
BT
/F1 12 Tf
100 700 Td
(${uniqueContent}) Tj
ET
endstream
endobj
xref
0 5
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000206 00000 n 
trailer
<< /Size 5 /Root 1 0 R >>
startxref
300
%%EOF`;
  return Buffer.from(body, 'utf8');
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Creates an in-memory mock Supabase storage client for hermetic, non-destructive unit tests.
 */
function createMockSupabaseClient(options?: {
  failUpload?: boolean;
  failCopy?: boolean;
  failDownload?: boolean;
}) {
  const storageMap = new Map<string, Buffer>();

  const storageFrom = (_bucket: string) => ({
    upload: async (path: string, body: Buffer | ArrayBuffer | Uint8Array, _opts?: unknown) => {
      if (options?.failUpload) {
        return { data: null, error: new Error('Simulated Supabase storage upload failure') };
      }
      const buf = Buffer.isBuffer(body)
        ? body
        : body instanceof ArrayBuffer
          ? Buffer.from(body)
          : Buffer.from(body);
      storageMap.set(path, buf);
      return { data: { path }, error: null };
    },

    download: async (path: string) => {
      if (options?.failDownload) {
        return { data: null, error: new Error('Simulated Supabase storage download failure') };
      }
      const item = storageMap.get(path);
      if (!item) {
        return { data: null, error: new Error('Object not found') };
      }
      const arrayBuf = item.buffer.slice(item.byteOffset, item.byteOffset + item.byteLength);
      const mockBlob = {
        arrayBuffer: async () => arrayBuf,
        size: item.length,
        type: 'application/pdf',
      };
      return { data: mockBlob as unknown as Blob, error: null };
    },

    copy: async (fromPath: string, toPath: string) => {
      if (options?.failCopy) {
        return { data: null, error: new Error('Simulated Supabase copy failure') };
      }
      const item = storageMap.get(fromPath);
      if (!item) {
        return { data: null, error: new Error('Source object not found') };
      }
      storageMap.set(toPath, Buffer.from(item));
      return { data: { path: toPath }, error: null };
    },

    remove: async (paths: string[]) => {
      for (const p of paths) {
        storageMap.delete(p);
      }
      return { data: paths.map((p) => ({ name: p })), error: null };
    },
  });

  const client = {
    storage: {
      from: storageFrom,
    },
  } as unknown as SupabaseClient;

  return { client, storageMap };
}

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`  PASS: ${name}`);
  };

  try {
    const validPdf = createValidPdfBuffer('CampusGenie Syllabus BCA-101');
    const checksum = crypto.createHash('sha256').update(validPdf).digest('hex');

    await test('1. Storage key validation and path traversal prevention', () => {
      const validKey = buildStorageKey('quarantine', 'kle-bca-gokak', 'doc-123', 'ver-456');
      assert.equal(validKey, 'quarantine/kle-bca-gokak/doc-123/ver-456.pdf');
      assertValidStorageKey(validKey);

      const invalidKeys = [
        '../quarantine/kle-bca-gokak/doc-123/ver-456.pdf',
        'quarantine/kle-bca-gokak/../../secret.txt',
        'quarantine/kle-bca-gokak/doc-123/ver-456.exe',
        'random/folder/doc.pdf',
        '',
        '/quarantine/kle-bca-gokak/doc-123/ver-456.pdf',
        'quarantine/kle-bca-gokak/\0bad/ver-456.pdf',
      ];

      for (const bad of invalidKeys) {
        assert.throws(() => assertValidStorageKey(bad), /Invalid storage object key/i);
      }
    });

    await test('2. Unconfigured adapter safely fails closed with HTTP 503', async () => {
      const unconfigured = new SupabaseObjectStorageAdapter({
        url: '',
        secretKey: '',
      });
      assert.equal(unconfigured.isConfigured(), false);
      assert.equal(unconfigured.provider, 'supabase');

      await assert.rejects(
        () =>
          unconfigured.putQuarantine({
            collegeId: COLLEGE_ID,
            documentId: 'doc-u1',
            versionId: 'ver-u1',
            body: validPdf,
            checksumSha256: checksum,
            contentType: 'application/pdf',
          }),
        (err: any) => err.statusCode === 503 && /not configured/i.test(err.message),
      );

      await assert.rejects(
        () =>
          unconfigured.getObjectStream('quarantine/kle-bca-gokak/doc-u1/ver-u1.pdf'),
        (err: any) => err.statusCode === 503,
      );

      await assert.rejects(
        () =>
          unconfigured.deleteObject('quarantine/kle-bca-gokak/doc-u1/ver-u1.pdf'),
        (err: any) => err.statusCode === 503,
      );

      await assert.rejects(
        () =>
          unconfigured.promoteToApproved({
            quarantineKey: 'quarantine/kle-bca-gokak/doc-u1/ver-u1.pdf',
            collegeId: COLLEGE_ID,
            documentId: 'doc-u1',
            versionId: 'ver-u1',
          }),
        (err: any) => err.statusCode === 503,
      );
    });

    await test('3. Upload PDF into private quarantine storage', async () => {
      const { client, storageMap } = createMockSupabaseClient();
      const adapter = new SupabaseObjectStorageAdapter({
        supabaseClient: client,
        bucket: 'campusgenie-documents',
      });
      assert.equal(adapter.isConfigured(), true);
      assert.equal(adapter.bucket, 'campusgenie-documents');

      const ref = await adapter.putQuarantine({
        collegeId: COLLEGE_ID,
        documentId: 'doc-100',
        versionId: 'ver-100',
        body: validPdf,
        checksumSha256: checksum,
        contentType: 'application/pdf',
      });

      assert.equal(ref.storageKey, `quarantine/${COLLEGE_ID}/doc-100/ver-100.pdf`);
      assert.equal(ref.bucket, 'campusgenie-documents');
      assert.equal(ref.sizeBytes, validPdf.length);
      assert.equal(ref.checksumSha256, checksum);
      assert.equal(ref.contentType, 'application/pdf');

      // Verify stored in internal map
      assert.equal(storageMap.has(ref.storageKey), true);
      assert.equal(storageMap.get(ref.storageKey)?.length, validPdf.length);
    });

    await test('4. Retrieve uploaded PDF stream matching binary bytes exactly', async () => {
      const { client } = createMockSupabaseClient();
      const adapter = new SupabaseObjectStorageAdapter({
        supabaseClient: client,
        bucket: 'campusgenie-documents',
      });

      const ref = await adapter.putQuarantine({
        collegeId: COLLEGE_ID,
        documentId: 'doc-101',
        versionId: 'ver-101',
        body: validPdf,
        checksumSha256: checksum,
        contentType: 'application/pdf',
      });

      const stream = await adapter.getObjectStream(ref.storageKey);
      assert(stream);
      const retrievedBuffer = await streamToBuffer(stream);
      assert.equal(retrievedBuffer.length, validPdf.length);
      assert.equal(
        crypto.createHash('sha256').update(retrievedBuffer).digest('hex'),
        checksum,
      );
    });

    await test('5. Promote quarantine document to approved storage (copy-and-delete)', async () => {
      const { client, storageMap } = createMockSupabaseClient();
      const adapter = new SupabaseObjectStorageAdapter({
        supabaseClient: client,
        bucket: 'campusgenie-documents',
      });

      const qRef = await adapter.putQuarantine({
        collegeId: COLLEGE_ID,
        documentId: 'doc-102',
        versionId: 'ver-102',
        body: validPdf,
        checksumSha256: checksum,
        contentType: 'application/pdf',
      });

      assert.equal(storageMap.has(qRef.storageKey), true);

      const approvedRef = await adapter.promoteToApproved({
        quarantineKey: qRef.storageKey,
        collegeId: COLLEGE_ID,
        documentId: 'doc-102',
        versionId: 'ver-102',
      });

      assert.equal(approvedRef.storageKey, `official/${COLLEGE_ID}/doc-102/ver-102.pdf`);
      assert.equal(approvedRef.bucket, 'campusgenie-documents');
      assert.equal(approvedRef.checksumSha256, checksum);
      assert.equal(approvedRef.sizeBytes, validPdf.length);

      // Verify official key is in storage, and quarantine key was cleaned up
      assert.equal(storageMap.has(approvedRef.storageKey), true);
      assert.equal(storageMap.has(qRef.storageKey), false);

      // Verify stream retrieval on official key
      const officialStream = await adapter.getObjectStream(approvedRef.storageKey);
      const officialBuffer = await streamToBuffer(officialStream);
      assert.equal(officialBuffer.length, validPdf.length);
    });

    await test('6. Failed promotion does NOT lose the quarantine original', async () => {
      const { client, storageMap } = createMockSupabaseClient({ failCopy: true, failUpload: true });
      const adapter = new SupabaseObjectStorageAdapter({
        supabaseClient: client,
        bucket: 'campusgenie-documents',
      });

      // Manually seed the quarantine file in the map
      const quarantineKey = `quarantine/${COLLEGE_ID}/doc-103/ver-103.pdf`;
      storageMap.set(quarantineKey, validPdf);

      await assert.rejects(
        () =>
          adapter.promoteToApproved({
            quarantineKey,
            collegeId: COLLEGE_ID,
            documentId: 'doc-103',
            versionId: 'ver-103',
          }),
        (err: any) => err.statusCode === 503,
      );

      // Quarantine original MUST still exist in storage!
      assert.equal(storageMap.has(quarantineKey), true);
      assert.equal(storageMap.get(quarantineKey)?.length, validPdf.length);
    });

    await test('7. Delete object from Supabase storage', async () => {
      const { client, storageMap } = createMockSupabaseClient();
      const adapter = new SupabaseObjectStorageAdapter({
        supabaseClient: client,
        bucket: 'campusgenie-documents',
      });

      const ref = await adapter.putQuarantine({
        collegeId: COLLEGE_ID,
        documentId: 'doc-104',
        versionId: 'ver-104',
        body: validPdf,
        checksumSha256: checksum,
        contentType: 'application/pdf',
      });

      assert.equal(storageMap.has(ref.storageKey), true);
      await adapter.deleteObject(ref.storageKey);
      assert.equal(storageMap.has(ref.storageKey), false);

      await assert.rejects(
        () => adapter.getObjectStream(ref.storageKey),
        (err: any) => err.statusCode === 404,
      );
    });

    await test('8. Simulated network/connection failure throws clean HTTP 503', async () => {
      const { client } = createMockSupabaseClient({ failUpload: true });
      const adapter = new SupabaseObjectStorageAdapter({
        supabaseClient: client,
        bucket: 'campusgenie-documents',
      });

      await assert.rejects(
        () =>
          adapter.putQuarantine({
            collegeId: COLLEGE_ID,
            documentId: 'doc-105',
            versionId: 'ver-105',
            body: validPdf,
            checksumSha256: checksum,
            contentType: 'application/pdf',
          }),
        (err: any) => err.statusCode === 503 && /Failed to store PDF/i.test(err.message),
      );
    });

    await test('9. Reject corrupted or non-matching checksum payload', async () => {
      const { client } = createMockSupabaseClient();
      const adapter = new SupabaseObjectStorageAdapter({
        supabaseClient: client,
        bucket: 'campusgenie-documents',
      });

      await assert.rejects(
        () =>
          adapter.putQuarantine({
            collegeId: COLLEGE_ID,
            documentId: 'doc-106',
            versionId: 'ver-106',
            body: validPdf,
            checksumSha256: '0000000000000000000000000000000000000000000000000000000000000000',
            contentType: 'application/pdf',
          }),
        (err: any) => err.statusCode === 400 && /checksum mismatch/i.test(err.message),
      );
    });

    await test('10. Private access guarantees: No public URLs emitted', () => {
      const adapter = new SupabaseObjectStorageAdapter({
        url: 'https://test-project.supabase.co',
        secretKey: 'mock-secret-key-32-chars-long-here',
        bucket: 'campusgenie-documents',
      });

      // Confirm adapter interface has no public URL generation method
      assert.equal(typeof (adapter as any).getPublicUrl, 'undefined');
      assert.equal(typeof (adapter as any).getPublicDownloadUrl, 'undefined');
      assert.equal(adapter.provider, 'supabase');
    });

    await test('11. Existing document approval and RAG workflow compatibility', async () => {
      const { client, storageMap } = createMockSupabaseClient();
      const adapter = new SupabaseObjectStorageAdapter({
        supabaseClient: client,
        bucket: 'campusgenie-documents',
      });

      // Step A: Upload document to quarantine via Supabase storage
      const qRef = await adapter.putQuarantine({
        collegeId: COLLEGE_ID,
        documentId: 'doc-rag-01',
        versionId: 'ver-rag-01',
        body: validPdf,
        checksumSha256: checksum,
        contentType: 'application/pdf',
      });
      assert(storageMap.has(qRef.storageKey));

      // Step B: Promotion to approved upon Admin review
      const appRef = await adapter.promoteToApproved({
        quarantineKey: qRef.storageKey,
        collegeId: COLLEGE_ID,
        documentId: 'doc-rag-01',
        versionId: 'ver-rag-01',
      });
      assert(storageMap.has(appRef.storageKey));
      assert(!storageMap.has(qRef.storageKey));

      // Step C: RAG text extractor stream retrieval from official storage
      const stream = await adapter.getObjectStream(appRef.storageKey);
      const textBuffer = await streamToBuffer(stream);
      assert.equal(textBuffer.includes(Buffer.from('CampusGenie Syllabus BCA-101')), true);
    });

    console.log(`ALL ${passed}/${passed} SUPABASE STORAGE TESTS PASSED.`);
  } catch (err) {
    console.error('Test suite failed:', err);
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
