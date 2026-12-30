import dns from 'dns';
import net from 'net';
import tls from 'tls';
import { z } from 'zod';
import {
  env,
  isProhibitedScannerIp,
  ValidatedClamAvEndpoint,
  validateMalwareScannerEndpoint,
} from '../config/env';
import { MalwareScannerAdapter, MalwareScanResult } from '../rag/contracts';

const CLAMD_CHUNK_BYTES = 64 * 1024;
const MAX_CLAMD_REPLY_BYTES = 4096;
const MAX_GATEWAY_BODY_BYTES = 16 * 1024;

const CLAMD_VERSION_REGEX = /^ClamAV\s+([^\r\n\0]{1,120})$/;
const CLAMD_CLEAN_REGEX = /^stream:\s+OK$/;
const CLAMD_INFECTED_REGEX = /^stream:\s+([A-Za-z0-9._:/+-]{1,120})\s+FOUND$/;

const gatewayResponseSchema = z
  .object({
    status: z.enum(['CLEAN', 'INFECTED', 'FAILED']),
    engine: z.literal('clamav'),
    signatureVersion: z.string().trim().min(1).max(160).nullable(),
    detection: z.string().trim().min(1).max(120).optional(),
    safeReason: z.string().trim().max(160).nullable().optional(),
  })
  .strict();

export interface ClamAvAdapterOptions {
  endpoint?: string;
  authToken?: string;
  timeoutMs?: number;
  isProduction?: boolean;
  /**
   * Test-only TLS options (e.g., pinning a self-signed cert in unit tests).
   * Production configurations always verify TLS certificates strictly.
   */
  tlsOptions?: Pick<tls.ConnectionOptions, 'ca' | 'rejectUnauthorized' | 'servername'>;
}

class ScannerTransportError extends Error {
  readonly safeReason: string;

  constructor(safeReason: string, message: string) {
    super(message);
    this.safeReason = safeReason;
  }
}

function sanitizeFileLabel(rawLabel?: string): string | undefined {
  if (!rawLabel) return undefined;
  const cleaned = rawLabel.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  return cleaned || undefined;
}

function failResult(
  safeReason: string,
  checkedAt = new Date().toISOString(),
  signatureVersion: string | null = null,
): MalwareScanResult {
  return {
    status: 'FAILED',
    engine: 'clamav',
    signatureVersion,
    checkedAt,
    safeReason,
  };
}

/**
 * Resolves host DNS before connecting and blocks prohibited link-local/unspecified IPs
 * to defend against DNS rebinding and metadata SSRF.
 */
async function verifyResolvedHostSafe(host: string): Promise<void> {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (isProhibitedScannerIp(normalized)) {
    throw new ScannerTransportError('SCANNER_ENDPOINT_BLOCKED', 'Scanner address is prohibited.');
  }
  if (net.isIP(normalized)) {
    return;
  }

  let records: dns.LookupAddress[];
  try {
    records = await dns.promises.lookup(normalized, { all: true });
  } catch {
    throw new ScannerTransportError('SCANNER_UNAVAILABLE', 'Scanner host resolution failed.');
  }

  if (records.length === 0) {
    throw new ScannerTransportError('SCANNER_UNAVAILABLE', 'Scanner host resolution returned no addresses.');
  }

  for (const rec of records) {
    if (isProhibitedScannerIp(rec.address)) {
      throw new ScannerTransportError(
        'SCANNER_ENDPOINT_BLOCKED',
        'Scanner host resolved to a prohibited address.',
      );
    }
  }
}

async function openScannerSocket(
  endpoint: ValidatedClamAvEndpoint,
  timeoutMs: number,
  tlsOptions?: ClamAvAdapterOptions['tlsOptions'],
): Promise<net.Socket> {
  return new Promise<net.Socket>((resolve, reject) => {
    let settled = false;
    const socket =
      endpoint.protocol === 'tls'
        ? tls.connect({
            host: endpoint.host,
            port: endpoint.port,
            rejectUnauthorized: tlsOptions?.rejectUnauthorized ?? true,
            ...(tlsOptions?.ca ? { ca: tlsOptions.ca } : {}),
            ...(tlsOptions?.servername ? { servername: tlsOptions.servername } : {}),
          })
        : net.connect({
            host: endpoint.host,
            port: endpoint.port,
          });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new ScannerTransportError('SCANNER_TIMEOUT', 'Scanner connection timed out.'));
    }, Math.max(100, timeoutMs));

    const connectEvent = endpoint.protocol === 'tls' ? 'secureConnect' : 'connect';

    socket.once(connectEvent, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(socket);
    });

    socket.once('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      reject(new ScannerTransportError('SCANNER_UNAVAILABLE', 'Scanner connection failed.'));
    });
  });
}

