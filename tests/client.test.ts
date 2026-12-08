import { describe, expect, it, vi } from 'vitest';
import {
  c,
  computeBackoffDelayMs,
  createContractClient,
  defineContract,
  type ContractDriftEvent,
} from '../src/index.js';

const getUserContract = defineContract({
  method: 'GET',
  path: '/users/:id',
  response: c.object({
    id: c.string(),
    name: c.string(),
  }),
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
});
