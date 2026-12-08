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

  it('validates c.nonEmptyString() and rejects empty, whitespace-only, or non-string values', () => {
    const schema = c.nonEmptyString();
    expect(schema.parseWithDrift('Ada').ok).toBe(true);
    expect(schema.parseWithDrift('  Ada  ').value).toBe('  Ada  ');
    expect(schema.parseWithDrift('').ok).toBe(false);
    expect(schema.parseWithDrift('   \t\n ').ok).toBe(false);
    expect(schema.parseWithDrift(123).ok).toBe(false);
  });

  it('validates c.email() formats and rejects invalid email strings', () => {
    const schema = c.email();
    expect(schema.parseWithDrift('ada@example.com').ok).toBe(true);
    expect(schema.parseWithDrift('ada+oss@sub.domain.co.uk').ok).toBe(true);
    expect(schema.parseWithDrift('not-an-email').ok).toBe(false);
    expect(schema.parseWithDrift('@example.com').ok).toBe(false);
    expect(schema.parseWithDrift('ada@localhost').ok).toBe(false);
    expect(schema.parseWithDrift('ada @example.com').ok).toBe(false);
    expect(schema.parseWithDrift(null).ok).toBe(false);
  });

  it('validates c.uuid() formats case-insensitively and rejects malformed UUIDs', () => {
    const schema = c.uuid();
    expect(schema.parseWithDrift('550e8400-e29b-41d4-a716-446655440000').ok).toBe(true);
    expect(schema.parseWithDrift('550E8400-E29B-41D4-A716-446655440000').ok).toBe(true);
    expect(schema.parseWithDrift('00000000-0000-0000-0000-000000000000').ok).toBe(true);
    expect(schema.parseWithDrift('550e8400e29b41d4a716446655440000').ok).toBe(false);
    expect(schema.parseWithDrift('gggggggg-gggg-gggg-gggg-gggggggggggg').ok).toBe(false);
    expect(schema.parseWithDrift('not-a-uuid').ok).toBe(false);
    expect(schema.parseWithDrift(42).ok).toBe(false);
  });

  it('validates c.isoDate() dates and timestamps while rejecting invalid calendar dates', () => {
    const schema = c.isoDate();
    expect(schema.parseWithDrift('2026-12-08').ok).toBe(true);
    expect(schema.parseWithDrift('2026-12-08T19:19:18Z').ok).toBe(true);
    expect(schema.parseWithDrift('2026-12-08T19:19:18.123Z').ok).toBe(true);
    expect(schema.parseWithDrift('2026-12-08T19:19:18+05:30').ok).toBe(true);
    expect(schema.parseWithDrift('2026-02-30').ok).toBe(false);
    expect(schema.parseWithDrift('2026-13-01T00:00:00Z').ok).toBe(false);
    expect(schema.parseWithDrift('2026-12-08T25:00:00Z').ok).toBe(false);
    expect(schema.parseWithDrift('12/08/2026').ok).toBe(false);
    expect(schema.parseWithDrift(1700000000).ok).toBe(false);
  });

  it('validates c.int() and rejects floats, NaN, Infinity, and non-numbers', () => {
    const schema = c.int();
    expect(schema.parseWithDrift(0).ok).toBe(true);
    expect(schema.parseWithDrift(42).ok).toBe(true);
    expect(schema.parseWithDrift(-7).ok).toBe(true);
    expect(schema.parseWithDrift(3.14).ok).toBe(false);
    expect(schema.parseWithDrift(Number.NaN).ok).toBe(false);
    expect(schema.parseWithDrift(Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(schema.parseWithDrift('42').ok).toBe(false);
  });

  it('validates c.positive() and rejects zero, negative, non-finite, and non-number values', () => {
    const schema = c.positive();
    expect(schema.parseWithDrift(1).ok).toBe(true);
    expect(schema.parseWithDrift(0.25).ok).toBe(true);
    expect(schema.parseWithDrift(0).ok).toBe(false);
    expect(schema.parseWithDrift(-5).ok).toBe(false);
    expect(schema.parseWithDrift(Number.NaN).ok).toBe(false);
    expect(schema.parseWithDrift(Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(schema.parseWithDrift('1').ok).toBe(false);
  });

  it('composes new refinements inside nested objects, optionals, arrays, and Standard Schema', async () => {
    const AccountSchema = c.object({
      id: c.uuid(),
      email: c.email(),
      displayName: c.nonEmptyString(),
      createdAt: c.isoDate(),
      seats: c.int(),
      creditBalance: c.positive(),
      backupEmail: c.optional(c.email()),
    });

    const validOutcome = await validateContractSchema(AccountSchema, {
      id: '550e8400-e29b-41d4-a716-446655440000',
      email: 'team@example.com',
      displayName: 'Core Team',
      createdAt: '2026-12-08T10:00:00Z',
      seats: 5,
      creditBalance: 19.99,
    });
    expect(validOutcome.ok).toBe(true);

    const stdFail = await AccountSchema['~standard'].validate({
      id: 'bad-id',
      email: 'bad-email',
      displayName: '   ',
      createdAt: '2026-02-30',
      seats: 1.5,
      creditBalance: 0,
    });
    expect('issues' in stdFail && stdFail.issues?.length).toBe(6);
  });
});
