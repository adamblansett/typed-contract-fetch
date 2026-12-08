export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
}

export type StandardSchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardSchemaIssue> };

export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
    readonly types?: {
      readonly input: Input;
      readonly output: Output;
    };
  };
}

export interface ValidationIssue {
  path: string;
  message: string;
  expected?: string;
  received?: string;
}

export interface SchemaValidationOutcome<T> {
  ok: boolean;
  value?: T;
  issues: ValidationIssue[];
  unexpectedFields: string[];
}

export interface ContractSchema<T> extends StandardSchemaV1<T, T> {
  readonly _kind: string;
  readonly _optional?: boolean;
  parseWithDrift(
    value: unknown,
    path?: string,
  ): SchemaValidationOutcome<T>;
}

export type AnyContractSchema = ContractSchema<unknown> | StandardSchemaV1<unknown, unknown>;

export type InferContract<S> =
  S extends ContractSchema<infer T>
    ? T
    : S extends StandardSchemaV1<unknown, infer Out>
      ? Out
      : never;

type OptionalKeys<Shape extends Record<string, ContractSchema<unknown>>> = {
  [K in keyof Shape]: undefined extends InferContract<Shape[K]> ? K : never;
}[keyof Shape];

type RequiredKeys<Shape extends Record<string, ContractSchema<unknown>>> = Exclude<
  keyof Shape,
  OptionalKeys<Shape>
>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

export type InferObjectShape<Shape extends Record<string, ContractSchema<unknown>>> = Simplify<
  { [K in RequiredKeys<Shape>]: InferContract<Shape[K]> } & {
    [K in OptionalKeys<Shape>]?: Exclude<InferContract<Shape[K]>, undefined>;
  }
>;

function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function makeSchema<T>(
  kind: string,
  validator: (value: unknown, path: string) => SchemaValidationOutcome<T>,
  optionalFlag = false,
): ContractSchema<T> {
  return {
    _kind: kind,
    _optional: optionalFlag,
    parseWithDrift(value: unknown, path = '$'): SchemaValidationOutcome<T> {
      return validator(value, path);
    },
    '~standard': {
      version: 1,
      vendor: '@adamblansett/typed-contract-fetch',
      validate(value: unknown): StandardSchemaResult<T> {
        const res = validator(value, '$');
        if (res.ok) {
          return { value: res.value as T };
        }
        return {
          issues: res.issues.map((issue) => ({
            message: issue.message,
            path: issue.path === '$' ? [] : [issue.path],
          })),
        };
      },
    },
  };
}

function isBuiltinContractSchema<T>(
  schema: ContractSchema<T> | StandardSchemaV1<unknown, T>,
): schema is ContractSchema<T> {
  return (
    typeof schema === 'object' &&
    schema !== null &&
    'parseWithDrift' in schema &&
    typeof schema.parseWithDrift === 'function'
  );
}

function formatStandardPath(
  path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined,
): string {
  if (!path || path.length === 0) return '$';
  const parts = path.map((segment) =>
    typeof segment === 'object' && segment !== null && 'key' in segment
      ? String(segment.key)
      : String(segment),
  );
  return `$.${parts.join('.')}`;
}

export async function validateContractSchema<T>(
  schema: ContractSchema<T> | StandardSchemaV1<unknown, T>,
  value: unknown,
): Promise<SchemaValidationOutcome<T>> {
  if (isBuiltinContractSchema(schema)) {
    return schema.parseWithDrift(value, '$');
  }

  const stdResult = await schema['~standard'].validate(value);
  if (!stdResult.issues) {
    return {
      ok: true,
      value: stdResult.value,
      issues: [],
      unexpectedFields: [],
    };
  }

  return {
    ok: false,
    issues: stdResult.issues.map((issue) => ({
      path: formatStandardPath(issue.path),
      message: issue.message,
    })),
    unexpectedFields: [],
  };
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?)?$/;

function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE_REGEX.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return false;
  }

  if (match[4] !== undefined && match[5] !== undefined) {
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = match[6] !== undefined ? Number(match[6]) : 0;
    if (hour > 23 || minute > 59 || second > 59) {
      return false;
    }
    const tz = match[8];
    if (tz && tz !== 'Z') {
      const [tzH, tzM] = tz.slice(1).split(':').map(Number);
      if (tzH === undefined || tzM === undefined || tzH > 23 || tzM > 59) {
        return false;
      }
    }
  }

  return !Number.isNaN(Date.parse(value));
}

