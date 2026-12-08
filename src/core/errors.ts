import type { ContractDriftEvent } from './drift.js';
import type { ValidationIssue } from './schema.js';

export type ContractFetchError =
  | {
      kind: 'NETWORK_ERROR';
      message: string;
      endpoint: string;
      method: string;
      cause?: unknown;
    }
  | {
      kind: 'TIMEOUT_ERROR';
      message: string;
      endpoint: string;
      method: string;
      timeoutMs: number;
    }
  | {
      kind: 'ABORTED_ERROR';
      message: string;
      endpoint: string;
      method: string;
    }
  | {
      kind: 'HTTP_STATUS_ERROR';
      message: string;
      endpoint: string;
      method: string;
      status: number;
      expectedStatuses: number[];
      body?: unknown;
    }
  | {
      kind: 'PARSE_ERROR';
      message: string;
      endpoint: string;
      method: string;
      status: number;
      rawText?: string;
    }
  | {
      kind: 'SCHEMA_VALIDATION_ERROR';
      message: string;
      endpoint: string;
      method: string;
      status: number;
      issues: ValidationIssue[];
    }
  | {
      kind: 'CONTRACT_DRIFT_ERROR';
      message: string;
      endpoint: string;
      method: string;
      status: number;
      drift: ContractDriftEvent;
    };

export type ContractResult<T> =
  | {
      ok: true;
      data: T;
      status: number;
      headers: Headers;
      drift: ContractDriftEvent | null;
      attempts: number;
    }
  | {
      ok: false;
      error: ContractFetchError;
      attempts: number;
    };
