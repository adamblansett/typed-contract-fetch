import { describe, expect, it } from 'vitest';
import {
  c,
  validateContractSchema,
  type StandardSchemaV1,
} from '../src/core/schema.js';

describe('schema builder & Standard Schema v1 compatibility', () => {
  it('validates objects, primitives, optionals, nullables, enums, and arrays', async () => {
    const UserSchema = c.object({
      id: c.number(),
      email: c.string(),
      role: c.enum(['admin', 'member']),
      bio: c.nullable(c.string()),
      nickname: c.optional(c.string()),
      tags: c.array(c.string()),
    });

    const outcome = await validateContractSchema(UserSchema, {
      id: 42,
      email: 'ada@example.com',
      role: 'admin',
      bio: null,
      tags: ['core', 'oss'],
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.issues).toHaveLength(0);
    expect(outcome.unexpectedFields).toHaveLength(0);
    expect(outcome.value).toEqual({
      id: 42,
      email: 'ada@example.com',
      role: 'admin',
      bio: null,
      tags: ['core', 'oss'],
    });
  });

  it('tracks nested unexpected keys as drift paths without failing parseWithDrift', () => {
    const OrderSchema = c.object({
      id: c.string(),
      items: c.array(
        c.object({
          sku: c.string(),
          qty: c.number(),
        }),
      ),
    });

    const outcome = OrderSchema.parseWithDrift({
      id: 'ord_1',
      legacyRegion: 'us-east',
      items: [{ sku: 'ABC', qty: 2, promoFlag: true }],
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.unexpectedFields).toEqual([
      '$.items[0].promoFlag',
      '$.legacyRegion',
    ]);
  });

  it('reports field-level validation issues on mismatched types', () => {
    const Schema = c.object({
      active: c.boolean(),
      meta: c.record(c.number()),
      kind: c.union([c.literal('fast'), c.literal('safe')]),
    });

    const outcome = Schema.parseWithDrift({
      active: 'yes',
      meta: { latency: '12ms' },
      kind: 'unknown',
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.issues.map((i) => i.path)).toEqual([
      '$.active',
      '$.meta.latency',
      '$.kind',
    ]);
  });

  it('exposes Standard Schema v1 (~standard) interface and accepts external Standard Schema validators', async () => {
    const builtin = c.object({ ok: c.boolean() });
    const stdOk = await builtin['~standard'].validate({ ok: true });
    expect(stdOk).toEqual({ value: { ok: true } });

    const externalStandardSchema: StandardSchemaV1<unknown, { count: number }> = {
      '~standard': {
        version: 1,
        vendor: 'external-validator',
        validate(value: unknown) {
          if (
            typeof value === 'object' &&
            value !== null &&
            'count' in value &&
            typeof (value as { count: unknown }).count === 'number'
          ) {
            return { value: { count: (value as { count: number }).count } };
          }
          return {
            issues: [{ message: 'Invalid count', path: ['count'] }],
          };
        },
      },
    };

    const pass = await validateContractSchema(externalStandardSchema, { count: 5 });
    expect(pass.ok).toBe(true);
    expect(pass.value).toEqual({ count: 5 });

    const fail = await validateContractSchema(externalStandardSchema, { count: 'bad' });
    expect(fail.ok).toBe(false);
    expect(fail.issues[0]?.path).toBe('$.count');
  });
});