function stringRefinement(
  kind: string,
  expected: string,
  predicate: (value: string) => boolean,
): ContractSchema<string> {
  return makeSchema(kind, (value, path) => {
    if (typeof value !== 'string') {
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Expected ${expected} at ${path}, received ${describeType(value)}.`,
            expected,
            received: describeType(value),
          },
        ],
        unexpectedFields: [],
      };
    }
    if (!predicate(value)) {
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Expected ${expected} at ${path}, received invalid format (${JSON.stringify(value)}).`,
            expected,
            received: value,
          },
        ],
        unexpectedFields: [],
      };
    }
    return { ok: true, value, issues: [], unexpectedFields: [] };
  });
}

function numberRefinement(
  kind: string,
  expected: string,
  predicate: (value: number) => boolean,
): ContractSchema<number> {
  return makeSchema(kind, (value, path) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Expected ${expected} at ${path}, received ${describeType(value)}.`,
            expected,
            received: describeType(value),
          },
        ],
        unexpectedFields: [],
      };
    }
    if (!predicate(value)) {
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Expected ${expected} at ${path}, received ${String(value)}.`,
            expected,
            received: String(value),
          },
        ],
        unexpectedFields: [],
      };
    }
    return { ok: true, value, issues: [], unexpectedFields: [] };
  });
}

