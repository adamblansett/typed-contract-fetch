import {
  type ContractDriftEvent,
  type DriftListener,
  type DriftMode,
  buildDriftEvent,
  emitDriftTelemetry,
} from './drift.js';
import type { ContractFetchError, ContractResult } from './errors.js';
import {
  DEFAULT_RETRY_STATUSES,
  IDEMPOTENT_METHODS,
  type RetryPolicy,
  computeBackoffDelayMs,
  defaultSleep,
  parseRetryAfterMs,
} from './retry.js';
import {
  type ContractSchema,
  type StandardSchemaV1,
  validateContractSchema,
} from './schema.js';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';

export interface EndpointContract<
  TResponse,
  TBody = unknown,
  TQuery extends Record<string, string | number | boolean | undefined> = Record<
    string,
    string | number | boolean | undefined
  >,
  TMethod extends HttpMethod = HttpMethod,
> {
  method: TMethod;
  path: string;
  response: ContractSchema<TResponse> | StandardSchemaV1<unknown, TResponse>;
  body?: ContractSchema<TBody> | StandardSchemaV1<unknown, TBody>;
  query?: ContractSchema<TQuery> | StandardSchemaV1<unknown, TQuery>;
  expectedStatus?: number[];
  driftMode?: DriftMode;
  timeoutMs?: number;
  retry?: RetryPolicy;
}

export function defineContract<
  TResponse,
  TBody = unknown,
  TQuery extends Record<string, string | number | boolean | undefined> = Record<
    string,
    string | number | boolean | undefined
  >,
  TMethod extends HttpMethod = HttpMethod,
>(
  contract: EndpointContract<TResponse, TBody, TQuery, TMethod>,
): EndpointContract<TResponse, TBody, TQuery, TMethod> {
  return contract;
}

export type ExtendedRequestInit = RequestInit & Record<string, unknown>;

export interface ContractRequestOptions<TBody = unknown, TQuery = unknown> {
  params?: Record<string, string | number>;
  query?: TQuery;
  body?: TBody;
  headers?: HeadersInit;
  signal?: AbortSignal;
  timeoutMs?: number;
  driftMode?: DriftMode;
  retry?: RetryPolicy;
  dedupe?: boolean;
  fetchInitExtra?: Record<string, unknown>;
}

export interface ContractRequestHookContext {
  endpoint: string;
  method: HttpMethod;
  url: string;
  timestamp: string;
}

export interface ContractResponseHookContext {
  endpoint: string;
  method: HttpMethod;
  url: string;
  status: number;
  attempts: number;
  durationMs: number;
  drift: ContractDriftEvent | null;
  headers: Headers;
}

export interface ContractErrorHookContext {
  endpoint: string;
  method: HttpMethod;
  url: string;
  attempts: number;
  durationMs: number;
  status?: number;
}

export interface ContractClientConfig {
  baseUrl?: string;
  fetch?: typeof fetch;
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>);
  driftMode?: DriftMode;
  onDrift?: DriftListener;
  onRequest?: (ctx: ContractRequestHookContext) => void;
  onResponse?: (ctx: ContractResponseHookContext) => void;
  onError?: (error: ContractFetchError, ctx: ContractErrorHookContext) => void;
  timeoutMs?: number;
  retry?: RetryPolicy;
  dedupeInFlight?: boolean;
}

export interface ContractClient {
  request<TResponse, TBody = unknown, TQuery extends Record<string, string | number | boolean | undefined> = Record<string, string | number | boolean | undefined>>(
    contract: EndpointContract<TResponse, TBody, TQuery>,
    options?: ContractRequestOptions<TBody, TQuery>,
  ): Promise<ContractResult<TResponse>>;
  get<TResponse, TBody = unknown, TQuery extends Record<string, string | number | boolean | undefined> = Record<string, string | number | boolean | undefined>>(
    contract: EndpointContract<TResponse, TBody, TQuery, 'GET'>,
    options?: ContractRequestOptions<TBody, TQuery>,
  ): Promise<ContractResult<TResponse>>;
  post<TResponse, TBody = unknown, TQuery extends Record<string, string | number | boolean | undefined> = Record<string, string | number | boolean | undefined>>(
    contract: EndpointContract<TResponse, TBody, TQuery, 'POST'>,
    options?: ContractRequestOptions<TBody, TQuery>,
  ): Promise<ContractResult<TResponse>>;
  put<TResponse, TBody = unknown, TQuery extends Record<string, string | number | boolean | undefined> = Record<string, string | number | boolean | undefined>>(
    contract: EndpointContract<TResponse, TBody, TQuery, 'PUT'>,
    options?: ContractRequestOptions<TBody, TQuery>,
  ): Promise<ContractResult<TResponse>>;
  patch<TResponse, TBody = unknown, TQuery extends Record<string, string | number | boolean | undefined> = Record<string, string | number | boolean | undefined>>(
    contract: EndpointContract<TResponse, TBody, TQuery, 'PATCH'>,
    options?: ContractRequestOptions<TBody, TQuery>,
  ): Promise<ContractResult<TResponse>>;
  delete<TResponse, TBody = unknown, TQuery extends Record<string, string | number | boolean | undefined> = Record<string, string | number | boolean | undefined>>(
    contract: EndpointContract<TResponse, TBody, TQuery, 'DELETE'>,
    options?: ContractRequestOptions<TBody, TQuery>,
  ): Promise<ContractResult<TResponse>>;
}

