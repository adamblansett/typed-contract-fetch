# `@adamblansett/typed-contract-fetch`

Zero-dependency runtime API contract validation, schema drift detection, retry/timeout policies, and typed error boundaries across Vanilla TypeScript, React, Next.js App Router, Vue 3, and Angular.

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
  response: c.object({ id: c.string(), name: c.string() }),
});
```

### 1. Vanilla TypeScript

```ts
import { createContractClient } from '@adamblansett/typed-contract-fetch';
import { getUser } from './contracts';

const client = createContractClient({ baseUrl: 'https://api.example.com', onDrift: console.warn });
const res = await client.request(getUser, { params: { id: '42' } });
if (res.ok) {
  console.log(res.data.name, res.drift);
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

## Subpath Exports

| Import Path | Exports |
| :--- | :--- |
| `@adamblansett/typed-contract-fetch` | `c`, `defineContract`, `createContractClient`, `computeBackoffDelayMs`, Standard Schema & error types |
| `@adamblansett/typed-contract-fetch/react` | `ContractFetchProvider`, `useContractClient`, `useContractQuery`, `useContractMutation` |
| `@adamblansett/typed-contract-fetch/next` | `createServerContractFetch`, `checkSerializationBoundary`, `toServerActionResult`, `mapContractErrorToActionError` |
| `@adamblansett/typed-contract-fetch/vue` | `CONTRACT_FETCH_KEY`, `provideContractFetch`, `injectContractFetch`, `useContractQuery`, `useContractMutation` |
| `@adamblansett/typed-contract-fetch/angular` | `CONTRACT_FETCH_CLIENT`, `provideContractFetch`, `injectContractClient`, `createContractSignalResource`, `createHttpClientFetchAdapter` |

## License

MIT © 2026 [Adam Blansett](https://github.com/adamblansett)