async function writeWithBackpressure(socket: net.Socket, chunk: Buffer): Promise<void> {
  if (socket.destroyed || !socket.writable) {
    throw new ScannerTransportError('SCANNER_UNAVAILABLE', 'Scanner socket closed while writing.');
  }
  const ok = socket.write(chunk);
  if (!ok) {
    await new Promise<void>((resolve, reject) => {
      const onDrain = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new ScannerTransportError('SCANNER_UNAVAILABLE', 'Scanner write failed.'));
      };
      const onClose = () => {
        cleanup();
        reject(new ScannerTransportError('SCANNER_UNAVAILABLE', 'Scanner socket closed during write.'));
      };
      const cleanup = () => {
        socket.off('drain', onDrain);
        socket.off('error', onErr);
        socket.off('close', onClose);
      };
      socket.once('drain', onDrain);
      socket.once('error', onErr);
      socket.once('close', onClose);
    });
  }
}

async function readClamdNullReply(socket: net.Socket, timeoutMs: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('end', onEnd);
      socket.off('close', onClose);
      socket.off('error', onErr);
    };

    const finish = (err: ScannerTransportError | null, result?: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      if (err) reject(err);
      else resolve(result ?? '');
    };

    const timer = setTimeout(() => {
      finish(new ScannerTransportError('SCANNER_TIMEOUT', 'Scanner response timed out.'));
    }, Math.max(100, timeoutMs));

    const onData = (data: Buffer) => {
      totalBytes += data.length;
      if (totalBytes > MAX_CLAMD_REPLY_BYTES) {
        finish(
          new ScannerTransportError('SCANNER_PROTOCOL_ERROR', 'Scanner response exceeded size bound.'),
        );
        return;
      }
      const nullIdx = data.indexOf(0);
      if (nullIdx !== -1) {
        chunks.push(data.subarray(0, nullIdx));
        finish(null, Buffer.concat(chunks).toString('utf8').trim());
        return;
      }
      chunks.push(data);
    };

    const onEnd = () => {
      // Require null terminator or clean full reply; if nothing received, fail closed.
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        finish(new ScannerTransportError('SCANNER_PROTOCOL_ERROR', 'Empty scanner reply.'));
        return;
      }
      finish(null, text);
    };

    const onClose = (hadError: boolean) => {
      if (!settled) {
        finish(
          new ScannerTransportError(
            hadError ? 'SCANNER_UNAVAILABLE' : 'SCANNER_PROTOCOL_ERROR',
            'Scanner closed connection unexpectedly.',
          ),
        );
      }
    };

    const onErr = () => {
      finish(new ScannerTransportError('SCANNER_UNAVAILABLE', 'Scanner socket error.'));
    };

    socket.on('data', onData);
    socket.once('end', onEnd);
    socket.once('close', onClose);
    socket.once('error', onErr);
  });
}

/**
 * Production-grade fail-closed ClamAV malware scanner adapter.
 *
 * Supports:
 * - Native clamd TLS/TCP (`tls://host:3310`, `tcp://host:3310`) via `zVERSION` + `zINSTREAM`
 * - Authenticated HTTPS scanner gateway (`https://...`, plus loopback `http://` in non-production only)
 *
 * Fail-closed guarantees:
 * - Never returns `CLEAN` unless ClamAV explicitly returns a verified clean response
 *   with a valid signature/engine version.
 * - Unconfigured endpoints, prohibited addresses, malformed replies, connection drops,
 *   protocol mismatches, and timeouts ALL return `status: 'FAILED'`.
 */
export class ClamAvScannerAdapter implements MalwareScannerAdapter {
  readonly provider = 'clamav' as const;
  private readonly endpoint: ValidatedClamAvEndpoint | null;
  private readonly authToken: string;
  private readonly timeoutMs: number;
  private readonly isProduction: boolean;
  private readonly tlsOptions?: ClamAvAdapterOptions['tlsOptions'];

