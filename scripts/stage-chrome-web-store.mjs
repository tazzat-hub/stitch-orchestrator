import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const store = 'https://chromewebstore.googleapis.com';
const dashboard = 'Chrome Web Store Developer Dashboard';

function versionParts(version) {
  if (typeof version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(version)) {
    throw new Error('Expected a Chrome extension version.');
  }
  const parts = version.split('.').map(Number);
  return [0, 1, 2, 3].map(index => parts[index] ?? 0);
}

function isNewer(version, previousVersion) {
  const previous = versionParts(previousVersion);
  for (const [index, part] of versionParts(version).entries()) {
    if (part !== previous[index]) return part > previous[index];
  }
  return false;
}

async function request(url, token, { body, contentType } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (contentType) headers['Content-Type'] = contentType;
  const operation = url.split(':').at(-1);
  let result;
  try {
    result = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(60_000)
    });
  } catch {
    throw new Error(`${operation} did not return a response. Check the ${dashboard} before retrying.`);
  }
  if (!result.ok) {
    throw new Error(`${operation} returned HTTP ${result.status}. Check the ${dashboard} before retrying.`);
  }
  return result.json();
}

function validateItem(status, itemId, version) {
  if (status.itemId !== itemId) throw new Error('The Store returned a different extension ID.');
  if (status.takenDown || status.warned) throw new Error(`Resolve the item warning in the ${dashboard}.`);
  const published = status.publishedItemRevisionStatus;
  const channels = published?.distributionChannels;
  if (published?.state !== 'PUBLISHED' || !channels?.length) {
    throw new Error(`Publish the first public release manually in the ${dashboard}.`);
  }
  if (!channels.every(channel => isNewer(version, channel.crxVersion))) {
    throw new Error(`Extension ${version} must be newer than the version currently published in every channel.`);
  }
  const submission = status.submittedItemRevisionStatus;
  if (submission && !['REJECTED', 'CANCELLED'].includes(submission.state)) {
    throw new Error(`Resolve the existing submission in the ${dashboard} first.`);
  }
}

async function stageUpdate() {
  const {
    CWS_PUBLISHER_ID: publisherId, CWS_ITEM_ID: itemId, CWS_ACCESS_TOKEN: token,
    EXTENSION_PACKAGE: packagePath, EXTENSION_VERSION: version
  } = process.env;
  if (!/^[A-Za-z0-9-]+$/.test(publisherId ?? '') || !/^[a-p]{32}$/.test(itemId ?? '') || !token || !packagePath) {
    throw new Error('Configure the Chrome Web Store publisher, item, and credentials before running staged review.');
  }
  versionParts(version);

  const resource = `publishers/${publisherId}/items/${itemId}`;
  const fetchStatus = () => request(`${store}/v2/${resource}:fetchStatus`, token);
  const status = await fetchStatus();
  validateItem(status, itemId, version);
  if (status.lastAsyncUploadState === 'IN_PROGRESS') {
    throw new Error(`An upload is already in progress. Check the ${dashboard}.`);
  }

  const upload = await request(`${store}/upload/v2/${resource}:upload`, token, {
    body: await readFile(packagePath),
    contentType: 'application/zip'
  });
  if (upload.itemId !== itemId || (upload.crxVersion && upload.crxVersion !== version)) {
    throw new Error(`The upload response did not match this release. Inspect the ${dashboard}.`);
  }

  let uploadState = upload.uploadState;
  for (let attempt = 0; uploadState === 'IN_PROGRESS' && attempt < 12; attempt++) {
    await delay(5_000);
    const pending = await fetchStatus();
    validateItem(pending, itemId, version);
    uploadState = pending.lastAsyncUploadState;
  }
  if (uploadState !== 'SUCCEEDED') {
    throw new Error(`The upload did not confirm success. Inspect the ${dashboard} before retrying.`);
  }

  // A publish call can release an already-staged revision, so recheck the item first.
  validateItem(await fetchStatus(), itemId, version);
  const submission = await request(`${store}/v2/${resource}:publish`, token, {
    body: JSON.stringify({ publishType: 'STAGED_PUBLISH', skipReview: false, blockOnWarnings: true }),
    contentType: 'application/json'
  });
  if (submission.itemId !== itemId || !['PENDING_REVIEW', 'STAGED'].includes(submission.state)) {
    throw new Error(`The Store returned an unexpected submission state. Check the ${dashboard}.`);
  }
  console.log(`Extension ${version}: ${submission.state}. Publish the approved update in the Developer Dashboard.`);
}

try {
  await stageUpdate();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
