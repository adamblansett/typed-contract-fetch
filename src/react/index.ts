import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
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

const ContractFetchContext = createContext<ContractClient | null>(null);

export interface ContractFetchProviderProps {
  client?: ContractClient;
  config?: ContractClientConfig;
  children?: ReactNode;
}

export function ContractFetchProvider(props: ContractFetchProviderProps) {
  const client = useMemo(
    () => props.client ?? createContractClient(props.config),
    [props.client, props.config],
  );

  return createElement(
    ContractFetchContext.Provider,
    { value: client },
    props.children,
  );
}

export function useContractClient(): ContractClient {
  const client = useContext(ContractFetchContext);
  if (!client) {
    throw new Error(
      'useContractClient must be used inside a <ContractFetchProvider>.',
    );
  }
  return client;
}

export interface UseContractQueryOptions<
  TBody = unknown,
  TQuery extends Record<string, string | number | boolean | undefined> = Record<
    string,
    string | number | boolean | undefined
  >,
> extends ContractRequestOptions<TBody, TQuery> {
  enabled?: boolean;
  client?: ContractClient;
}

export interface UseContractQueryState<TResponse> {
  data: TResponse | undefined;
  error: ContractFetchError | null;
  drift: ContractDriftEvent | null;
  isLoading: boolean;
  isError: boolean;
  refetch: () => Promise<ContractResult<TResponse>>;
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
  options: UseContractQueryOptions<TBody, TQuery> = {},
): UseContractQueryState<TResponse> {
  const contextClient = useContext(ContractFetchContext);
  const client = options.client ?? contextClient;
  if (!client) {
    throw new Error(
      'useContractQuery requires a <ContractFetchProvider> or options.client.',
    );
  }

  const enabled = options.enabled ?? true;
  const serializedKey = JSON.stringify({
    method: contract.method,
    path: contract.path,
    params: options.params ?? null,
    query: options.query ?? null,
  });

  const [data, setData] = useState<TResponse | undefined>(undefined);
  const [error, setError] = useState<ContractFetchError | null>(null);
  const [drift, setDrift] = useState<ContractDriftEvent | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(enabled);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const contractRef = useRef(contract);
  contractRef.current = contract;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const execute = useCallback(async (): Promise<ContractResult<TResponse>> => {
    setIsLoading(true);
    const res = await client.request(contractRef.current, optionsRef.current);
    if (mountedRef.current) {
      if (res.ok) {
        setData(res.data);
        setError(null);
        setDrift(res.drift);
      } else {
        setError(res.error);
      }
      setIsLoading(false);
    }
    return res;
  }, [client]);

  useEffect(() => {
    if (!enabled) {
      setIsLoading(false);
      return;
    }
    void execute();
  }, [enabled, serializedKey, execute]);

  return {
    data,
    error,
    drift,
    isLoading,
    isError: error !== null,
    refetch: execute,
  };
}

export interface UseContractMutationState<TResponse, TBody, TQuery> {
  mutate: (
    options?: ContractRequestOptions<TBody, TQuery>,
  ) => Promise<ContractResult<TResponse>>;
  data: TResponse | undefined;
  error: ContractFetchError | null;
  drift: ContractDriftEvent | null;
  isLoading: boolean;
  reset: () => void;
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
): UseContractMutationState<TResponse, TBody, TQuery> {
  const contextClient = useContext(ContractFetchContext);
  const client = overrideClient ?? contextClient;
  if (!client) {
    throw new Error(
      'useContractMutation requires a <ContractFetchProvider> or explicit client.',
    );
  }

  const [data, setData] = useState<TResponse | undefined>(undefined);
  const [error, setError] = useState<ContractFetchError | null>(null);
  const [drift, setDrift] = useState<ContractDriftEvent | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const contractRef = useRef(contract);
  contractRef.current = contract;

  const mutate = useCallback(
    async (
      options: ContractRequestOptions<TBody, TQuery> = {},
    ): Promise<ContractResult<TResponse>> => {
      setIsLoading(true);
      const res = await client.request(contractRef.current, options);
      if (res.ok) {
        setData(res.data);
        setError(null);
        setDrift(res.drift);
      } else {
        setError(res.error);
      }
      setIsLoading(false);
      return res;
    },
    [client],
  );

  const reset = useCallback(() => {
    setData(undefined);
    setError(null);
    setDrift(null);
    setIsLoading(false);
  }, []);

  return { mutate, data, error, drift, isLoading, reset };
}
