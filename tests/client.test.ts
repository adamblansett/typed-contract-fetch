import { describe, expect, it, vi } from 'vitest';
import {
  c,
  computeBackoffDelayMs,
  createContractClient,
  defineContract,
  type ContractDriftEvent,
  type ContractErrorHookContext,
  type ContractFetchError,
  type ContractRequestHookContext,
  type ContractResponseHookContext,
} from '../src/index.js';

const getUserContract = defineContract({
  method: 'GET',
  path: '/users/:id',
  response: c.object({
    id: c.string(),
    name: c.string(),
  }),
});

const createUserContract = defineContract({
  method: 'POST',
  path: '/users',
  body: c.object({ name: c.nonEmptyString(), email: c.email() }),
  response: c.object({ id: c.string(), name: c.string(), email: c.email() }),
});

const replaceUserContract = defineContract({
  method: 'PUT',
  path: '/users/:id',
  body: c.object({ name: c.nonEmptyString() }),
  response: c.object({ id: c.string(), name: c.string() }),
});

const patchUserContract = defineContract({
  method: 'PATCH',
  path: '/users/:id',
  body: c.object({ name: c.optional(c.nonEmptyString()) }),
  response: c.object({ id: c.string(), name: c.string() }),
});

const deleteUserContract = defineContract({
  method: 'DELETE',
  path: '/users/:id',
  response: c.unknown(),
});

