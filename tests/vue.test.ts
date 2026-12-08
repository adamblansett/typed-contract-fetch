// @vitest-environment jsdom
import { createApp, defineComponent, h } from 'vue';
import { describe, expect, it } from 'vitest';
import { c, createContractClient, defineContract } from '../src/index.js';
import {
  provideContractFetch,
  useContractMutation,
  useContractQuery,
} from '../src/vue/index.js';

const statusContract = defineContract({
  method: 'GET',
  path: '/status',
  response: c.object({ healthy: c.boolean() }),
});

const updateStatusContract = defineContract({
  method: 'POST',
  path: '/status',
  body: c.object({ mode: c.string() }),
  response: c.object({ mode: c.string() }),
});

describe('Vue 3 adapter', () => {
  it('provides and injects client across Vue component tree and executes query/mutation', async () => {
    const client = createContractClient({
      baseUrl: 'https://api.example.test',
      fetch: async (_input, init) => {
        if (init?.method === 'POST') {
          return new Response(JSON.stringify({ mode: 'maintenance' }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ healthy: true }), { status: 200 });
      },
    });

    let queryRef: ReturnType<typeof useContractQuery<{ healthy: boolean }>> | undefined;
    let mutationRef:
      | ReturnType<
          typeof useContractMutation<{ mode: string }, { mode: string }>
        >
      | undefined;

    const Child = defineComponent({
      setup() {
        queryRef = useContractQuery(statusContract, { immediate: false });
        mutationRef = useContractMutation(updateStatusContract);
        return () => h('div', queryRef?.data.value?.healthy ? 'ok' : 'idle');
      },
    });

    const Root = defineComponent({
      setup() {
        provideContractFetch(client);
        return () => h(Child);
      },
    });

    const mountTarget = document.createElement('div');
    const app = createApp(Root);
    app.mount(mountTarget);

    expect(queryRef).toBeDefined();
    const qRes = await queryRef!.execute();
    expect(qRes.ok).toBe(true);
    expect(queryRef!.data.value).toEqual({ healthy: true });

    const mRes = await mutationRef!.mutate({ body: { mode: 'maintenance' } });
    expect(mRes.ok).toBe(true);
    expect(mutationRef!.data.value).toEqual({ mode: 'maintenance' });

    app.unmount();
  });
});
