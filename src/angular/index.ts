import {
  InjectionToken,
  computed,
  inject,
  makeEnvironmentProviders,
  signal,
  type EnvironmentProviders,
  type Signal,
} from '@angular/core';
import {
  createContractClient,
  type ContractClient,
  type ContractClientConfig,
  type ContractDriftEvent,
  type ContractFetchError,
  type ContractRequestOptions,
  type ContractResult,
  type EndpointContract,
} from '../index.js';

export const CONTRACT_FETCH_CLIENT = new InjectionToken<ContractClient>(
  '@adamblansett/typed-contract-fetch/client',
);

function isContractClient(
  value: ContractClient | ContractClientConfig,
): value is ContractClient {
  return (
    'request' in value &&
    typeof (value as ContractClient).request === 'function'
  );
}

export function provideContractFetch(
  clientOrConfig: ContractClient | ContractClientConfig = {},
): EnvironmentProviders {
  const client = isContractClient(clientOrConfig)
    ? clientOrConfig
    : createContractClient(clientOrConfig);

  return makeEnvironmentProviders([
    {
      provide: CONTRACT_FETCH_CLIENT,
      useValue: client,
    },
  ]);
}

export function injectContractClient(): ContractClient {
  return inject(CONTRACT_FETCH_CLIENT);
}

export interface ContractSignalResource<TResponse> {
  data: Signal<TResponse | undefined>;
  error: Signal<ContractFetchError | null>;
  drift: Signal<ContractDriftEvent | null>;
  loading: Signal<boolean>;
  hasError: Signal<boolean>;
  reload: () => Promise<ContractResult<TResponse>>;
}

export function createContractSignalResource<
  TResponse,
  TBody = unknown,
  TQuery extends Record<string, string | number | boolean | undefined> = Record<
    string,
    string | number | boolean | undefined
  >,
>(
  contract: EndpointContract<TResponse, TBody, TQuery>,
  options: ContractRequestOptions<TBody, TQuery> & {
    client?: ContractClient;
    autoLoad?: boolean;
  } = {},
): ContractSignalResource<TResponse> {
  const client = options.client ?? injectContractClient();
  const dataSig = signal<TResponse | undefined>(undefined);
  const errorSig = signal<ContractFetchError | null>(null);
  const driftSig = signal<ContractDriftEvent | null>(null);
  const loadingSig = signal<boolean>(false);

  const reload = async (): Promise<ContractResult<TResponse>> => {
    loadingSig.set(true);
    const res = await client.request(contract, options);
    if (res.ok) {
      dataSig.set(res.data);
      errorSig.set(null);
      driftSig.set(res.drift);
    } else {
      errorSig.set(res.error);
    }
    loadingSig.set(false);
    return res;
  };

  if (options.autoLoad ?? true) {
    void reload();
  }

  return {
    data: dataSig.asReadonly(),
    error: errorSig.asReadonly(),
    drift: driftSig.asReadonly(),
    loading: loadingSig.asReadonly(),
    hasError: computed(() => errorSig() !== null),
    reload,
  };
}

export interface AngularHttpClientLike {
  request(
    method: string,
    url: string,
    options?: {
      body?: unknown;
      headers?: Record<string, string>;
      observe?: 'response';
      responseType?: 'text';
    },
  ): {
    subscribe(observer: {
      next: (value: {
        status: number;
        body: string | null;
        headers?: { keys?: () => string[]; get?: (k: string) => string | null };
      }) => void;
      error: (err: unknown) => void;
    }): { unsubscribe(): void } | void;
  };
}

/**
 * Bridges an Angular HttpClient-compatible instance into a standard `fetch`
 * function for `createContractClient({ fetch: createHttpClientFetchAdapter(http) })`.
 */
export function createHttpClientFetchAdapter(
  http: AngularHttpClientLike,
): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headersRecord: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((val, key) => {
        headersRecord[key] = val;
      });
    }

    return new Promise<Response>((resolve, reject) => {
      const sub = http
        .request(method, url, {
          body: init?.body,
          headers: headersRecord,
          observe: 'response',
          responseType: 'text',
        })
        .subscribe({
          next: (res) => {
            const responseHeaders = new Headers();
            const keys = res.headers?.keys?.() ?? [];
            for (const key of keys) {
              const val = res.headers?.get?.(key);
              if (val !== null && val !== undefined) {
                responseHeaders.set(key, val);
              }
            }
            resolve(
              new Response(res.body ?? '', {
                status: res.status,
                headers: responseHeaders,
              }),
            );
          },
          error: (err) => {
            reject(err);
          },
        });

      if (init?.signal && sub && typeof sub.unsubscribe === 'function') {
        init.signal.addEventListener(
          'abort',
          () => {
            sub.unsubscribe();
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true },
        );
      }
    });
  };
}
