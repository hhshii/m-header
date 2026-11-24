import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const CWS_API_ORIGIN = 'https://chromewebstore.googleapis.com';
const POLL_INTERVAL_MS = 5_000;
const MAX_POLL_ATTEMPTS = 24;

async function main() {
  const publisherId = requireEnv('CWS_PUBLISHER_ID');
  const extensionId = requireEnv('CWS_EXTENSION_ID');
  const zipPath = resolve(requireEnv('CWS_ZIP_PATH'));
  const publishMode = (process.env.CWS_PUBLISH_MODE || 'publish').trim().toLowerCase();

  if (!['publish', 'staged', 'upload-only'].includes(publishMode)) {
    throw new Error(
      `Unsupported CWS_PUBLISH_MODE "${publishMode}". Expected "publish", "staged", or "upload-only".`,
    );
  }

  const accessToken = await getAccessToken();
  const zipBytes = readFileSync(zipPath);

  console.log(`Uploading ${zipPath} (${(zipBytes.byteLength / 1024).toFixed(1)} KB)...`);
  const uploadResult = await uploadPackage({
    accessToken,
    publisherId,
    extensionId,
    zipBytes,
  });

  let uploadState = uploadResult.uploadState;
  console.log(`Initial uploadState: ${uploadState || 'UNKNOWN'}`);

  if (uploadState === 'IN_PROGRESS') {
    uploadState = await waitForUploadCompletion({ accessToken, publisherId, extensionId });
  }

  if (uploadState !== 'SUCCEEDED') {
    throw new Error(
      `Chrome Web Store upload did not succeed (state: ${uploadState || 'UNKNOWN'}): ${JSON.stringify(uploadResult)}`,
    );
  }

  console.log('Upload succeeded.');

  if (publishMode === 'upload-only') {
    console.log('CWS_PUBLISH_MODE=upload-only; skipping submission for review.');
    return;
  }

  const publishType = publishMode === 'staged' ? 'STAGED_PUBLISH' : 'DEFAULT_PUBLISH';
  console.log(`Submitting item for review (${publishType})...`);
  const publishResult = await publishItem({
    accessToken,
    publisherId,
    extensionId,
    publishType,
  });

  console.log(`Publish response: ${JSON.stringify(publishResult)}`);
}

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

async function getAccessToken() {
  const providedToken = process.env.CWS_ACCESS_TOKEN?.trim();
  if (providedToken) return providedToken;

  const clientId = requireEnv('CWS_CLIENT_ID');
  const clientSecret = requireEnv('CWS_CLIENT_SECRET');
  const refreshToken = requireEnv('CWS_REFRESH_TOKEN');

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const response = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const payload = await parseJsonResponse(response, 'OAuth token exchange');
  if (!payload.access_token) {
    throw new Error(`OAuth token exchange returned no access_token: ${JSON.stringify(payload)}`);
  }

  return payload.access_token;
}

async function uploadPackage({ accessToken, publisherId, extensionId, zipBytes }) {
  const url = `${CWS_API_ORIGIN}/upload/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}:upload`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/zip',
    },
    body: zipBytes,
  });

  return parseJsonResponse(response, 'Chrome Web Store upload');
}

async function waitForUploadCompletion({ accessToken, publisherId, extensionId }) {
  const url = `${CWS_API_ORIGIN}/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}:fetchStatus`;

  for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt += 1) {
    await sleep(POLL_INTERVAL_MS);
    const response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const status = await parseJsonResponse(response, 'Chrome Web Store fetchStatus');
    const state = status.lastAsyncUploadState || status.uploadState;
    console.log(`Poll ${attempt}/${MAX_POLL_ATTEMPTS}: lastAsyncUploadState=${state || 'UNKNOWN'}`);

    if (state && state !== 'IN_PROGRESS') return state;
  }

  throw new Error('Timed out waiting for Chrome Web Store async upload to complete.');
}

async function publishItem({ accessToken, publisherId, extensionId, publishType }) {
  const url = `${CWS_API_ORIGIN}/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}:publish`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ publishType }),
  });

  return parseJsonResponse(response, 'Chrome Web Store publish');
}

async function parseJsonResponse(response, label) {
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }

  if (!response.ok) {
    throw new Error(`${label} failed (${response.status} ${response.statusText}): ${text}`);
  }

  return payload;
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