export const c = {
  string(): ContractSchema<string> {
    return makeSchema('string', (value, path) => {
      if (typeof value === 'string') {
        return { ok: true, value, issues: [], unexpectedFields: [] };
      }
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Expected string at ${path}, received ${describeType(value)}.`,
            expected: 'string',
            received: describeType(value),
          },
        ],
        unexpectedFields: [],
      };
    });
  },

  nonEmptyString(): ContractSchema<string> {
    return stringRefinement(
      'nonEmptyString',
      'non-empty string',
      (value) => value.trim().length > 0,
    );
  },

  email(): ContractSchema<string> {
    return stringRefinement('email', 'email string', (value) =>
      EMAIL_REGEX.test(value),
    );
  },

  uuid(): ContractSchema<string> {
    return stringRefinement('uuid', 'UUID string', (value) =>
      UUID_REGEX.test(value),
    );
  },

  isoDate(): ContractSchema<string> {
    return stringRefinement('isoDate', 'ISO-8601 date string', isValidIsoDate);
  },

  number(): ContractSchema<number> {
    return makeSchema('number', (value, path) => {
      if (typeof value === 'number' && Number.isFinite(value)) {
        return { ok: true, value, issues: [], unexpectedFields: [] };
      }
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Expected finite number at ${path}, received ${describeType(value)}.`,
            expected: 'number',
            received: describeType(value),
          },
        ],
        unexpectedFields: [],
      };
    });
  },

  int(): ContractSchema<number> {
    return numberRefinement('int', 'integer', (value) =>
      Number.isInteger(value),
    );
  },

  positive(): ContractSchema<number> {
    return numberRefinement('positive', 'positive number', (value) => value > 0);
  },

  boolean(): ContractSchema<boolean> {
    return makeSchema('boolean', (value, path) => {
      if (typeof value === 'boolean') {
        return { ok: true, value, issues: [], unexpectedFields: [] };
      }
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Expected boolean at ${path}, received ${describeType(value)}.`,
            expected: 'boolean',
            received: describeType(value),
          },
        ],
        unexpectedFields: [],
      };
    });
  },

  unknown(): ContractSchema<unknown> {
    return makeSchema('unknown', (value) => ({
      ok: true,
      value,
      issues: [],
      unexpectedFields: [],
    }));
  },

  literal<const T extends string | number | boolean>(
    expected: T,
  ): ContractSchema<T> {
    return makeSchema('literal', (value, path) => {
      if (value === expected) {
        return { ok: true, value: expected, issues: [], unexpectedFields: [] };
      }
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Expected literal ${JSON.stringify(expected)} at ${path}, received ${JSON.stringify(value)}.`,
            expected: JSON.stringify(expected),
            received: JSON.stringify(value),
          },
        ],
        unexpectedFields: [],
      };
    });
  },

  enum<const T extends readonly [string, ...string[]]>(
    values: T,
  ): ContractSchema<T[number]> {
    const allowed = new Set<string>(values);
    return makeSchema('enum', (value, path) => {
      if (typeof value === 'string' && allowed.has(value)) {
        return {
          ok: true,
          value: value as T[number],
          issues: [],
          unexpectedFields: [],
        };
      }
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Expected one of [${values.join(', ')}] at ${path}, received ${describeType(value)}.`,
            expected: values.join(' | '),
            received: String(value),
          },
        ],
        unexpectedFields: [],
      };
    });
  },

  optional<T>(inner: ContractSchema<T>): ContractSchema<T | undefined> {
    return makeSchema(
      'optional',
      (value, path) => {
        if (value === undefined) {
          return { ok: true, value: undefined, issues: [], unexpectedFields: [] };
        }
        return inner.parseWithDrift(value, path);
      },
      true,
    );
  },

  nullable<T>(inner: ContractSchema<T>): ContractSchema<T | null> {
    return makeSchema('nullable', (value, path) => {
      if (value === null) {
        return { ok: true, value: null, issues: [], unexpectedFields: [] };
      }
      return inner.parseWithDrift(value, path);
    });
  },

  array<T>(itemSchema: ContractSchema<T>): ContractSchema<T[]> {
    return makeSchema('array', (value, path) => {
      if (!Array.isArray(value)) {
        return {
          ok: false,
          issues: [
            {
              path,
              message: `Expected array at ${path}, received ${describeType(value)}.`,
              expected: 'array',
              received: describeType(value),
            },
          ],
          unexpectedFields: [],
        };
      }

      const items: T[] = [];
      const issues: ValidationIssue[] = [];
      const unexpectedFields: string[] = [];

      for (let i = 0; i < value.length; i += 1) {
        const res = itemSchema.parseWithDrift(value[i], `${path}[${i}]`);
        unexpectedFields.push(...res.unexpectedFields);
        if (res.ok) {
          items.push(res.value as T);
        } else {
          issues.push(...res.issues);
        }
      }

      if (issues.length > 0) {
        return { ok: false, issues, unexpectedFields };
      }
      return { ok: true, value: items, issues: [], unexpectedFields };
    });
  },

  object<Shape extends Record<string, ContractSchema<unknown>>>(
    shape: Shape,
  ): ContractSchema<InferObjectShape<Shape>> {
    return makeSchema('object', (value, path) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return {
          ok: false,
          issues: [
            {
              path,
              message: `Expected object at ${path}, received ${describeType(value)}.`,
              expected: 'object',
              received: describeType(value),
            },
          ],
          unexpectedFields: [],
        };
      }

      const record = value as Record<string, unknown>;
      const output: Record<string, unknown> = {};
      const issues: ValidationIssue[] = [];
      const unexpectedFields: string[] = [];

      for (const key of Object.keys(shape)) {
        const fieldSchema = shape[key]!;
        const hasOwn = Object.prototype.hasOwnProperty.call(record, key);
        const fieldValue = hasOwn ? record[key] : undefined;
        const fieldPath = `${path}.${key}`;
        const res = fieldSchema.parseWithDrift(fieldValue, fieldPath);
        unexpectedFields.push(...res.unexpectedFields);
        if (res.ok) {
          if (res.value !== undefined || hasOwn) {
            output[key] = res.value;
          }
        } else {
          issues.push(...res.issues);
        }
      }

      for (const extraKey of Object.keys(record)) {
        if (!Object.prototype.hasOwnProperty.call(shape, extraKey)) {
          unexpectedFields.push(`${path}.${extraKey}`);
          output[extraKey] = record[extraKey];
        }
      }

      if (issues.length > 0) {
        return { ok: false, issues, unexpectedFields };
      }

      return {
        ok: true,
        value: output as InferObjectShape<Shape>,
        issues: [],
        unexpectedFields,
      };
    });
  },

  record<V>(valueSchema: ContractSchema<V>): ContractSchema<Record<string, V>> {
    return makeSchema('record', (value, path) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return {
          ok: false,
          issues: [
            {
              path,
              message: `Expected record object at ${path}, received ${describeType(value)}.`,
              expected: 'object',
              received: describeType(value),
            },
          ],
          unexpectedFields: [],
        };
      }

      const input = value as Record<string, unknown>;
      const output: Record<string, V> = {};
      const issues: ValidationIssue[] = [];
      const unexpectedFields: string[] = [];

      for (const key of Object.keys(input)) {
        const res = valueSchema.parseWithDrift(input[key], `${path}.${key}`);
        unexpectedFields.push(...res.unexpectedFields);
        if (res.ok) {
          output[key] = res.value as V;
        } else {
          issues.push(...res.issues);
        }
      }

      if (issues.length > 0) {
        return { ok: false, issues, unexpectedFields };
      }
      return { ok: true, value: output, issues: [], unexpectedFields };
    });
  },

  union<Schemas extends readonly [ContractSchema<unknown>, ...ContractSchema<unknown>[]]>(
    schemas: Schemas,
  ): ContractSchema<InferContract<Schemas[number]>> {
    return makeSchema('union', (value, path) => {
      const collectedIssues: ValidationIssue[] = [];
      for (const option of schemas) {
        const res = option.parseWithDrift(value, path);
        if (res.ok) {
          return {
            ok: true,
            value: res.value as InferContract<Schemas[number]>,
            issues: [],
            unexpectedFields: res.unexpectedFields,
          };
        }
        collectedIssues.push(...res.issues);
      }
      return {
        ok: false,
        issues: [
          {
            path,
            message: `Value at ${path} did not match any union variant (${collectedIssues.map((i) => i.message).join('; ')}).`,
          },
        ],
        unexpectedFields: [],
      };
    });
  },
};
