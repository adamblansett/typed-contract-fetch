# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-29

### Added

- Added `.github/workflows/publish-npm.yml` for Node 24 npm release publishing with OIDC Trusted Publishing (`id-token: write`, `npm >= 11.5.1` check), SLSA `--provenance` attestations, idempotent version checks, and optional `NPM_TOKEN` fallback.

### Changed

- Bumped package version to `0.2.0`.

## [0.1.0] - 2026-12-08

### Added

- Zero-dependency core runtime contract client (`createContractClient`, `defineContract`) with typed discriminated-union `ContractResult<T>` responses and `ContractFetchError` variants (`NETWORK_ERROR`, `TIMEOUT_ERROR`, `ABORTED_ERROR`, `HTTP_STATUS_ERROR`, `PARSE_ERROR`, `SCHEMA_VALIDATION_ERROR`, `CONTRACT_DRIFT_ERROR`).
- Method convenience helpers on `ContractClient`: `client.get`, `client.post`, `client.put`, `client.patch`, and `client.delete` with compile-time and runtime contract HTTP method enforcement.
- Isolated lifecycle telemetry hooks on `ContractClientConfig`: `onRequest`, `onResponse`, and `onError` (wrapped safely so hook exceptions or rejections never break requests).
- Built-in schema DSL (`c`) with Standard Schema v1 (`~standard`) interoperability:
  - Primitives & combinators: `c.string()`, `c.number()`, `c.boolean()`, `c.unknown()`, `c.literal()`, `c.enum()`, `c.optional()`, `c.nullable()`, `c.array()`, `c.object()`, `c.record()`, `c.union()`.
  - String & number format refinements: `c.nonEmptyString()`, `c.email()`, `c.uuid()`, `c.isoDate()`, `c.int()`, `c.positive()`.
- Schema drift detection (`warn-drift` and `strict` modes) and `createDriftReporter()` returning `{ onDrift, getSummary(), getEvents(), reset() }` to aggregate drift telemetry by endpoint, severity, and unexpected field paths.
- Exponential backoff with full/equal jitter, `Retry-After` header parsing, `AbortController` timeouts, and automatic in-flight `GET`/`HEAD` request deduplication.
- Optional framework adapters via subpath exports: `@adamblansett/typed-contract-fetch/react`, `@adamblansett/typed-contract-fetch/next`, `@adamblansett/typed-contract-fetch/vue`, and `@adamblansett/typed-contract-fetch/angular`.
