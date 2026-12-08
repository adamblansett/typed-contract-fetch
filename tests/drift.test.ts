import { describe, expect, it } from 'vitest';
import {
  c,
  createContractClient,
  createDriftReporter,
  defineContract,
  type ContractDriftEvent,
} from '../src/index.js';

const usersContract = defineContract({
  method: 'GET',
  path: '/users/:id',
  response: c.object({
    id: c.string(),
    name: c.string(),
  }),
});

const ordersContract = defineContract({
  method: 'GET',
  path: '/orders/:id',
  response: c.object({
    id: c.string(),
    total: c.positive(),
  }),
});

describe('createDriftReporter', () => {
  it('aggregates drift counts by endpoint, severity, and unexpectedFields paths', () => {
    const { onDrift, getSummary, getEvents, reset } = createDriftReporter();

    const evt1: ContractDriftEvent = {
      endpoint: '/users/:id',
      method: 'GET',
      status: 200,
      timestamp: '2026-12-08T10:00:00.000Z',
      unexpectedFields: ['$.betaBadge', '$.profile.tier'],
      issues: [],
      severity: 'additive',
    };
    const evt2: ContractDriftEvent = {
      endpoint: '/users/:id',
      method: 'GET',
      status: 200,
      timestamp: '2026-12-08T10:01:00.000Z',
      unexpectedFields: ['$.betaBadge'],
      issues: [],
      severity: 'additive',
    };
    const evt3: ContractDriftEvent = {
      endpoint: '/orders/:id',
      method: 'GET',
      status: 200,
      timestamp: '2026-12-08T10:02:00.000Z',
      unexpectedFields: ['$.currencyCode'],
      issues: [{ path: '$.total', message: 'Expected positive number' }],
      severity: 'breaking',
    };

    onDrift(evt1);
    onDrift(evt2);
    onDrift(evt3);

    const summary = getSummary();
    expect(summary.totalEvents).toBe(3);
    expect(summary.bySeverity).toEqual({ additive: 2, breaking: 1 });
    expect(summary.byEndpoint['/users/:id']).toEqual({
      total: 2,
      additive: 2,
      breaking: 0,
      unexpectedFields: {
        '$.betaBadge': 2,
        '$.profile.tier': 1,
      },
    });
    expect(summary.byEndpoint['/orders/:id']).toEqual({
      total: 1,
      additive: 0,
      breaking: 1,
      unexpectedFields: {
        '$.currencyCode': 1,
      },
    });
    expect(summary.byUnexpectedField).toEqual({
      '$.betaBadge': 2,
      '$.profile.tier': 1,
      '$.currencyCode': 1,
    });
    expect(getEvents()).toHaveLength(3);

    reset();
    expect(getSummary()).toEqual({
      totalEvents: 0,
      bySeverity: { additive: 0, breaking: 0 },
      byEndpoint: {},
      byUnexpectedField: {},
    });
    expect(getEvents()).toEqual([]);
  });

  it('integrates cleanly with createContractClient and records both additive and breaking drift', async () => {
    const reporter = createDriftReporter();
    let mode: 'user-additive' | 'order-breaking' = 'user-additive';

    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      onDrift: reporter.onDrift,
      fetch: async () => {
        if (mode === 'user-additive') {
          return new Response(
            JSON.stringify({ id: 'u1', name: 'Ada', nickname: 'A' }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ id: 'o1', total: -10, taxCode: 'US' }),
          { status: 200 },
        );
      },
    });

    const r1 = await client.get(usersContract, { params: { id: 'u1' } });
    expect(r1.ok).toBe(true);

    mode = 'order-breaking';
    const r2 = await client.get(ordersContract, { params: { id: 'o1' } });
    expect(r2.ok).toBe(false);

    const summary = reporter.getSummary();
    expect(summary.totalEvents).toBe(2);
    expect(summary.bySeverity).toEqual({ additive: 1, breaking: 1 });
    expect(summary.byUnexpectedField).toEqual({
      '$.nickname': 1,
      '$.taxCode': 1,
    });
  });

  it('returns defensive copies from getSummary() and getEvents() and supports maxEvents', () => {
    const reporter = createDriftReporter({ maxEvents: 1 });
    reporter.onDrift({
      endpoint: '/a',
      method: 'GET',
      status: 200,
      timestamp: '2026-12-08T10:00:00.000Z',
      unexpectedFields: ['$.x'],
      issues: [],
      severity: 'additive',
    });
    reporter.onDrift({
      endpoint: '/b',
      method: 'GET',
      status: 200,
      timestamp: '2026-12-08T10:01:00.000Z',
      unexpectedFields: ['$.y'],
      issues: [],
      severity: 'additive',
    });

    const events = reporter.getEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.endpoint).toBe('/b');
    events[0]?.unexpectedFields.push('$.tampered');
    expect(reporter.getEvents()[0]?.unexpectedFields).toEqual(['$.y']);

    const summary = reporter.getSummary();
    expect(summary.totalEvents).toBe(2);
    summary.bySeverity.additive = 999;
    expect(reporter.getSummary().bySeverity.additive).toBe(2);
  });
});
