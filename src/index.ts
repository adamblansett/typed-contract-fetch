export {
  c,
  validateContractSchema,
} from './core/schema.js';
export type {
  AnyContractSchema,
  ContractSchema,
  InferContract,
  InferObjectShape,
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaV1,
  SchemaValidationOutcome,
  ValidationIssue,
} from './core/schema.js';

export {
  buildDriftEvent,
  emitDriftTelemetry,
} from './core/drift.js';
export type {
  ContractDriftEvent,
  DriftListener,
  DriftMode,
} from './core/drift.js';

export type {
  ContractFetchError,
  ContractResult,
} from './core/errors.js';

export {
  DEFAULT_RETRY_STATUSES,
  IDEMPOTENT_METHODS,
  computeBackoffDelayMs,
  defaultSleep,
  parseRetryAfterMs,
} from './core/retry.js';
export type { RetryPolicy } from './core/retry.js';

export {
  createContractClient,
  defineContract,
} from './core/client.js';
export type {
  ContractClient,
  ContractClientConfig,
  ContractRequestOptions,
  EndpointContract,
  ExtendedRequestInit,
  HttpMethod,
} from './core/client.js';
