import {
  createContractClient,
  type ContractClientConfig,
  type ContractDriftEvent,
  type ContractFetchError,
  type ContractRequestOptions,
  type ContractResult,
  type EndpointContract,
} from '../index.js';

export interface NextFetchCacheConfig {
  revalidate?: number | false;
  tags?: string[];
}

export interface NextServerRequestOptions<TBody = unknown, TQuery = unknown>
  extends ContractRequestOptions<TBody, TQuery> {
  next?: NextFetchCacheConfig;
  cache?: RequestCache;
  enforceSerializationBoundary?: boolean;
}

export interface SerializationIssue {
  path: string;
  reason: string;
}

export interface SerializationCheckResult {
  serializable: boolean;
  issues: SerializationIssue[];
}

export interface ServerActionErrorPayload {
  code: ContractFetchError['kind'] | 'SERIALIZATION_BOUNDARY_ERROR';
  message: string;
  status?: number;
  fieldErrors?: Array<{ path: string; message: string }>;
}

export type ServerActionResult<T> =
  | {
      ok: true;
      data: T;
      drift: ContractDriftEvent | null;
    }
  | {
      ok: false;
      error: ServerActionErrorPayload;
    };

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Verifies that a value can safely cross the Next.js Server -> Client / Server Action boundary.
 */
export function checkSerializationBoundary(
  value: unknown,
  path = '$',
  seen = new WeakSet<object>(),
): SerializationCheckResult {
  const issues: SerializationIssue[] = [];

  const inspect = (val: unknown, curPath: string): void => {
    if (
      val === null ||
      val === undefined ||
      typeof val === 'string' ||
      typeof val === 'boolean'
    ) {
      return;
    }
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) {
        issues.push({
          path: curPath,
          reason: `Non-finite number (${String(val)}) is not JSON-serializable.`,
        });
      }
      return;
    }
    if (typeof val === 'bigint' || typeof val === 'symbol' || typeof val === 'function') {
      issues.push({
        path: curPath,
        reason: `Type "${typeof val}" cannot cross Next.js serialization boundary.`,
      });
      return;
    }

    if (typeof val === 'object') {
      if (seen.has(val)) {
        issues.push({
          path: curPath,
          reason: 'Circular object reference cannot be serialized.',
        });
        return;
      }
      seen.add(val);

      if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i += 1) {
          inspect(val[i], `${curPath}[${i}]`);
        }
        return;
      }

      if (val instanceof Date) {
        issues.push({
          path: curPath,
          reason: 'Date instance detected; prefer ISO-8601 string across JSON contracts.',
        });
        return;
      }

      if (!isPlainObject(val)) {
        issues.push({
          path: curPath,
          reason: `Non-plain class instance (${val.constructor?.name ?? 'Object'}) cannot be serialized cleanly.`,
        });
        return;
      }

      const obj = val as Record<string, unknown>;
      for (const key of Object.keys(obj)) {
        inspect(obj[key], `${curPath}.${key}`);
      }
    }
  };

  inspect(value, path);
  return {
    serializable: issues.length === 0,
    issues,
  };
}

export function mapContractErrorToActionError(
  error: ContractFetchError,
): ServerActionErrorPayload {
  switch (error.kind) {
    case 'SCHEMA_VALIDATION_ERROR':
      return {
        code: error.kind,
        message: error.message,
        status: error.status,
        fieldErrors: error.issues.map((i) => ({
          path: i.path,
          message: i.message,
        })),
      };
    case 'HTTP_STATUS_ERROR':
    case 'PARSE_ERROR':
    case 'CONTRACT_DRIFT_ERROR':
      return {
        code: error.kind,
        message: error.message,
        status: error.status,
      };
    case 'NETWORK_ERROR':
    case 'TIMEOUT_ERROR':
    case 'ABORTED_ERROR':
      return {
        code: error.kind,
        message: error.message,
      };
  }
}

export function toServerActionResult<T>(
  result: ContractResult<T>,
): ServerActionResult<T> {
  if (!result.ok) {
    return {
      ok: false,
      error: mapContractErrorToActionError(result.error),
    };
  }

  const check = checkSerializationBoundary(result.data);
  if (!check.serializable) {
    return {
      ok: false,
      error: {
        code: 'SERIALIZATION_BOUNDARY_ERROR',
        message: `Response data is not Next.js serializable: ${check.issues.map((i) => `${i.path}: ${i.reason}`).join('; ')}`,
      },
    };
  }

  return {
    ok: true,
    data: result.data,
    drift: result.drift,
  };
}

export interface NextServerContractClient {
  request<
    TResponse,
    TBody = unknown,
    TQuery extends Record<string, string | number | boolean | undefined> = Record<
      string,
      string | number | boolean | undefined
    >,
  >(
    contract: EndpointContract<TResponse, TBody, TQuery>,
    options?: NextServerRequestOptions<TBody, TQuery>,
  ): Promise<ContractResult<TResponse>>;
}

export function createServerContractFetch(
  config: ContractClientConfig & { defaultNext?: NextFetchCacheConfig } = {},
): NextServerContractClient {
  const baseClient = createContractClient(config);

  return {
    async request<
      TResponse,
      TBody = unknown,
      TQuery extends Record<string, string | number | boolean | undefined> = Record<
        string,
        string | number | boolean | undefined
      >,
    >(
      contract: EndpointContract<TResponse, TBody, TQuery>,
      options: NextServerRequestOptions<TBody, TQuery> = {},
    ): Promise<ContractResult<TResponse>> {
      const nextConfig = options.next ?? config.defaultNext;
      const fetchInitExtra: Record<string, unknown> = {
        ...(options.fetchInitExtra ?? {}),
      };
      if (nextConfig) {
        fetchInitExtra['next'] = nextConfig;
      }
      if (options.cache) {
        fetchInitExtra['cache'] = options.cache;
      }

      const result = await baseClient.request(contract, {
        ...options,
        fetchInitExtra,
      });

      if (result.ok && (options.enforceSerializationBoundary ?? true)) {
        const boundary = checkSerializationBoundary(result.data);
        if (!boundary.serializable) {
          return {
            ok: false,
            attempts: result.attempts,
            error: {
              kind: 'PARSE_ERROR',
              message: `Next.js serialization boundary check failed: ${boundary.issues.map((i) => `${i.path}: ${i.reason}`).join('; ')}`,
              endpoint: contract.path,
              method: contract.method,
              status: result.status,
            },
          };
        }
      }

      return result;
    },
  };
}
