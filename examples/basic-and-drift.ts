import {
  c,
  createContractClient,
  createDriftReporter,
  defineContract,
} from '../src/index.js';

const getUserContract = defineContract({
  method: 'GET',
  path: '/users/:id',
  response: c.object({
    id: c.uuid(),
    email: c.email(),
    name: c.nonEmptyString(),
    createdAt: c.isoDate(),
    loginCount: c.int(),
  }),
});

const updateUserContract = defineContract({
  method: 'PATCH',
  path: '/users/:id',
  body: c.object({
    email: c.optional(c.email()),
    name: c.optional(c.nonEmptyString()),
  }),
  response: c.object({
    id: c.uuid(),
    email: c.email(),
    name: c.nonEmptyString(),
  }),
});

async function main(): Promise<void> {
  const driftReporter = createDriftReporter();

  const client = createContractClient({
    baseUrl: 'https://api.example.com',
    driftMode: 'warn-drift',
    onDrift: driftReporter.onDrift,
    onRequest: (ctx) => {
      console.log(`[request] ${ctx.method} ${ctx.url} at ${ctx.timestamp}`);
    },
    onResponse: (ctx) => {
      console.log(
        `[response] ${ctx.method} ${ctx.url} -> ${ctx.status} (${ctx.durationMs}ms, attempts=${ctx.attempts})`,
      );
    },
    onError: (error, ctx) => {
      console.error(
        `[error] ${ctx.method} ${ctx.url} -> ${error.kind}: ${error.message}`,
      );
    },
    // Offline mock fetch demonstrating additive schema drift on GET and clean PATCH
    fetch: async (input, init) => {
      const url = String(input);
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          email?: string;
          name?: string;
        };
        return new Response(
          JSON.stringify({
            id: '550e8400-e29b-41d4-a716-446655440000',
            email: body.email ?? 'ada@example.com',
            name: body.name ?? 'Ada Lovelace',
          }),
          { status: 200 },
        );
      }

      if (url.includes('missing')) {
        return new Response(JSON.stringify({ message: 'Not found' }), {
          status: 404,
        });
      }

      return new Response(
        JSON.stringify({
          id: '550e8400-e29b-41d4-a716-446655440000',
          email: 'ada@example.com',
          name: 'Ada Lovelace',
          createdAt: '2026-12-08T19:19:18Z',
          loginCount: 7,
          // Unexpected additive field triggers drift telemetry without breaking warn-drift
          betaTier: 'early-access',
        }),
        { status: 200 },
      );
    },
  });

  const userRes = await client.get(getUserContract, {
    params: { id: '550e8400-e29b-41d4-a716-446655440000' },
  });
  if (userRes.ok) {
    console.log('Loaded user:', userRes.data.name, userRes.data.email);
  }

  const patchRes = await client.patch(updateUserContract, {
    params: { id: '550e8400-e29b-41d4-a716-446655440000' },
    body: { email: 'ada.lovelace@example.com' },
  });
  if (patchRes.ok) {
    console.log('Updated email:', patchRes.data.email);
  }

  await client.get(getUserContract, { params: { id: 'missing' } });

  console.log('Drift summary:', JSON.stringify(driftReporter.getSummary(), null, 2));
  console.log('Drift events:', driftReporter.getEvents());
}

void main();
