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
  createDriftReporter,
  emitDriftTelemetry,
} from './core/drift.js';
export type {
  ContractDriftEvent,
  DriftEndpointSummary,
  DriftListener,
  DriftMode,
  DriftReporter,
  DriftReporterOptions,
  DriftSummary,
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
  ContractErrorHookContext,
  ContractRequestHookContext,
  ContractRequestOptions,
  ContractResponseHookContext,
  EndpointContract,
  ExtendedRequestInit,
  HttpMethod,
} from './core/client.js';
