import { describe, expect, it } from 'vitest';
import { c, defineContract } from '../src/index.js';
import {
  checkSerializationBoundary,
  createServerContractFetch,
  mapContractErrorToActionError,
  toServerActionResult,
} from '../src/next/index.js';

const articleContract = defineContract({
  method: 'GET',
  path: '/articles/:slug',
  response: c.object({
    slug: c.string(),
    title: c.string(),
  }),
});

describe('Next.js App Router adapter', () => {
  it('passes through next: { revalidate, tags } and cache options to fetch', async () => {
    let capturedInit: Record<string, unknown> | undefined;

    const serverFetch = createServerContractFetch({
      baseUrl: 'https://cms.example.test',
      fetch: async (_input, init) => {
        capturedInit = init as Record<string, unknown>;
        return new Response(
          JSON.stringify({ slug: 'launch', title: 'Hello Next.js' }),
          { status: 200 },
        );
      },
    });

    const res = await serverFetch.request(articleContract, {
      params: { slug: 'launch' },
      cache: 'force-cache',
      next: { revalidate: 60, tags: ['articles', 'article:launch'] },
    });

    expect(res.ok).toBe(true);
    expect(capturedInit?.['cache']).toBe('force-cache');
    expect(capturedInit?.['next']).toEqual({
      revalidate: 60,
      tags: ['articles', 'article:launch'],
    });
  });

  it('detects non-serializable values at the Server/Client serialization boundary', () => {
    const bad = checkSerializationBoundary({
      ok: true,
      createdAt: new Date(),
      callback: () => {},
    });

    expect(bad.serializable).toBe(false);
    expect(bad.issues).toHaveLength(2);

    const good = checkSerializationBoundary({
      ok: true,
      createdAt: '2026-12-08T00:00:00Z',
      tags: ['v1'],
    });
    expect(good.serializable).toBe(true);
  });

  it('maps ContractResult and ContractFetchError to Server Action safe payloads', () => {
    const mappedErr = mapContractErrorToActionError({
      kind: 'SCHEMA_VALIDATION_ERROR',
      message: 'Bad payload',
      endpoint: '/articles',
      method: 'POST',
      status: 422,
      issues: [{ path: '$.title', message: 'Expected string' }],
    });

    expect(mappedErr.code).toBe('SCHEMA_VALIDATION_ERROR');
    expect(mappedErr.fieldErrors).toEqual([
      { path: '$.title', message: 'Expected string' },
    ]);

    const actionOk = toServerActionResult({
      ok: true,
      data: { slug: 'a', title: 'B' },
      status: 200,
      headers: new Headers(),
      drift: null,
      attempts: 1,
    });
    expect(actionOk).toEqual({
      ok: true,
      data: { slug: 'a', title: 'B' },
      drift: null,
    });
  });
});