describe('contract client: drift, retry, dedupe, and typed errors', () => {
  it('allows additive drift in warn-drift mode while emitting ContractDriftEvent', async () => {
    const driftEvents: ContractDriftEvent[] = [];
    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      driftMode: 'warn-drift',
      onDrift: (evt) => driftEvents.push(evt),
      fetch: async () =>
        new Response(
          JSON.stringify({ id: 'u1', name: 'Ada', betaBadge: 'founder' }),
          { status: 200 },
        ),
    });

    const res = await client.request(getUserContract, { params: { id: 'u1' } });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.name).toBe('Ada');
      expect(res.drift?.severity).toBe('additive');
      expect(res.drift?.unexpectedFields).toEqual(['$.betaBadge']);
    }
    expect(driftEvents).toHaveLength(1);
  });

  it('rejects additive drift in strict mode with CONTRACT_DRIFT_ERROR', async () => {
    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      driftMode: 'strict',
      fetch: async () =>
        new Response(
          JSON.stringify({ id: 'u1', name: 'Ada', extraField: 123 }),
          { status: 200 },
        ),
    });

    const res = await client.request(getUserContract, { params: { id: 'u1' } });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.kind).toBe('CONTRACT_DRIFT_ERROR');
    }
  });

  it('retries transient 503 failures with exponential backoff + jitter and succeeds', async () => {
    const delays: number[] = [];
    let calls = 0;

    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      retry: {
        maxRetries: 2,
        baseDelayMs: 100,
        jitter: 'full',
        random: () => 0.5, // factor = 0.5 + 0.5 * 0.5 = 0.75
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
      fetch: async () => {
        calls += 1;
        if (calls < 3) {
          return new Response('unavailable', { status: 503 });
        }
        return new Response(JSON.stringify({ id: 'u1', name: 'Ada' }), {
          status: 200,
        });
      },
    });

    const res = await client.request(getUserContract, { params: { id: 'u1' } });
    expect(res.ok).toBe(true);
    expect(res.attempts).toBe(3);
    expect(delays).toEqual([75, 150]);
    expect(computeBackoffDelayMs(2, { baseDelayMs: 100, jitter: 'none' })).toBe(400);
  });

  it('deduplicates concurrent identical GET requests', async () => {
    const fetchSpy = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ id: 'u9', name: 'Grace' }), {
        status: 200,
      });
    });

    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      fetch: fetchSpy,
    });

    const [r1, r2] = await Promise.all([
      client.request(getUserContract, { params: { id: 'u9' }, query: { full: true } }),
      client.request(getUserContract, { params: { id: 'u9' }, query: { full: true } }),
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(r1.ok && r2.ok).toBe(true);
  });

  it('returns typed TIMEOUT_ERROR, PARSE_ERROR, and SCHEMA_VALIDATION_ERROR without throwing', async () => {
    const timeoutClient = createContractClient({
      timeoutMs: 15,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    });

    const timeoutRes = await timeoutClient.request(getUserContract, {
      params: { id: '1' },
    });
    expect(timeoutRes.ok).toBe(false);
    if (!timeoutRes.ok) {
      expect(timeoutRes.error.kind).toBe('TIMEOUT_ERROR');
    }

    const parseClient = createContractClient({
      fetch: async () => new Response('not-json{', { status: 200 }),
    });
    const parseRes = await parseClient.request(getUserContract, { params: { id: '1' } });
    expect(parseRes.ok).toBe(false);
    if (!parseRes.ok) {
      expect(parseRes.error.kind).toBe('PARSE_ERROR');
    }

    const badSchemaClient = createContractClient({
      fetch: async () => new Response(JSON.stringify({ id: 999 }), { status: 200 }),
    });
    const schemaRes = await badSchemaClient.request(getUserContract, {
      params: { id: '1' },
    });
    expect(schemaRes.ok).toBe(false);
    if (!schemaRes.ok) {
      expect(schemaRes.error.kind).toBe('SCHEMA_VALIDATION_ERROR');
    }
  });

  it('supports client.get convenience helper and deduplicates GET calls', async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ id: 'u1', name: 'Ada' }), { status: 200 }),
    );
    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      fetch: fetchSpy,
    });

    const [a, b] = await Promise.all([
      client.get(getUserContract, { params: { id: 'u1' } }),
      client.get(getUserContract, { params: { id: 'u1' } }),
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok) expect(a.data.name).toBe('Ada');
  });

  it('supports client.post, client.put, client.patch, and client.delete with body validation', async () => {
    const seenMethods: string[] = [];
    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      fetch: async (_url, init) => {
        const method = init?.method ?? 'GET';
        seenMethods.push(method);
        if (method === 'POST') {
          return new Response(
            JSON.stringify({ id: 'u2', name: 'Grace', email: 'grace@example.com' }),
            { status: 201 },
          );
        }
        if (method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify({ id: 'u2', name: 'Grace Hopper' }), {
          status: 200,
        });
      },
    });

    const postRes = await client.post(createUserContract, {
      body: { name: 'Grace', email: 'grace@example.com' },
    });
    expect(postRes.ok).toBe(true);

    const putRes = await client.put(replaceUserContract, {
      params: { id: 'u2' },
      body: { name: 'Grace Hopper' },
    });
    expect(putRes.ok).toBe(true);

    const patchRes = await client.patch(patchUserContract, {
      params: { id: 'u2' },
      body: { name: 'Grace Hopper' },
    });
    expect(patchRes.ok).toBe(true);

    const delRes = await client.delete(deleteUserContract, {
      params: { id: 'u2' },
    });
    expect(delRes.ok).toBe(true);
    expect(seenMethods).toEqual(['POST', 'PUT', 'PATCH', 'DELETE']);

    const badBodyRes = await client.post(createUserContract, {
      body: { name: '   ', email: 'invalid-email' },
    });
    expect(badBodyRes.ok).toBe(false);
    if (!badBodyRes.ok) {
      expect(badBodyRes.error.kind).toBe('SCHEMA_VALIDATION_ERROR');
      expect(badBodyRes.attempts).toBe(0);
    }
  });

  it('enforces matching contract HTTP methods on verb helpers at runtime', async () => {
    const client = createContractClient({
      fetch: async () => new Response('{}', { status: 200 }),
    });

    await expect(
      client.get(createUserContract as unknown as typeof getUserContract),
    ).rejects.toThrow(/Contract method mismatch/);
    await expect(
      client.post(getUserContract as unknown as typeof createUserContract),
    ).rejects.toThrow(/Contract method mismatch/);
    await expect(
      client.put(getUserContract as unknown as typeof replaceUserContract),
    ).rejects.toThrow(/Contract method mismatch/);
    await expect(
      client.patch(getUserContract as unknown as typeof patchUserContract),
    ).rejects.toThrow(/Contract method mismatch/);
    await expect(
      client.delete(getUserContract as unknown as typeof deleteUserContract),
    ).rejects.toThrow(/Contract method mismatch/);
  });

  it('fires onRequest and onResponse lifecycle hooks with full context on success', async () => {
    const reqContexts: ContractRequestHookContext[] = [];
    const resContexts: ContractResponseHookContext[] = [];
    const errCalls: Array<{ err: ContractFetchError; ctx: ContractErrorHookContext }> = [];

    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      onRequest: (ctx) => reqContexts.push(ctx),
      onResponse: (ctx) => resContexts.push(ctx),
      onError: (err, ctx) => errCalls.push({ err, ctx }),
      fetch: async () =>
        new Response(
          JSON.stringify({ id: 'u1', name: 'Ada', extraFlag: true }),
          { status: 200, headers: { 'x-trace': 'abc' } },
        ),
    });

    const res = await client.get(getUserContract, { params: { id: 'u1' } });
    expect(res.ok).toBe(true);
    expect(errCalls).toHaveLength(0);
    expect(reqContexts).toHaveLength(1);
    expect(reqContexts[0]).toMatchObject({
      endpoint: '/users/:id',
      method: 'GET',
      url: 'https://api.example.test/users/u1',
    });
    expect(resContexts).toHaveLength(1);
    expect(resContexts[0]).toMatchObject({
      endpoint: '/users/:id',
      method: 'GET',
      url: 'https://api.example.test/users/u1',
      status: 200,
      attempts: 1,
    });
    expect(resContexts[0]?.drift?.unexpectedFields).toEqual(['$.extraFlag']);
    expect(resContexts[0]?.headers.get('x-trace')).toBe('abc');
    expect(typeof resContexts[0]?.durationMs).toBe('number');
  });

  it('fires onRequest and onError lifecycle hooks on HTTP, validation, and network errors', async () => {
    const reqContexts: ContractRequestHookContext[] = [];
    const resContexts: ContractResponseHookContext[] = [];
    const errCalls: Array<{ err: ContractFetchError; ctx: ContractErrorHookContext }> = [];

    let mode: 'http' | 'network' = 'http';
    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      onRequest: (ctx) => reqContexts.push(ctx),
      onResponse: (ctx) => resContexts.push(ctx),
      onError: (err, ctx) => errCalls.push({ err, ctx }),
      fetch: async () => {
        if (mode === 'http') {
          return new Response(JSON.stringify({ message: 'Missing' }), { status: 404 });
        }
        throw new Error('socket hang up');
      },
    });

    const httpErrRes = await client.get(getUserContract, { params: { id: 'missing' } });
    expect(httpErrRes.ok).toBe(false);

    const bodyErrRes = await client.post(createUserContract, {
      body: { name: '', email: 'bad' },
    });
    expect(bodyErrRes.ok).toBe(false);

    mode = 'network';
    const netErrRes = await client.get(getUserContract, { params: { id: 'u1' } });
    expect(netErrRes.ok).toBe(false);

    expect(resContexts).toHaveLength(0);
    expect(reqContexts).toHaveLength(3);
    expect(errCalls).toHaveLength(3);
    expect(errCalls[0]?.err.kind).toBe('HTTP_STATUS_ERROR');
    expect(errCalls[0]?.ctx.status).toBe(404);
    expect(errCalls[1]?.err.kind).toBe('SCHEMA_VALIDATION_ERROR');
    expect(errCalls[1]?.ctx.attempts).toBe(0);
    expect(errCalls[2]?.err.kind).toBe('NETWORK_ERROR');
  });

  it('isolates exceptions and rejected promises thrown by lifecycle hooks and onDrift', async () => {
    const throwingSuccessClient = createContractClient({
      baseUrl: 'https://api.example.test',
      onRequest: () => {
        throw new Error('onRequest exploded');
      },
      onResponse: () => {
        throw new Error('onResponse exploded');
      },
      onDrift: () => {
        throw new Error('onDrift exploded');
      },
      fetch: async () =>
        new Response(
          JSON.stringify({ id: 'u1', name: 'Ada', beta: true }),
          { status: 200 },
        ),
    });

    const okRes = await throwingSuccessClient.get(getUserContract, {
      params: { id: 'u1' },
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data.name).toBe('Ada');
    }

    const throwingErrorClient = createContractClient({
      baseUrl: 'https://api.example.test',
      onRequest: async () => Promise.reject(new Error('async onRequest reject')),
      onError: () => {
        throw new Error('onError exploded');
      },
      fetch: async () => new Response('fail', { status: 500 }),
    });

    const errRes = await throwingErrorClient.get(getUserContract, {
      params: { id: 'u1' },
    });
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) {
      expect(errRes.error.kind).toBe('HTTP_STATUS_ERROR');
    }
  });
});
