import {
  inject,
  onScopeDispose,
  provide,
  ref,
  watch,
  type InjectionKey,
  type Ref,
} from 'vue';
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

export const CONTRACT_FETCH_KEY: InjectionKey<ContractClient> = Symbol(
  '@adamblansett/typed-contract-fetch',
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
): ContractClient {
  const client = isContractClient(clientOrConfig)
    ? clientOrConfig
    : createContractClient(clientOrConfig);

  provide(CONTRACT_FETCH_KEY, client);
  return client;
}

export function injectContractFetch(): ContractClient {
  const client = inject(CONTRACT_FETCH_KEY, null);
  if (!client) {
    throw new Error(
      'injectContractFetch must be called inside a component tree where provideContractFetch was registered.',
    );
  }
  return client;
}

export interface UseVueContractQueryOptions<
  TBody = unknown,
  TQuery extends Record<string, string | number | boolean | undefined> = Record<
    string,
    string | number | boolean | undefined
  >,
> extends ContractRequestOptions<TBody, TQuery> {
  immediate?: boolean;
  client?: ContractClient;
}

export interface UseVueContractQueryState<TResponse> {
  data: Ref<TResponse | undefined>;
  error: Ref<ContractFetchError | null>;
  drift: Ref<ContractDriftEvent | null>;
  isLoading: Ref<boolean>;
  execute: () => Promise<ContractResult<TResponse>>;
}

export function useContractQuery<
  TResponse,
  TBody = unknown,
  TQuery extends Record<string, string | number | boolean | undefined> = Record<
    string,
    string | number | boolean | undefined
  >,
>(
  contract: EndpointContract<TResponse, TBody, TQuery>,
  options: UseVueContractQueryOptions<TBody, TQuery> | (() => UseVueContractQueryOptions<TBody, TQuery>) = {},
): UseVueContractQueryState<TResponse> {
  const resolvedInitial = typeof options === 'function' ? options() : options;
  const injected = inject(CONTRACT_FETCH_KEY, null);
  const client = resolvedInitial.client ?? injected;
  if (!client) {
    throw new Error(
      'useContractQuery requires provideContractFetch() or options.client.',
    );
  }

  const data = ref<TResponse | undefined>(undefined) as Ref<TResponse | undefined>;
  const error = ref<ContractFetchError | null>(null);
  const drift = ref<ContractDriftEvent | null>(null);
  const isLoading = ref<boolean>(false);

  let disposed = false;
  onScopeDispose(() => {
    disposed = true;
  });

  const execute = async (): Promise<ContractResult<TResponse>> => {
    const opts = typeof options === 'function' ? options() : options;
    isLoading.value = true;
    const res = await client.request(contract, opts);
    if (!disposed) {
      if (res.ok) {
        data.value = res.data;
        error.value = null;
        drift.value = res.drift;
      } else {
        error.value = res.error;
      }
      isLoading.value = false;
    }
    return res;
  };

  if (typeof options === 'function') {
    watch(
      () => JSON.stringify(options()),
      () => {
        if (options().immediate ?? true) {
          void execute();
        }
      },
      { immediate: resolvedInitial.immediate ?? true },
    );
  } else if (resolvedInitial.immediate ?? true) {
    void execute();
  }

  return { data, error, drift, isLoading, execute };
}

export interface UseVueContractMutationState<TResponse, TBody, TQuery> {
  mutate: (
    options?: ContractRequestOptions<TBody, TQuery>,
  ) => Promise<ContractResult<TResponse>>;
  data: Ref<TResponse | undefined>;
  error: Ref<ContractFetchError | null>;
  drift: Ref<ContractDriftEvent | null>;
  isLoading: Ref<boolean>;
}

export function useContractMutation<
  TResponse,
  TBody = unknown,
  TQuery extends Record<string, string | number | boolean | undefined> = Record<
    string,
    string | number | boolean | undefined
  >,
>(
  contract: EndpointContract<TResponse, TBody, TQuery>,
  overrideClient?: ContractClient,
): UseVueContractMutationState<TResponse, TBody, TQuery> {
  const injected = inject(CONTRACT_FETCH_KEY, null);
  const client = overrideClient ?? injected;
  if (!client) {
    throw new Error(
      'useContractMutation requires provideContractFetch() or an explicit client.',
    );
  }

  const data = ref<TResponse | undefined>(undefined) as Ref<TResponse | undefined>;
  const error = ref<ContractFetchError | null>(null);
  const drift = ref<ContractDriftEvent | null>(null);
  const isLoading = ref<boolean>(false);

  const mutate = async (
    options: ContractRequestOptions<TBody, TQuery> = {},
  ): Promise<ContractResult<TResponse>> => {
    isLoading.value = true;
    const res = await client.request(contract, options);
    if (res.ok) {
      data.value = res.data;
      error.value = null;
      drift.value = res.drift;
    } else {
      error.value = res.error;
    }
    isLoading.value = false;
    return res;
  };

  return { mutate, data, error, drift, isLoading };
}