function interpolatePath(
  pathTemplate: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return pathTemplate;
  return pathTemplate.replace(/:([A-Za-z0-9_]+)/g, (_, key: string) => {
    const val = params[key];
    return val !== undefined ? encodeURIComponent(String(val)) : `:${key}`;
  });
}

function buildRequestUrl(
  baseUrl: string | undefined,
  pathTemplate: string,
  params?: Record<string, string | number>,
  query?: Record<string, unknown>,
): string {
  const path = interpolatePath(pathTemplate, params);
  const combined = baseUrl
    ? `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
    : path;

  if (!query) return combined;
  const search = new URLSearchParams();
  for (const key of Object.keys(query).sort()) {
    const val = query[key];
    if (val !== undefined && val !== null) {
      search.set(key, String(val));
    }
  }
  const qs = search.toString();
  if (!qs) return combined;
  return combined.includes('?') ? `${combined}&${qs}` : `${combined}?${qs}`;
}

function safeCallHook<TArgs extends unknown[]>(
  hook: ((...args: TArgs) => void) | undefined,
  ...args: TArgs
): void {
  if (!hook) return;
  try {
    const maybePromise = hook(...args) as unknown;
    if (
      maybePromise !== null &&
      typeof maybePromise === 'object' &&
      'catch' in maybePromise &&
      typeof (maybePromise as { catch: unknown }).catch === 'function'
    ) {
      (maybePromise as Promise<unknown>).catch(() => {
        // Lifecycle hooks must never break application requests.
      });
    }
  } catch {
    // Lifecycle hooks must never break application requests.
  }
}

export function createContractClient(
  config: ContractClientConfig = {},
): ContractClient {
  const fetchImpl = config.fetch ?? globalThis.fetch;
  const inFlight = new Map<string, Promise<ContractResult<unknown>>>();

  const execute = async <
    TResponse,
    TBody,
    TQuery extends Record<string, string | number | boolean | undefined>,
  >(
    contract: EndpointContract<TResponse, TBody, TQuery>,
    options: ContractRequestOptions<TBody, TQuery>,
  ): Promise<ContractResult<TResponse>> => {
    const startedAt = Date.now();
    const url = buildRequestUrl(
      config.baseUrl,
      contract.path,
      options.params,
      options.query as Record<string, unknown> | undefined,
    );

    const fail = (
      error: ContractFetchError,
      attempts: number,
      status?: number,
    ): ContractResult<TResponse> => {
      safeCallHook(config.onError, error, {
        endpoint: contract.path,
        method: contract.method,
        url,
        attempts,
        durationMs: Math.max(0, Date.now() - startedAt),
        ...(status !== undefined ? { status } : {}),
      });
      return { ok: false, error, attempts };
    };

    safeCallHook(config.onRequest, {
      endpoint: contract.path,
      method: contract.method,
      url,
      timestamp: new Date(startedAt).toISOString(),
    });

    const driftMode: DriftMode =
      options.driftMode ?? contract.driftMode ?? config.driftMode ?? 'warn-drift';
    const timeoutMs =
      options.timeoutMs ?? contract.timeoutMs ?? config.timeoutMs ?? 10_000;
    const retryPolicy: RetryPolicy = {
      ...config.retry,
      ...contract.retry,
      ...options.retry,
    };
    const maxRetries = retryPolicy.maxRetries ?? 0;
    const retryStatuses = new Set(
      retryPolicy.retryOnStatuses ?? DEFAULT_RETRY_STATUSES,
    );
    const canRetryMethod =
      IDEMPOTENT_METHODS.has(contract.method) ||
      Boolean(retryPolicy.retryNonIdempotent);
    const sleep = retryPolicy.sleep ?? defaultSleep;
    const expectedStatuses = contract.expectedStatus ?? [200, 201, 202, 204];

    if (contract.body && options.body !== undefined) {
      const bodyValidation = await validateContractSchema(
        contract.body,
        options.body,
      );
      if (!bodyValidation.ok) {
        return fail(
          {
            kind: 'SCHEMA_VALIDATION_ERROR',
            message: `Request body failed contract validation for ${contract.method} ${contract.path}.`,
            endpoint: contract.path,
            method: contract.method,
            status: 0,
            issues: bodyValidation.issues,
          },
          0,
          0,
        );
      }
    }

    const baseHeaders =
      typeof config.headers === 'function'
        ? await config.headers()
        : config.headers;

    const mergedHeaders = new Headers(baseHeaders);
    if (options.headers) {
      new Headers(options.headers).forEach((val, key) => {
        mergedHeaders.set(key, val);
      });
    }
    if (options.body !== undefined && !mergedHeaders.has('content-type')) {
      mergedHeaders.set('content-type', 'application/json');
    }

    let attempts = 0;

    while (true) {
      attempts += 1;
      const controller = new AbortController();
      let timedOut = false;

      const onExternalAbort = (): void => {
        controller.abort();
      };
      if (options.signal) {
        if (options.signal.aborted) {
          return fail(
            {
              kind: 'ABORTED_ERROR',
              message: `Request aborted before execution: ${contract.method} ${contract.path}`,
              endpoint: contract.path,
              method: contract.method,
            },
            attempts,
          );
        }
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
      }

      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              controller.abort();
            }, timeoutMs)
          : undefined;

      try {
        const init: ExtendedRequestInit = {
          ...(options.fetchInitExtra ?? {}),
          method: contract.method,
          headers: mergedHeaders,
          signal: controller.signal,
          body:
            options.body !== undefined
              ? JSON.stringify(options.body)
              : undefined,
        };

        const response = await fetchImpl(url, init);
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener('abort', onExternalAbort);

        if (!expectedStatuses.includes(response.status)) {
          if (
            attempts <= maxRetries &&
            canRetryMethod &&
            retryStatuses.has(response.status)
          ) {
            const retryAfter = parseRetryAfterMs(
              response.headers.get('retry-after'),
            );
            const delay =
              retryAfter ?? computeBackoffDelayMs(attempts - 1, retryPolicy);
            await sleep(delay);
            continue;
          }

          let errorBody: unknown;
          try {
            const text = await response.text();
            errorBody = text ? (JSON.parse(text) as unknown) : undefined;
          } catch {
            errorBody = undefined;
          }

          return fail(
            {
              kind: 'HTTP_STATUS_ERROR',
              message: `Unexpected HTTP ${response.status} from ${contract.method} ${contract.path}.`,
              endpoint: contract.path,
              method: contract.method,
              status: response.status,
              expectedStatuses,
              body: errorBody,
            },
            attempts,
            response.status,
          );
        }

        let parsedBody: unknown = undefined;
        if (response.status !== 204 && contract.method !== 'HEAD') {
          const rawText = await response.text();
          if (rawText.trim().length > 0) {
            try {
              parsedBody = JSON.parse(rawText) as unknown;
            } catch {
              return fail(
                {
                  kind: 'PARSE_ERROR',
                  message: `Invalid JSON response from ${contract.method} ${contract.path}.`,
                  endpoint: contract.path,
                  method: contract.method,
                  status: response.status,
                  rawText: rawText.slice(0, 500),
                },
                attempts,
                response.status,
              );
            }
          }
        }

        const validation = await validateContractSchema(
          contract.response,
          parsedBody,
        );

        const driftEvent = buildDriftEvent({
          endpoint: contract.path,
          method: contract.method,
          status: response.status,
          unexpectedFields: validation.unexpectedFields,
          issues: validation.issues,
        });

        emitDriftTelemetry(config.onDrift, driftEvent);

        if (!validation.ok) {
          return fail(
            {
              kind: 'SCHEMA_VALIDATION_ERROR',
              message: `Response failed contract validation for ${contract.method} ${contract.path}.`,
              endpoint: contract.path,
              method: contract.method,
              status: response.status,
              issues: validation.issues,
            },
            attempts,
            response.status,
          );
        }

        if (
          driftMode === 'strict' &&
          driftEvent &&
          driftEvent.unexpectedFields.length > 0
        ) {
          return fail(
            {
              kind: 'CONTRACT_DRIFT_ERROR',
              message: `Strict drift mode rejected unexpected fields [${driftEvent.unexpectedFields.join(', ')}] on ${contract.method} ${contract.path}.`,
              endpoint: contract.path,
              method: contract.method,
              status: response.status,
              drift: driftEvent,
            },
            attempts,
            response.status,
          );
        }

        safeCallHook(config.onResponse, {
          endpoint: contract.path,
          method: contract.method,
          url,
          status: response.status,
          attempts,
          durationMs: Math.max(0, Date.now() - startedAt),
          drift: driftEvent,
          headers: response.headers,
        });

        return {
          ok: true,
          data: validation.value as TResponse,
          status: response.status,
          headers: response.headers,
          drift: driftEvent,
          attempts,
        };
      } catch (err) {
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener('abort', onExternalAbort);

        if (timedOut) {
          if (attempts <= maxRetries && canRetryMethod) {
            await sleep(computeBackoffDelayMs(attempts - 1, retryPolicy));
            continue;
          }
          return fail(
            {
              kind: 'TIMEOUT_ERROR',
              message: `Request timed out after ${timeoutMs}ms: ${contract.method} ${contract.path}`,
              endpoint: contract.path,
              method: contract.method,
              timeoutMs,
            },
            attempts,
          );
        }

        if (options.signal?.aborted) {
          return fail(
            {
              kind: 'ABORTED_ERROR',
              message: `Request aborted: ${contract.method} ${contract.path}`,
              endpoint: contract.path,
              method: contract.method,
            },
            attempts,
          );
        }

        if (attempts <= maxRetries && canRetryMethod) {
          await sleep(computeBackoffDelayMs(attempts - 1, retryPolicy));
          continue;
        }

        return fail(
          {
            kind: 'NETWORK_ERROR',
            message:
              err instanceof Error
                ? err.message
                : `Network error calling ${contract.method} ${contract.path}`,
            endpoint: contract.path,
            method: contract.method,
            cause: err,
          },
          attempts,
        );
      }
    }
  };

  const request = async <
    TResponse,
    TBody = unknown,
    TQuery extends Record<string, string | number | boolean | undefined> = Record<
      string,
      string | number | boolean | undefined
    >,
  >(
    contract: EndpointContract<TResponse, TBody, TQuery>,
    options: ContractRequestOptions<TBody, TQuery> = {},
  ): Promise<ContractResult<TResponse>> => {
    const shouldDedupe =
      (options.dedupe ?? config.dedupeInFlight ?? true) &&
      (contract.method === 'GET' || contract.method === 'HEAD') &&
      !options.signal;

    if (!shouldDedupe) {
      return execute(contract, options);
    }

    const url = buildRequestUrl(
      config.baseUrl,
      contract.path,
      options.params,
      options.query as Record<string, unknown> | undefined,
    );
    const dedupeKey = `${contract.method}:${url}`;
    const existing = inFlight.get(dedupeKey);
    if (existing) {
      return existing as Promise<ContractResult<TResponse>>;
    }

    const promise = execute(contract, options).finally(() => {
      inFlight.delete(dedupeKey);
    });
    inFlight.set(dedupeKey, promise as Promise<ContractResult<unknown>>);
    return promise;
  };

  const requestWithMethod = <
    TMethod extends HttpMethod,
    TResponse,
    TBody = unknown,
    TQuery extends Record<string, string | number | boolean | undefined> = Record<
      string,
      string | number | boolean | undefined
    >,
  >(
    expectedMethod: TMethod,
    contract: EndpointContract<TResponse, TBody, TQuery, TMethod>,
    options: ContractRequestOptions<TBody, TQuery> = {},
  ): Promise<ContractResult<TResponse>> => {
    if (contract.method !== expectedMethod) {
      return Promise.reject(
        new Error(
          `Contract method mismatch: client.${expectedMethod.toLowerCase()}() requires a ${expectedMethod} contract, but received ${contract.method} for ${contract.path}.`,
        ),
      );
    }
    return request(contract, options);
  };

  return {
    request,
    get(contract, options) {
      return requestWithMethod('GET', contract, options);
    },
    post(contract, options) {
      return requestWithMethod('POST', contract, options);
    },
    put(contract, options) {
      return requestWithMethod('PUT', contract, options);
    },
    patch(contract, options) {
      return requestWithMethod('PATCH', contract, options);
    },
    delete(contract, options) {
      return requestWithMethod('DELETE', contract, options);
    },
  };
}
