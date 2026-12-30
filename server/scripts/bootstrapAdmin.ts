/**
 * Server-side CLI helper for CG-ADMIN-1 one-time initial Admin bootstrap preparation.
 *
 * Usage (operator shell only — never exposed via HTTP):
 *   npx tsx server/scripts/bootstrapAdmin.ts status
 *   npx tsx server/scripts/bootstrapAdmin.ts issue-verified-token
 *   npx tsx server/scripts/bootstrapAdmin.ts issue-gmail-connect-token
 *
 * Reads ADMIN_BOOTSTRAP_SECRET and INITIAL_ADMIN_EMAIL strictly from server env.
 * Refuses to run once an Admin exists or bootstrap has been permanently disabled.
 * Never creates a default Admin account, never sets a password, and never prints secrets/passcodes.
 */
import { env } from '../config/env';
import { getRepository, initializeStorage, shutdownStorage } from '../repositories';
import { issueAdminSetupToken } from '../security/adminPasscodeService';
import { isEmailDeliveryConfiguredAsync } from '../services/emailService';
import {
  getGoogleOAuthRedirectUri,
  hasActiveGmailOAuthConnection,
  isGmailBootstrapConnectDisabled,
  isGoogleOAuthConfigured,
} from '../services/googleOAuthService';

async function main() {
  const command = process.argv[2] || 'status';
  await initializeStorage();
  const repo = getRepository();

  try {
    const [
      adminCount,
      lockHeld,
      permanentlyDisabled,
      emailDeliveryConfigured,
      gmailOAuthConnected,
      gmailBootstrapDisabled,
    ] = await Promise.all([
      repo.countAdmins(),
      repo.hasAdminBootstrapLock(),
      repo.isAdminBootstrapPermanentlyDisabled(),
      isEmailDeliveryConfiguredAsync(),
      hasActiveGmailOAuthConnection(),
      isGmailBootstrapConnectDisabled(),
    ]);

    if (command === 'status') {
      console.log(
        JSON.stringify(
          {
            storageKind: repo.storageKind,
            adminCount,
            lockHeld,
            permanentlyDisabled,
            bootstrapSecretConfigured: env.adminSecurity.bootstrapSecretConfigured,
            initialAdminEmailConfigured: env.adminSecurity.initialAdminEmailConfigured,
            passcodePepperConfigured: env.adminSecurity.passcodePepperConfigured,
            emailDeliveryConfigured,
            gmailOAuthConfigured: isGoogleOAuthConfigured(),
            gmailOAuthConnected,
            gmailBootstrapDisabled,
          },
          null,
          2,
        ),
      );
      return;
    }

    if (command === 'issue-verified-token') {
      if (adminCount > 0 || lockHeld || permanentlyDisabled) {
        console.error('Bootstrap is permanently disabled because an Admin account already exists or is locked.');
        process.exitCode = 1;
        return;
      }
      if (
        !env.adminSecurity.bootstrapSecretConfigured ||
        !env.adminSecurity.initialAdminEmailConfigured ||
        !env.adminSecurity.passcodePepperConfigured
      ) {
        console.error(
          'Configure ADMIN_BOOTSTRAP_SECRET (min 24 chars), INITIAL_ADMIN_EMAIL, and PASSCODE_PEPPER (min 32 chars, separate from JWT_SECRET) before running this command.',
        );
        process.exitCode = 1;
        return;
      }

      const { rawToken, expiresAt } = await issueAdminSetupToken(repo, {
        purpose: 'INITIAL_BOOTSTRAP',
        email: env.adminSecurity.initialAdminEmail,
        userId: null,
        invitedBy: 'SERVER_CLI_BOOTSTRAP',
        preVerified: true,
      });

      console.log(
        JSON.stringify(
          {
            message: 'One-time verified bootstrap token issued. Deliver out-of-band to the authorized initial Admin to complete /admin-setup.',
            expiresAt,
            verificationToken: rawToken,
          },
          null,
          2,
        ),
      );
      return;
    }

    if (command === 'issue-gmail-connect-token') {
      if (gmailBootstrapDisabled) {
        console.error(
          'One-time Gmail bootstrap connection is permanently disabled because Gmail is already connected or an Admin exists.',
        );
        process.exitCode = 1;
        return;
      }
      if (
        !env.adminSecurity.bootstrapSecretConfigured ||
        !env.adminSecurity.initialAdminEmailConfigured ||
        !env.adminSecurity.passcodePepperConfigured
      ) {
        console.error(
          'Configure ADMIN_BOOTSTRAP_SECRET, INITIAL_ADMIN_EMAIL, and PASSCODE_PEPPER before issuing a Gmail connect token.',
        );
        process.exitCode = 1;
        return;
      }
      if (!isGoogleOAuthConfigured()) {
        console.error(
          'Configure GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_TOKEN_ENCRYPTION_KEY, and APP_URL before issuing a Gmail connect token.',
        );
        process.exitCode = 1;
        return;
      }

      const { rawToken, expiresAt } = await issueAdminSetupToken(repo, {
        purpose: 'GMAIL_BOOTSTRAP_CONNECT',
        email: env.adminSecurity.initialAdminEmail,
        userId: null,
        invitedBy: 'SERVER_CLI_BOOTSTRAP',
        preVerified: true,
        ttlMs: 15 * 60 * 1000,
      });

      console.log(
        JSON.stringify(
          {
            message:
              'One-time Gmail bootstrap operator token issued. Submit via X-Gmail-Bootstrap-Token header to GET /api/v1/email/google/connect before expiry.',
            expiresAt,
            callbackUri: getGoogleOAuthRedirectUri(),
            operatorToken: rawToken,
          },
          null,
          2,
        ),
      );
      return;
    }

    console.error(
      `Unknown command: ${command}. Use "status", "issue-verified-token", or "issue-gmail-connect-token".`,
    );
    process.exitCode = 1;
  } finally {
    await shutdownStorage();
  }
}

main().catch((err) => {
  console.error('Bootstrap CLI error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
