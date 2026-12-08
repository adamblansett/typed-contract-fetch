import {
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
> {
  method: HttpMethod;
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
>(
  contract: EndpointContract<TResponse, TBody, TQuery>,
): EndpointContract<TResponse, TBody, TQuery> {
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

export interface ContractClientConfig {
  baseUrl?: string;
  fetch?: typeof fetch;
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>);
  driftMode?: DriftMode;
  onDrift?: DriftListener;
  timeoutMs?: number;
  retry?: RetryPolicy;
  dedupeInFlight?: boolean;
}

export interface ContractClient {
  request<TResponse, TBody = unknown, TQuery extends Record<string, string | number | boolean | undefined> = Record<string, string | number | boolean | undefined>>(
    contract: EndpointContract<TResponse, TBody, TQuery>,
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
    const url = buildRequestUrl(
      config.baseUrl,
      contract.path,
      options.params,
      options.query as Record<string, unknown> | undefined,
    );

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
        return {
          ok: false,
          attempts: 0,
          error: {
            kind: 'SCHEMA_VALIDATION_ERROR',
            message: `Request body failed contract validation for ${contract.method} ${contract.path}.`,
            endpoint: contract.path,
            method: contract.method,
            status: 0,
            issues: bodyValidation.issues,
          },
        };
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
          return {
            ok: false,
            attempts,
            error: {
              kind: 'ABORTED_ERROR',
              message: `Request aborted before execution: ${contract.method} ${contract.path}`,
              endpoint: contract.path,
              method: contract.method,
            },
          };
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

          const error: ContractFetchError = {
            kind: 'HTTP_STATUS_ERROR',
            message: `Unexpected HTTP ${response.status} from ${contract.method} ${contract.path}.`,
            endpoint: contract.path,
            method: contract.method,
            status: response.status,
            expectedStatuses,
            body: errorBody,
          };
          return { ok: false, error, attempts };
        }

        let parsedBody: unknown = undefined;
        if (response.status !== 204 && contract.method !== 'HEAD') {
          const rawText = await response.text();
          if (rawText.trim().length > 0) {
            try {
              parsedBody = JSON.parse(rawText) as unknown;
            } catch {
              return {
                ok: false,
                attempts,
                error: {
                  kind: 'PARSE_ERROR',
                  message: `Invalid JSON response from ${contract.method} ${contract.path}.`,
                  endpoint: contract.path,
                  method: contract.method,
                  status: response.status,
                  rawText: rawText.slice(0, 500),
                },
              };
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
          return {
            ok: false,
            attempts,
            error: {
              kind: 'SCHEMA_VALIDATION_ERROR',
              message: `Response failed contract validation for ${contract.method} ${contract.path}.`,
              endpoint: contract.path,
              method: contract.method,
              status: response.status,
              issues: validation.issues,
            },
          };
        }

        if (
          driftMode === 'strict' &&
          driftEvent &&
          driftEvent.unexpectedFields.length > 0
        ) {
          return {
            ok: false,
            attempts,
            error: {
              kind: 'CONTRACT_DRIFT_ERROR',
              message: `Strict drift mode rejected unexpected fields [${driftEvent.unexpectedFields.join(', ')}] on ${contract.method} ${contract.path}.`,
              endpoint: contract.path,
              method: contract.method,
              status: response.status,
              drift: driftEvent,
            },
          };
        }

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
          return {
            ok: false,
            attempts,
            error: {
              kind: 'TIMEOUT_ERROR',
              message: `Request timed out after ${timeoutMs}ms: ${contract.method} ${contract.path}`,
              endpoint: contract.path,
              method: contract.method,
              timeoutMs,
            },
          };
        }

        if (options.signal?.aborted) {
          return {
            ok: false,
            attempts,
            error: {
              kind: 'ABORTED_ERROR',
              message: `Request aborted: ${contract.method} ${contract.path}`,
              endpoint: contract.path,
              method: contract.method,
            },
          };
        }

        if (attempts <= maxRetries && canRetryMethod) {
          await sleep(computeBackoffDelayMs(attempts - 1, retryPolicy));
          continue;
        }

        return {
          ok: false,
          attempts,
          error: {
            kind: 'NETWORK_ERROR',
            message:
              err instanceof Error
                ? err.message
                : `Network error calling ${contract.method} ${contract.path}`,
            endpoint: contract.path,
            method: contract.method,
            cause: err,
          },
        };
      }
    }
  };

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
      options: ContractRequestOptions<TBody, TQuery> = {},
    ): Promise<ContractResult<TResponse>> {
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
    },
  };
}
