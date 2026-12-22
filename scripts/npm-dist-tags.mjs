// Current dist-tags, read from the registry's dist-tags endpoint. `npm view` can answer from
// cached package metadata, and a stale `latest` there would let a publish move the tag back.
export const NPM_REGISTRY = 'https://registry.npmjs.org';

// Only a 404 means the package was never published. Every other failure throws, so the caller
// stops instead of treating unknown tags as "no tags". The registry answers 401 for a scoped
// package that does not exist, so a new package name also stops here.
export async function fetchDistTags(name, { fetchImpl = fetch, timeoutMs = 30_000 } = {}) {
  const url = `${NPM_REGISTRY}/-/package/${name.replace('/', '%2f')}/dist-tags`;
  let status;
  let body;
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs)
    });
    status = res.status;
    if (status === 404) return {};
    body = await res.text();
  } catch (err) {
    throw new Error(`Could not read dist-tags of ${name}: ${err.cause?.message || err.message}`);
  }
  if (status !== 200) throw new Error(`Could not read dist-tags of ${name}: HTTP ${status}`);
  let tags;
  try {
    tags = JSON.parse(body);
  } catch {
    throw new Error(`Could not read dist-tags of ${name}: the registry did not return JSON`);
  }
  if (!tags || typeof tags !== 'object' || Array.isArray(tags) || Object.values(tags).some((v) => typeof v !== 'string')) {
    throw new Error(`Could not read dist-tags of ${name}: unexpected response shape`);
  }
  return tags;
}
