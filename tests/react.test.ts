// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { c, createContractClient, defineContract } from '../src/index.js';
import {
  ContractFetchProvider,
  useContractMutation,
  useContractQuery,
  type UseContractMutationState,
  type UseContractQueryState,
} from '../src/react/index.js';

(globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;

const pingContract = defineContract({
  method: 'GET',
  path: '/ping',
  response: c.object({ ok: c.boolean(), service: c.string() }),
});

const createItemContract = defineContract({
  method: 'POST',
  path: '/items',
  body: c.object({ title: c.string() }),
  response: c.object({ id: c.string(), title: c.string() }),
});

describe('React adapter', () => {
  it('loads data with ContractFetchProvider + useContractQuery and executes useContractMutation', async () => {
    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      fetch: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/ping')) {
          return new Response(
            JSON.stringify({ ok: true, service: 'edge' }),
            { status: 200 },
          );
        }
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { title: string };
        return new Response(
          JSON.stringify({ id: 'item_1', title: parsed.title }),
          { status: 201 },
        );
      },
    });

    let querySnapshot: UseContractQueryState<{ ok: boolean; service: string }> | undefined;
    let mutationSnapshot:
      | UseContractMutationState<
          { id: string; title: string },
          { title: string },
          Record<string, never>
        >
      | undefined;

    function TestHarness() {
      querySnapshot = useContractQuery(pingContract);
      mutationSnapshot = useContractMutation(createItemContract);
      return createElement('div', null, querySnapshot.data?.service ?? 'loading');
    }

    const container = document.createElement('div');
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(
          ContractFetchProvider,
          { client },
          createElement(TestHarness),
        ),
      );
    });

    expect(querySnapshot?.isLoading).toBe(false);
    expect(querySnapshot?.data).toEqual({ ok: true, service: 'edge' });
    expect(container.textContent).toBe('edge');

    await act(async () => {
      const res = await mutationSnapshot!.mutate({ body: { title: 'Checklist' } });
      expect(res.ok).toBe(true);
    });

    expect(mutationSnapshot?.data).toEqual({ id: 'item_1', title: 'Checklist' });

    await act(async () => {
      root.unmount();
    });
  });
});
