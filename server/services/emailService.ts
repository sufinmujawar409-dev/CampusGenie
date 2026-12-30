import crypto from 'crypto';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { env } from '../config/env';
import { getRepository } from '../repositories';
import {
  getValidGmailAccessToken,
  hasActiveGmailOAuthConnection,
} from './googleOAuthService';

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  appPassword: string;
  from: string;
}

export interface EmailSendResult {
  messageId: string | null;
  provider?: 'gmail-oauth' | 'smtp';
}

export type ActiveEmailProvider = 'gmail-oauth' | 'smtp' | 'none';

export type EmailDeliveryErrorCode =
  | 'SMTP_NOT_CONFIGURED'
  | 'SMTP_DELIVERY_FAILED'
  | 'GMAIL_NOT_CONFIGURED'
  | 'GMAIL_DELIVERY_FAILED'
  | 'INVALID_EMAIL_INPUT';

export class EmailDeliveryError extends Error {
  public readonly code: EmailDeliveryErrorCode;
  public readonly statusCode: number;

  constructor(code: EmailDeliveryErrorCode, message: string, statusCode = 503) {
    super(message);
    this.name = 'EmailDeliveryError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const GMAIL_API_SEND_ENDPOINT =
  'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

const hasHeaderInjection = (val: string): boolean => /[\r\n\0]/.test(val);

function extractValidEmail(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || hasHeaderInjection(trimmed)) return null;
  const angleMatch = trimmed.match(/<([^<>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : trimmed).trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate) ? candidate : null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function validateSmtpConfig(config: Partial<SmtpConfig>): config is SmtpConfig {
  if (!config) return false;
  if (
    typeof config.host !== 'string' ||
    !config.host.trim() ||
    hasHeaderInjection(config.host) ||
    /\s/.test(config.host.trim())
  ) {
    return false;
  }
  if (
    typeof config.port !== 'number' ||
    !Number.isInteger(config.port) ||
    config.port < 1 ||
    config.port > 65535
  ) {
    return false;
  }
  if (typeof config.user !== 'string' || !extractValidEmail(config.user)) {
    return false;
  }
  if (
    typeof config.appPassword !== 'string' ||
    !config.appPassword.trim() ||
    hasHeaderInjection(config.appPassword)
  ) {
    return false;
  }
  if (typeof config.from !== 'string' || !extractValidEmail(config.from)) {
    return false;
  }
  return true;
}

/**
 * Builds Nodemailer transport options enforcing STARTTLS (TLS 1.2+) on port 587
 * for Gmail SMTP (`smtp.gmail.com`). Never disables certificate verification.
 */
export function buildSmtpTransportOptions(config: SmtpConfig) {
  const useImplicitTls = config.port === 465;
  return {
    host: config.host.trim(),
    port: config.port,
    secure: useImplicitTls,
    requireTLS: !useImplicitTls,
    auth: {
      user: config.user.trim(),
      pass: config.appPassword,
    },
    tls: {
      minVersion: 'TLSv1.2' as const,
      rejectUnauthorized: true,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  };
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getActiveSmtpConfig(): SmtpConfig | null {
  if (!env.smtp.configured) return null;
  const candidate: SmtpConfig = {
    host: env.smtp.host,
    port: env.smtp.port,
    user: env.smtp.user,
    appPassword: env.smtp.appPassword,
    from: env.smtp.from,
  };
  return validateSmtpConfig(candidate) ? candidate : null;
}

export function isEmailDeliveryConfigured(): boolean {
  return getActiveSmtpConfig() !== null;
}

export async function getActiveEmailProviderAsync(): Promise<ActiveEmailProvider> {
  if (env.emailDeliveryProvider === 'smtp') {
    return getActiveSmtpConfig() !== null ? 'smtp' : 'none';
  }
  if (env.emailDeliveryProvider === 'gmail') {
    return (await hasActiveGmailOAuthConnection()) ? 'gmail-oauth' : 'none';
  }
  if (await hasActiveGmailOAuthConnection()) {
    return 'gmail-oauth';
  }
  if (getActiveSmtpConfig() !== null) {
    return 'smtp';
  }
  return 'none';
}

export async function isEmailDeliveryConfiguredAsync(): Promise<boolean> {
  return (await getActiveEmailProviderAsync()) !== 'none';
}

export interface EmailService {
  isConfigured(): boolean;
  isConfiguredAsync(): Promise<boolean>;
  sendStudentEmailOtp(params: { to: string; otp: string; expiresAt: string }): Promise<EmailSendResult>;
  sendAdminBootstrapVerificationEmail(params: {
    to: string;
    verificationUrl: string;
    expiresAt: string;
  }): Promise<EmailSendResult>;
}

type TransportLike = Pick<Transporter, 'sendMail'>;
type GmailApiSenderLike = (params: {
  accessToken: string;
  rawBase64Url: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}) => Promise<{ status: number; messageId?: string | null }>;

let customTransportFactoryForTest: ((config: SmtpConfig) => TransportLike) | null = null;
let customGmailApiSenderForTest: GmailApiSenderLike | null = null;
let cachedTransporter: { key: string; transport: TransportLike } | null = null;

export function setEmailTransportFactoryForTest(
  factory: ((config: SmtpConfig) => TransportLike) | null,
): void {
  customTransportFactoryForTest = factory;
  cachedTransporter = null;
}

export function setGmailApiSenderForTest(sender: GmailApiSenderLike | null): void {
  customGmailApiSenderForTest = sender;
}

function getTransporter(config: SmtpConfig): TransportLike {
  if (customTransportFactoryForTest) {
    return customTransportFactoryForTest(config);
  }
  const cacheKey = `${config.host}|${config.port}|${config.user}|${config.from}`;
  if (cachedTransporter && cachedTransporter.key === cacheKey) {
    return cachedTransporter.transport;
  }
  const transport = nodemailer.createTransport(buildSmtpTransportOptions(config));
  cachedTransporter = { key: cacheKey, transport };
  return transport;
}

/**
 * Encodes an RFC 2822 multipart/alternative MIME message as RFC 4648 base64url
 * for Gmail API `users/me/messages/send`. Blocks CR/LF/NUL header injection.
 */
export function buildBase64UrlMimeMessage(params: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): string {
  if (
    hasHeaderInjection(params.from) ||
    hasHeaderInjection(params.to) ||
    hasHeaderInjection(params.subject)
  ) {
    throw new EmailDeliveryError('INVALID_EMAIL_INPUT', 'Invalid email header characters.', 400);
  }
  if (!extractValidEmail(params.from) || !extractValidEmail(params.to)) {
    throw new EmailDeliveryError('INVALID_EMAIL_INPUT', 'Invalid sender or recipient address.', 400);
  }

  const boundary = `cg_mime_${crypto.randomBytes(12).toString('hex')}`;
  const encodeSubject = (subj: string) =>
    /^[\x20-\x7e]*$/.test(subj)
      ? subj
      : `=?UTF-8?B?${Buffer.from(subj, 'utf8').toString('base64')}?=`;

  const lines = [
    `From: ${params.from.trim()}`,
    `To: ${params.to.trim()}`,
    `Subject: ${encodeSubject(params.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(params.text, 'utf8').toString('base64'),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(params.html, 'utf8').toString('base64'),
    '',
    `--${boundary}--`,
  ];

  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

async function defaultGmailApiSend(params: {
  accessToken: string;
  rawBase64Url: string;
}): Promise<{ status: number; messageId?: string | null }> {
  const resp = await fetch(GMAIL_API_SEND_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ raw: params.rawBase64Url }),
  });

  let messageId: string | null = null;
  if (resp.ok) {
    try {
      const payload = (await resp.json()) as { id?: unknown };
      messageId = typeof payload.id === 'string' ? payload.id : null;
    } catch {
      messageId = null;
    }
  }
  return { status: resp.status, messageId };
}

async function sendViaGmailApi(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<EmailSendResult> {
  const senderAddress = extractValidEmail(env.googleOAuth.senderEmail) ?? 'sufinmujawar409@gmail.com';
  const fromHeader = env.googleOAuth.from && extractValidEmail(env.googleOAuth.from)
    ? env.googleOAuth.from.trim()
    : `CampusGenie <${senderAddress}>`;

  const rawBase64Url = buildBase64UrlMimeMessage({
    from: fromHeader,
    to: params.to,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });

  const invokeSend = customGmailApiSenderForTest ?? defaultGmailApiSend;

  try {
    let { accessToken } = await getValidGmailAccessToken();
    let result = await invokeSend({
      accessToken,
      rawBase64Url,
      from: fromHeader,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });

    if (result.status === 401) {
      ({ accessToken } = await getValidGmailAccessToken({ forceRefresh: true }));
      result = await invokeSend({
        accessToken,
        rawBase64Url,
        from: fromHeader,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
      });
    }

    if (result.status < 200 || result.status >= 300) {
      throw new EmailDeliveryError(
        'GMAIL_DELIVERY_FAILED',
        'Failed to deliver verification email via Gmail API. Check Gmail OAuth connection and try again.',
        502,
      );
    }

    try {
      const repo = getRepository();
      const cred = await repo.getGoogleOAuthCredential();
      if (cred) {
        const now = new Date().toISOString();
        await repo.saveGoogleOAuthCredential({
          ...cred,
          lastUsedAt: now,
          updatedAt: now,
        });
      }
    } catch {
      // Best-effort telemetry timestamp update only; email send already succeeded
    }

    return {
      messageId: result.messageId ?? null,
      provider: 'gmail-oauth',
    };
  } catch (err) {
    if (err instanceof EmailDeliveryError) {
      throw err;
    }
    throw new EmailDeliveryError(
      'GMAIL_DELIVERY_FAILED',
      'Failed to deliver verification email via Gmail API. Check Gmail OAuth connection and try again.',
      502,
    );
  }
}

export const emailService: EmailService = {
  isConfigured(): boolean {
    return isEmailDeliveryConfigured();
  },

  async isConfiguredAsync(): Promise<boolean> {
    return isEmailDeliveryConfiguredAsync();
  },

  async sendStudentEmailOtp(params): Promise<EmailSendResult> {
    const provider = await getActiveEmailProviderAsync();
    if (provider === 'none') throw new EmailDeliveryError('SMTP_NOT_CONFIGURED', 'Student email verification is not configured on the server.', 503);
    const recipient = params.to.trim().toLowerCase();
    if (!extractValidEmail(recipient) || !/^\\d{6}$/.test(params.otp)) throw new EmailDeliveryError('INVALID_EMAIL_INPUT', 'Invalid student verification email details.', 400);
    const subject = 'CampusGenie — Student Email Verification Code';
    const expiry = new Date(params.expiresAt).toUTCString();
    const text = `Your CampusGenie student verification code is ${params.otp}. It expires at ${expiry}. Do not share this code.`;
    const html = `<div style=\"font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px\"><h2>Verify your CampusGenie email</h2><p>Your one-time verification code is:</p><p style=\"font-size:30px;font-weight:bold;letter-spacing:8px\">${params.otp}</p><p>This code expires at ${escapeHtml(expiry)}. Do not share it.</p></div>`;
    if (provider === 'gmail-oauth') return sendViaGmailApi({ to: recipient, subject, text, html });
    const config = getActiveSmtpConfig();
    if (!config) throw new EmailDeliveryError('SMTP_NOT_CONFIGURED', 'Student email verification is not configured on the server.', 503);
    try {
      const info = await getTransporter(config).sendMail({ from: config.from.trim(), to: recipient, subject, text, html, disableFileAccess: true, disableUrlAccess: true });
      return { messageId: typeof info?.messageId === 'string' ? info.messageId : null, provider: 'smtp' };
    } catch { throw new EmailDeliveryError('SMTP_DELIVERY_FAILED', 'Could not deliver the student verification email.', 502); }
  },

  async sendAdminBootstrapVerificationEmail(params): Promise<EmailSendResult> {
    const provider = await getActiveEmailProviderAsync();
    if (provider === 'none') {
      if (env.emailDeliveryProvider === 'gmail') {
        throw new EmailDeliveryError(
          'GMAIL_NOT_CONFIGURED',
          'Gmail OAuth email delivery is not connected on the server.',
          503,
        );
      }
      throw new EmailDeliveryError(
        'SMTP_NOT_CONFIGURED',
        'Email delivery is not configured on the server. Connect Gmail OAuth or configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_APP_PASSWORD, and SMTP_FROM.',
        503,
      );
    }

    const recipient = params.to.trim().toLowerCase();
    if (!extractValidEmail(recipient)) {
      throw new EmailDeliveryError('INVALID_EMAIL_INPUT', 'Invalid recipient email address.', 400);
    }

    if (
      !params.verificationUrl ||
      hasHeaderInjection(params.verificationUrl) ||
      !isSafeHttpUrl(params.verificationUrl)
    ) {
      throw new EmailDeliveryError('INVALID_EMAIL_INPUT', 'Invalid verification link URL.', 500);
    }

    const expiresDisplay = new Date(params.expiresAt).toUTCString();
    const safeUrl = escapeHtml(params.verificationUrl);
    const safeExpiry = escapeHtml(expiresDisplay);

    const subject = 'CampusGenie — Verify Your Initial Administrator Email';
    const text = [
      'CampusGenie (KLE College of BCA, Gokak)',
      '',
      'You requested one-time verification to initialize the CampusGenie Administrator account.',
      '',
      'Open the single-use verification link below to confirm ownership of this email address:',
      params.verificationUrl,
      '',
      `This link expires at: ${expiresDisplay}`,
      'It can only be used once. Do not forward or share this link.',
      '',
      'If you did not request initial Administrator setup, ignore this email and rotate your ADMIN_BOOTSTRAP_SECRET immediately.',
    ].join('\n');

    const html = `<!doctype html>
<html lang="en">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #111827; background: #f3f4f6; padding: 24px; margin: 0;">
    <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 28px;">
      <h2 style="margin: 0 0 8px 0; font-size: 20px; color: #0f172a;">Verify Initial Administrator Email</h2>
      <p style="margin: 0 0 16px 0; font-size: 13px; color: #475569;">CampusGenie &middot; KLE College of BCA, Gokak</p>
      <p style="margin: 0 0 18px 0; font-size: 14px; line-height: 1.5; color: #1f2937;">
        Confirm ownership of this authorized email address to complete your one-time Administrator bootstrap setup.
      </p>
      <p style="margin: 0 0 20px 0;">
        <a href="${safeUrl}" style="display: inline-block; background: #0f172a; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 11px 20px; border-radius: 7px;">
          Verify Email &amp; Continue Setup
        </a>
      </p>
      <p style="margin: 0 0 10px 0; font-size: 12px; color: #4b5563;">
        Or copy and paste this single-use link into your browser:<br />
        <span style="word-break: break-all; color: #0f172a;">${safeUrl}</span>
      </p>
      <p style="margin: 14px 0 0 0; font-size: 12px; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 12px;">
        Expires at <strong>${safeExpiry}</strong>. Single-use only &mdash; do not share or forward this message. If you did not request this, ignore it and rotate your server bootstrap secret.
      </p>
    </div>
  </body>
</html>`;

    if (provider === 'gmail-oauth') {
      return sendViaGmailApi({ to: recipient, subject, text, html });
    }

    const config = getActiveSmtpConfig();
    if (!config) {
      throw new EmailDeliveryError(
        'SMTP_NOT_CONFIGURED',
        'Email delivery is not configured on the server. Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_APP_PASSWORD, and SMTP_FROM.',
        503,
      );
    }

    const transporter = getTransporter(config);
    try {
      const info = await transporter.sendMail({
        from: config.from.trim(),
        to: recipient,
        subject,
        text,
        html,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      return {
        messageId: typeof info?.messageId === 'string' ? info.messageId : null,
        provider: 'smtp',
      };
    } catch {
      // Never propagate raw SMTP errors (which can echo auth strings or addresses) to logs or HTTP responses.
      throw new EmailDeliveryError(
        'SMTP_DELIVERY_FAILED',
        'Failed to deliver verification email via SMTP. Check Gmail SMTP configuration and try again.',
        502,
      );
    }
  },
};