  constructor(options?: ClamAvAdapterOptions) {
    this.isProduction = options?.isProduction ?? env.isProduction;

    if (options?.endpoint !== undefined) {
      this.endpoint = validateMalwareScannerEndpoint(options.endpoint, {
        isProduction: this.isProduction,
      });
    } else {
      this.endpoint = env.clamav.parsedEndpoint;
    }

    this.authToken = (options?.authToken ?? env.clamav.authToken).trim();

    const rawTimeout = options?.timeoutMs ?? env.clamav.timeoutMs;
    this.timeoutMs =
      Number.isFinite(rawTimeout) && rawTimeout >= 500 && rawTimeout <= 60_000
        ? Math.trunc(rawTimeout)
        : env.clamav.timeoutMs;

    this.tlsOptions = this.isProduction ? undefined : options?.tlsOptions;
  }

  isConfigured(): boolean {
    if (!this.endpoint) return false;
    if (this.isProduction && this.endpoint.protocol === 'http') return false;
    return true;
  }

  private async queryClamdVersion(
    endpoint: ValidatedClamAvEndpoint,
    deadlineMs: number,
  ): Promise<string> {
    const remaining = deadlineMs - Date.now();
    if (remaining <= 50) {
      throw new ScannerTransportError('SCANNER_TIMEOUT', 'Scanner timeout budget exhausted.');
    }

    const socket = await openScannerSocket(endpoint, remaining, this.tlsOptions);
    try {
      await writeWithBackpressure(socket, Buffer.from('zVERSION\0', 'ascii'));
      const reply = await readClamdNullReply(socket, deadlineMs - Date.now());
      const match = CLAMD_VERSION_REGEX.exec(reply);
      if (!match) {
        throw new ScannerTransportError(
          'SCANNER_PROTOCOL_ERROR',
          'Unexpected ClamAV VERSION response.',
        );
      }
      return match[1].trim();
    } finally {
      if (!socket.destroyed) socket.destroy();
    }
  }

  private async scanViaClamd(
    endpoint: ValidatedClamAvEndpoint,
    buffer: Buffer,
    checkedAt: string,
  ): Promise<MalwareScanResult> {
    const deadlineMs = Date.now() + this.timeoutMs;
    const signatureVersion = await this.queryClamdVersion(endpoint, deadlineMs);

    const remaining = deadlineMs - Date.now();
    if (remaining <= 50) {
      return failResult('SCANNER_TIMEOUT', checkedAt, signatureVersion);
    }

    const socket = await openScannerSocket(endpoint, remaining, this.tlsOptions);
    try {
      await writeWithBackpressure(socket, Buffer.from('zINSTREAM\0', 'ascii'));

      for (let offset = 0; offset < buffer.length; offset += CLAMD_CHUNK_BYTES) {
        if (Date.now() >= deadlineMs) {
          throw new ScannerTransportError('SCANNER_TIMEOUT', 'Scanner timeout during upload.');
        }
        const slice = buffer.subarray(offset, Math.min(offset + CLAMD_CHUNK_BYTES, buffer.length));
        const lenBuf = Buffer.allocUnsafe(4);
        lenBuf.writeUInt32BE(slice.length, 0);
        await writeWithBackpressure(socket, lenBuf);
        await writeWithBackpressure(socket, slice);
      }

      // 4-byte zero-length chunk signals end of zINSTREAM payload.
      await writeWithBackpressure(socket, Buffer.alloc(4));

      const reply = await readClamdNullReply(socket, deadlineMs - Date.now());

      if (CLAMD_CLEAN_REGEX.test(reply)) {
        return {
          status: 'CLEAN',
          engine: 'clamav',
          signatureVersion,
          checkedAt,
          safeReason: null,
        };
      }

      const infectedMatch = CLAMD_INFECTED_REGEX.exec(reply);
      if (infectedMatch) {
        return {
          status: 'INFECTED',
          engine: 'clamav',
          signatureVersion,
          checkedAt,
          safeReason: `MALWARE_DETECTED:${infectedMatch[1]}`,
        };
      }

      return failResult('SCANNER_PROTOCOL_ERROR', checkedAt, signatureVersion);
    } finally {
      if (!socket.destroyed) socket.destroy();
    }
  }

