# `@adamblansett/typed-contract-fetch`

Zero-dependency runtime API contract validation, schema drift detection, retry/timeout policies, and typed error boundaries across Vanilla TypeScript, React, Next.js App Router, Vue 3, and Angular.

> **Important Runtime Contract Disclaimer (No Production Warranty):**
> `typed-contract-fetch` is an open-source runtime API contract-validation library provided **"as is"**, without warranty of any kind, under the MIT License. Validate schemas, retry policies, timeouts, and error boundaries in staging before production deployment.
> **AI & Automated Output Notice:** AI models and automated tools can make mistakes—outputs may be inaccurate, incomplete, outdated, or hallucinated and do not constitute financial, investment, accounting, tax, legal, or other professional advice. Always verify results independently with a qualified professional before acting or relying on them.
> **No Liability (Use at Your Own Risk):** Neither the author nor any contributors shall be held liable for any direct, indirect, incidental, consequential, financial, or other damages, losses, penalties, or decisions arising from the use of or reliance on this software or its outputs.

---

## Features

- **Zero runtime dependencies** (`dependencies: {}`) — optional peer adapters for `react`, `next`, `vue`, and `@angular/core`.
- **Built-in schema DSL (`c`) + Standard Schema v1 (`~standard`)** compatibility (works seamlessly with Zod, Valibot, ArkType, or built-in `c`).
- **Contract Drift Detection (`warn-drift` vs `strict`):** Emits structured `ContractDriftEvent` telemetry when upstream APIs add unexpected fields without breaking UI rendering in `warn-drift` mode, or fails fast in `strict` mode.
- **Typed Discriminated Unions:** Every request returns `{ ok: true, data, drift }` or `{ ok: false, error: ContractFetchError }` — no untyped `catch (e: unknown)` boilerplate.
- **Resilience Built In:** Exponential backoff with full jitter, `Retry-After` support, `AbortController` timeouts, and automatic in-flight `GET`/`HEAD` request deduplication.

---

## Installation

```bash
npm install @adamblansett/typed-contract-fetch
```

---

## 60-Second Side-by-Side Examples

Define your contract once:

```ts
import { c, defineContract } from '@adamblansett/typed-contract-fetch';

export const getUser = defineContract({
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
```

### 1. Vanilla TypeScript

```ts
import {
  createContractClient,
  createDriftReporter,
} from '@adamblansett/typed-contract-fetch';
import { getUser } from './contracts';

const driftReporter = createDriftReporter();

const client = createContractClient({
  baseUrl: 'https://api.example.com',
  onDrift: driftReporter.onDrift,
  onRequest: (ctx) => console.debug('->', ctx.method, ctx.url),
  onResponse: (ctx) => console.debug('<-', ctx.status, `${ctx.durationMs}ms`),
  onError: (err, ctx) => console.error('!!', err.kind, ctx.url),
});

const res = await client.get(getUser, { params: { id: '550e8400-e29b-41d4-a716-446655440000' } });
if (res.ok) {
  console.log(res.data.name, driftReporter.getSummary());
} else {
  console.error(res.error.kind, res.error.message);
}
```

### 2. React

```tsx
import { ContractFetchProvider, useContractQuery } from '@adamblansett/typed-contract-fetch/react';
import { getUser } from './contracts';

function UserBadge({ id }: { id: string }) {
  const { data, error, isLoading } = useContractQuery(getUser, { params: { id } });
  if (isLoading) return <span>Loading…</span>;
  if (error) return <span>{error.kind}</span>;
  return <span>{data?.name}</span>;
}
```

### 3. Next.js App Router

```ts
import { createServerContractFetch, toServerActionResult } from '@adamblansett/typed-contract-fetch/next';
import { getUser } from './contracts';

const serverApi = createServerContractFetch({ baseUrl: 'https://api.example.com' });

export async function loadUserAction(id: string) {
  const res = await serverApi.request(getUser, { params: { id }, next: { revalidate: 60, tags: [`user:${id}`] } });
  return toServerActionResult(res); // Strictly JSON-serializable boundary guaranteed
}
```

### 4. Vue 3 (Composition API)

