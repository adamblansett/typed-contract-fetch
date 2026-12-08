import {
  EnvironmentInjector,
  createEnvironmentInjector,
  runInInjectionContext,
} from '@angular/core';
import { describe, expect, it } from 'vitest';
import { c, createContractClient, defineContract } from '../src/index.js';
import {
  createContractSignalResource,
  createHttpClientFetchAdapter,
  injectContractClient,
  provideContractFetch,
} from '../src/angular/index.js';

const profileContract = defineContract({
  method: 'GET',
  path: '/profile',
  response: c.object({ id: c.string(), plan: c.string() }),
});

describe('Angular adapter', () => {
  it('provides and injects ContractClient via EnvironmentInjector and updates signals', async () => {
    const httpAdapter = createHttpClientFetchAdapter({
      request() {
        return {
          subscribe(observer) {
            observer.next({
              status: 200,
              body: JSON.stringify({ id: 'usr_1', plan: 'pro' }),
              headers: {
                keys: () => ['content-type'],
                get: (k: string) =>
                  k === 'content-type' ? 'application/json' : null,
              },
            });
            return { unsubscribe: () => {} };
          },
        };
      },
    });

    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      fetch: httpAdapter,
    });

    const rootInjector = EnvironmentInjector as unknown as EnvironmentInjector;
    void rootInjector;

    const envInjector = createEnvironmentInjector(
      [provideContractFetch(client)],
      null as unknown as EnvironmentInjector,
    );

    const resource = runInInjectionContext(envInjector, () => {
      const injected = injectContractClient();
      expect(injected).toBe(client);
      return createContractSignalResource(profileContract, { autoLoad: false });
    });

    expect(resource.loading()).toBe(false);
    const res = await resource.reload();
    expect(res.ok).toBe(true);
    expect(resource.data()).toEqual({ id: 'usr_1', plan: 'pro' });
    expect(resource.hasError()).toBe(false);

    envInjector.destroy();
  });
});