  private async scanViaGateway(
    endpoint: ValidatedClamAvEndpoint,
    buffer: Buffer,
    checkedAt: string,
    fileLabel?: string,
  ): Promise<MalwareScanResult> {
    const safeLabel = sanitizeFileLabel(fileLabel);
    const headers: Record<string, string> = {
      'Content-Type': 'application/pdf',
      'X-Scan-Mode': 'clamav',
      ...(safeLabel ? { 'X-File-Label': safeLabel } : {}),
      ...(this.authToken ? { Authorization: `Bearer ${this.authToken}` } : {}),
    };

    const payloadBuffer = new ArrayBuffer(buffer.byteLength);
    new Uint8Array(payloadBuffer).set(buffer);

    let response: Response;
    try {
      response = await fetch(endpoint.url, {
        method: 'POST',
        headers,
        body: payloadBuffer,
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        return failResult('SCANNER_TIMEOUT', checkedAt);
      }
      return failResult('SCANNER_UNAVAILABLE', checkedAt);
    }

    if (!response.ok) {
      return failResult(
        response.status === 401 || response.status === 403
          ? 'SCANNER_AUTH_FAILED'
          : 'SCANNER_HTTP_ERROR',
        checkedAt,
      );
    }

    let rawText: string;
    try {
      rawText = await response.text();
    } catch {
      return failResult('SCANNER_PROTOCOL_ERROR', checkedAt);
    }

    if (!rawText || rawText.length > MAX_GATEWAY_BODY_BYTES) {
      return failResult('SCANNER_PROTOCOL_ERROR', checkedAt);
    }

    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(rawText);
    } catch {
      return failResult('SCANNER_PROTOCOL_ERROR', checkedAt);
    }

    const parsed = gatewayResponseSchema.safeParse(jsonBody);
    if (!parsed.success) {
      return failResult('SCANNER_PROTOCOL_ERROR', checkedAt);
    }

    const data = parsed.data;
    if (data.status === 'CLEAN') {
      if (!data.signatureVersion) {
        return failResult('SCANNER_PROTOCOL_ERROR', checkedAt);
      }
      return {
        status: 'CLEAN',
        engine: 'clamav',
        signatureVersion: data.signatureVersion,
        checkedAt,
        safeReason: null,
      };
    }

    if (data.status === 'INFECTED') {
      const detection = data.detection
        ? data.detection.replace(/[^a-zA-Z0-9._:/+-]/g, '_')
        : 'UNKNOWN';
      return {
        status: 'INFECTED',
        engine: 'clamav',
        signatureVersion: data.signatureVersion,
        checkedAt,
        safeReason: `MALWARE_DETECTED:${detection}`,
      };
    }

    return failResult(data.safeReason || 'SCANNER_REPORTED_FAILURE', checkedAt, data.signatureVersion);
  }

  async scanBuffer(buffer: Buffer, options?: { fileLabel?: string }): Promise<MalwareScanResult> {
    const checkedAt = new Date().toISOString();

    if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > env.maxPdfBytes) {
      return failResult('INVALID_SCAN_PAYLOAD', checkedAt);
    }

    if (!this.isConfigured() || !this.endpoint) {
      return failResult('SCANNER_NOT_CONFIGURED', checkedAt);
    }

    try {
      await verifyResolvedHostSafe(this.endpoint.host);

      if (this.endpoint.protocol === 'tls' || this.endpoint.protocol === 'tcp') {
        return await this.scanViaClamd(this.endpoint, buffer, checkedAt);
      }

      return await this.scanViaGateway(this.endpoint, buffer, checkedAt, options?.fileLabel);
    } catch (err) {
      if (err instanceof ScannerTransportError) {
        return failResult(err.safeReason, checkedAt);
      }
      return failResult('SCANNER_UNAVAILABLE', checkedAt);
    }
  }
}

let activeMalwareScanner: MalwareScannerAdapter = new ClamAvScannerAdapter();

export const malwareScanner: MalwareScannerAdapter = {
  provider: 'clamav',
  isConfigured: () => activeMalwareScanner.isConfigured(),
  scanBuffer: (buffer, options) => activeMalwareScanner.scanBuffer(buffer, options),
};

/** Test-only scanner injection. Production code always uses the real ClamAV adapter. */
export function configureMalwareScannerForTest(adapter: MalwareScannerAdapter | null): void {
  activeMalwareScanner = adapter ?? new ClamAvScannerAdapter();
}
