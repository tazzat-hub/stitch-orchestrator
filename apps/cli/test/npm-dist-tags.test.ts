import { describe, expect, it } from 'vitest';
// The release script's tag reader; the CLI tests are the closest suite that runs in CI.
// @ts-expect-error plain JavaScript module without types
import { fetchDistTags } from '../../../scripts/npm-dist-tags.mjs';

const answer = (status: number, body: string) => async () => new Response(body, { status });
const read = (fetchImpl: unknown) => fetchDistTags('@stitch-orchestrator/cli', { fetchImpl });

describe('npm publish dist-tags', () => {
  it('reads the dist-tags endpoint', async () => {
    let url = '';
    const tags = await read(async (u: string) => {
      url = u;
      return new Response('{"latest":"1.2.3"}');
    });
    expect(url).toBe('https://registry.npmjs.org/-/package/@stitch-orchestrator%2fcli/dist-tags');
    expect(tags).toEqual({ latest: '1.2.3' });
  });

  it('treats only a 404 as never published', async () => {
    expect(await read(answer(404, '"Not Found"'))).toEqual({});
  });

  it.each([
    [401, '"Unauthorized"', 'HTTP 401'],
    [429, '{}', 'HTTP 429'],
    [503, 'unavailable', 'HTTP 503'],
    [200, '<html>', 'did not return JSON'],
    [200, '"Not Found"', 'unexpected response shape'],
    [200, 'null', 'unexpected response shape'],
    [200, '[]', 'unexpected response shape'],
    [200, '{"latest":1}', 'unexpected response shape']
  ])('stops on HTTP %i %s', async (status, body, message) => {
    await expect(read(answer(status, body))).rejects.toThrow(message);
  });

  it('stops on a network error', async () => {
    await expect(
      read(async () => {
        throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') });
      })
    ).rejects.toThrow('getaddrinfo ENOTFOUND');
  });
});
