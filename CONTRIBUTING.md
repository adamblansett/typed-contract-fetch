# Contributing to `@adamblansett/typed-contract-fetch`

Thank you for considering contributing! This package aims to stay lightweight, strictly typed, and zero-dependency in its core runtime.

## Development Setup

Requirements:

- Node.js `>= 20.0.0`
- npm

Install dependencies:

```bash
npm install
```

## Verification Checks

Before opening a pull request, ensure all checks pass locally:

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

## Guidelines

- **Zero core runtime dependencies:** Keep `dependencies: {}` in `package.json`. Framework integrations belong in their optional subpath adapters (`src/react`, `src/next`, `src/vue`, `src/angular`) with optional `peerDependencies`.
- **Strict TypeScript:** Avoid `any` (`@typescript-eslint/no-explicit-any` is an error) and preserve `type`-only imports (`@typescript-eslint/consistent-type-imports`).
- **Telemetry safety:** Lifecycle hooks (`onRequest`, `onResponse`, `onError`) and drift listeners (`onDrift`) must never throw or reject into application control flow.
- **Tests:** Add Vitest unit tests under `tests/` covering both happy paths and typed error/drift boundaries for any new behavior.
