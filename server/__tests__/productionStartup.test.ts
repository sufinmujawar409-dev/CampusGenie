import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  resolveJwtSecretConfig,
  resolveObjectStorageProviderConfig,
} from '../config/env';

function httpGet(port: number, urlPath: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}${urlPath}`, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
  });
}

async function runTests() {
  // 1. OBJECT_STORAGE_PROVIDER="local" in production forces fail-closed "gcs" without crashing
  const prodLocal = resolveObjectStorageProviderConfig('local', true);
  assert.equal(prodLocal.objectStorageProvider, 'gcs');
  assert.equal(prodLocal.localObjectStorageIgnoredInProduction, true);

  const devLocal = resolveObjectStorageProviderConfig('local', false);
  assert.equal(devLocal.objectStorageProvider, 'local');
  assert.equal(devLocal.localObjectStorageIgnoredInProduction, false);

  const prodGcs = resolveObjectStorageProviderConfig(undefined, true);
  assert.equal(prodGcs.objectStorageProvider, 'gcs');
  assert.equal(prodGcs.localObjectStorageIgnoredInProduction, false);
  console.log('PASS: 1. Production object storage config blocks local disk cleanly without boot crash');

  // 2. Missing JWT_SECRET generates a unique 32-byte CSPRNG key instead of crashing boot
  const missingJwt1 = resolveJwtSecretConfig(undefined);
  const missingJwt2 = resolveJwtSecretConfig('too-short');
  assert.equal(missingJwt1.jwtSecretFromEnv, false);
  assert.equal(missingJwt2.jwtSecretFromEnv, false);
  assert.equal(missingJwt1.jwtSecret.length, 64);
  assert.notEqual(missingJwt1.jwtSecret, missingJwt2.jwtSecret);

  const validJwt = resolveJwtSecretConfig('  strong-production-secret-key-1234  ');
  assert.equal(validJwt.jwtSecretFromEnv, true);
  assert.equal(validJwt.jwtSecret, 'strong-production-secret-key-1234');
  console.log('PASS: 2. JWT_SECRET resolution handles configured vs ephemeral CSPRNG fallback safely');

  // 3. Real production child-process boot (`tsx server.ts` with NODE_ENV=production, OBJECT_STORAGE_PROVIDER=local, unset JWT_SECRET)
  const testPort = 34567;
  const distExists = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));
  const child = spawn(process.execPath, [path.resolve(process.cwd(), 'node_modules/.bin/tsx'), 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(testPort),
      STORAGE_MODE: 'memory',
      OBJECT_STORAGE_PROVIDER: 'local',
      JWT_SECRET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d: Buffer) => {
    stdout += d.toString('utf8');
  });
  child.stderr.on('data', (d: Buffer) => {
    stderr += d.toString('utf8');
  });

  try {
    let listening = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`Server exited prematurely (code=${child.exitCode}): ${stderr || stdout}`);
      }
      try {
        const health = await httpGet(testPort, '/api/v1/health');
        if (health.status === 200) {
          const parsed = JSON.parse(health.body) as {
            success: boolean;
            data: {
              status: string;
              objectStorageProvider: string;
              objectStorageDevOnly: boolean;
              localObjectStorageDisabledInProd?: boolean;
              jwtSecretConfigured: boolean;
            };
          };
          assert.equal(parsed.success, true);
          assert.equal(parsed.data.status, 'ok');
          assert.equal(parsed.data.objectStorageProvider, 'gcs');
          assert.equal(parsed.data.objectStorageDevOnly, false);
          assert.equal(parsed.data.localObjectStorageDisabledInProd, true);
          assert.equal(parsed.data.jwtSecretConfigured, false);
          listening = true;
          break;
        }
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    assert.equal(listening, true, `Server failed to pass health check within 8s. stderr=${stderr}`);

    if (distExists) {
      const rootRes = await httpGet(testPort, '/');
      assert.equal(rootRes.status, 200);
      assert.ok(rootRes.body.toLowerCase().includes('<!doctype html>'));
    }

    assert.ok(stdout.includes('Server listening on http://0.0.0.0:34567'));
    console.log('PASS: 3. Production server (`NODE_ENV=production`) binds immediately and passes /api/v1/health & /');
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  console.log('ALL 3/3 PRODUCTION STARTUP TESTS PASSED.');
}

runTests().catch((err) => {
  console.error('PRODUCTION STARTUP TEST FAILED:', err);
  process.exit(1);
});
