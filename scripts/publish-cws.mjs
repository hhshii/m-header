import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CWS_SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const CWS_API_ORIGIN = 'https://chromewebstore.googleapis.com';
const POLL_INTERVAL_MS = 5_000;
const MAX_POLL_ATTEMPTS = 24;

const requireEnv = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const b64u = (v) => Buffer.from(v, 'utf8').toString('base64url');

async function parseJsonResponse(response, label) {
  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }
  if (!response.ok)
    throw new Error(`${label} failed (${response.status} ${response.statusText}): ${text}`);
  return payload;
}

async function getAccessToken() {
  const provided = process.env.CWS_ACCESS_TOKEN?.trim();
  if (provided) return provided;
  const raw = process.env.CWS_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) {
    throw new Error(
      'Missing Google Cloud authentication. Provide CWS_ACCESS_TOKEN (via OIDC) or CWS_SERVICE_ACCOUNT_JSON.',
    );
  }
  const creds = JSON.parse(raw);
  if (!creds?.client_email || !creds?.private_key) {
    throw new Error('CWS_SERVICE_ACCOUNT_JSON must contain client_email and private_key.');
  }
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64u(
    JSON.stringify({
      iss: creds.client_email,
      scope: CWS_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: now,
      exp: now + 900,
    }),
  )}`;
  const sig = createSign('RSA-SHA256').update(unsigned).end().sign(creds.private_key, 'base64url');
  const res = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${sig}`,
    }),
  });
  const payload = await parseJsonResponse(res, 'Service account JWT exchange');
  if (!payload.access_token)
    throw new Error('Service account token exchange returned no access_token.');
  return payload.access_token;
}

async function main() {
  const publisherId = encodeURIComponent(requireEnv('CWS_PUBLISHER_ID'));
  const extensionId = encodeURIComponent(requireEnv('CWS_EXTENSION_ID'));
  const zipPath = resolve(requireEnv('CWS_ZIP_PATH'));
  const publishMode = (process.env.CWS_PUBLISH_MODE || 'publish').trim().toLowerCase();
  if (!['publish', 'staged', 'upload-only'].includes(publishMode)) {
    throw new Error(
      `Unsupported CWS_PUBLISH_MODE "${publishMode}". Expected "publish", "staged", or "upload-only".`,
    );
  }

  const accessToken = await getAccessToken();
  const cws = async (prefix, action, label, init = {}) =>
    parseJsonResponse(
      await fetch(
        `${CWS_API_ORIGIN}${prefix}/publishers/${publisherId}/items/${extensionId}:${action}`,
        {
          ...init,
          headers: { Authorization: `Bearer ${accessToken}`, ...init.headers },
        },
      ),
      `Chrome Web Store ${label}`,
    );

  const zipBytes = readFileSync(zipPath);
  console.log(`Uploading ${zipPath} (${(zipBytes.byteLength / 1024).toFixed(1)} KB)...`);
  const uploadResult = await cws('/upload/v2', 'upload', 'upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: zipBytes,
  });

  let state = uploadResult.uploadState;
  console.log(`Initial uploadState: ${state || 'UNKNOWN'}`);
  if (state === 'IN_PROGRESS') {
    state = undefined;
    for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt += 1) {
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
      const status = await cws('/v2', 'fetchStatus', 'fetchStatus', { method: 'GET' });
      const next = status.lastAsyncUploadState || status.uploadState;
      console.log(
        `Poll ${attempt}/${MAX_POLL_ATTEMPTS}: lastAsyncUploadState=${next || 'UNKNOWN'}`,
      );
      if (next && next !== 'IN_PROGRESS') {
        state = next;
        break;
      }
    }
    if (!state) throw new Error('Timed out waiting for Chrome Web Store async upload to complete.');
  }

  if (state !== 'SUCCEEDED') {
    throw new Error(
      `Chrome Web Store upload did not succeed (state: ${state || 'UNKNOWN'}): ${JSON.stringify(uploadResult)}`,
    );
  }
  console.log('Upload succeeded.');
  if (publishMode === 'upload-only') {
    return console.log('CWS_PUBLISH_MODE=upload-only; skipping submission for review.');
  }

  const publishType = publishMode === 'staged' ? 'STAGED_PUBLISH' : 'DEFAULT_PUBLISH';
  console.log(`Submitting item for review (${publishType})...`);
  const publishResult = await cws('/v2', 'publish', 'publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ publishType }),
  });
  const submissionState = publishResult?.state;
  if (
    !['PENDING_REVIEW', 'STAGED', 'PUBLISHED', 'PUBLISHED_TO_TESTERS'].includes(submissionState)
  ) {
    throw new Error(
      `Chrome Web Store did not confirm submission (state: ${submissionState || 'UNKNOWN'}).`,
    );
  }
  console.log(`Publish response: ${JSON.stringify(publishResult)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