```ts
import { provideContractFetch, useContractQuery } from '@adamblansett/typed-contract-fetch/vue';
import { getUser } from './contracts';

// In root component: provideContractFetch({ baseUrl: 'https://api.example.com' });
const { data, error, isLoading } = useContractQuery(getUser, { params: { id: '42' } });
```

### 5. Angular (Signals & DI)

```ts
import { provideContractFetch, createContractSignalResource } from '@adamblansett/typed-contract-fetch/angular';
import { getUser } from './contracts';

// appConfig providers: [provideContractFetch({ baseUrl: 'https://api.example.com' })]
export class UserCard {
  readonly user = createContractSignalResource(getUser, { params: { id: '42' } });
}
```

---

## Built-In Schema Refinements (`c`)

Alongside `c.string()`, `c.number()`, `c.boolean()`, `c.unknown()`, `c.literal()`, `c.enum()`, `c.optional()`, `c.nullable()`, `c.array()`, `c.object()`, `c.record()`, and `c.union()`, the built-in DSL provides common format refinements:

| Helper | Validates |
| :--- | :--- |
| `c.nonEmptyString()` | String with non-whitespace characters (`trim().length > 0`) |
| `c.email()` | Email format string |
| `c.uuid()` | UUID string (`8-4-4-4-12` hex format) |
| `c.isoDate()` | Valid ISO-8601 calendar date (`YYYY-MM-DD`) or timestamp |
| `c.int()` | Finite integer (`Number.isInteger`) |
| `c.positive()` | Finite number strictly greater than `0` |

## Client Verbs & Lifecycle Hooks

Every `ContractClient` supports `client.request(contract, options)` as well as method-enforced convenience helpers:

- `client.get(contract, options)`
- `client.post(contract, options)`
- `client.put(contract, options)`
- `client.patch(contract, options)`
- `client.delete(contract, options)`

Each convenience helper enforces the contract's `method` at compile time and runtime.

Configure isolated observability hooks on `createContractClient`:

- `onRequest?: (ctx) => void` — called when a request begins (`endpoint`, `method`, `url`, `timestamp`)
- `onResponse?: (ctx) => void` — called on successful contract validation (`status`, `attempts`, `durationMs`, `drift`, `headers`)
- `onError?: (error, ctx) => void` — called when any `ContractFetchError` occurs (`attempts`, `durationMs`, optional `status`)

All lifecycle hooks are isolated so thrown errors or rejected promises never break application requests.

## Drift Telemetry Reporter (`createDriftReporter`)

Use `createDriftReporter()` to aggregate drift events across requests by `endpoint`, `severity` (`additive` vs `breaking`), and `unexpectedFields` paths:

```ts
import { createContractClient, createDriftReporter } from '@adamblansett/typed-contract-fetch';

const reporter = createDriftReporter();
const client = createContractClient({
  baseUrl: 'https://api.example.com',
  onDrift: reporter.onDrift,
});

// Later, inspect aggregated telemetry or reset counters:
const summary = reporter.getSummary();
const events = reporter.getEvents();
reporter.reset();
```

See [examples/basic-and-drift.ts](./examples/basic-and-drift.ts) for a complete runnable Vanilla TypeScript walkthrough.

---

## Subpath Exports

| Import Path | Exports |
| :--- | :--- |
| `@adamblansett/typed-contract-fetch` | `c`, `defineContract`, `createContractClient`, `createDriftReporter`, `computeBackoffDelayMs`, Standard Schema & error types |
| `@adamblansett/typed-contract-fetch/react` | `ContractFetchProvider`, `useContractClient`, `useContractQuery`, `useContractMutation` |
| `@adamblansett/typed-contract-fetch/next` | `createServerContractFetch`, `checkSerializationBoundary`, `toServerActionResult`, `mapContractErrorToActionError` |
| `@adamblansett/typed-contract-fetch/vue` | `CONTRACT_FETCH_KEY`, `provideContractFetch`, `injectContractFetch`, `useContractQuery`, `useContractMutation` |
| `@adamblansett/typed-contract-fetch/angular` | `CONTRACT_FETCH_CLIENT`, `provideContractFetch`, `injectContractClient`, `createContractSignalResource`, `createHttpClientFetchAdapter` |

## License

MIT © 2026 [Adam Blansett](https://github.com/adamblansett)
