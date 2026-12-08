import type { ValidationIssue } from './schema.js';

export type DriftMode = 'warn-drift' | 'strict';

export interface ContractDriftEvent {
  endpoint: string;
  method: string;
  status: number;
  timestamp: string;
  unexpectedFields: string[];
  issues: ValidationIssue[];
  severity: 'additive' | 'breaking';
}

export type DriftListener = (event: ContractDriftEvent) => void;

export function buildDriftEvent(params: {
  endpoint: string;
  method: string;
  status: number;
  unexpectedFields: string[];
  issues: ValidationIssue[];
}): ContractDriftEvent | null {
  if (params.unexpectedFields.length === 0 && params.issues.length === 0) {
    return null;
  }

  return {
    endpoint: params.endpoint,
    method: params.method,
    status: params.status,
    timestamp: new Date().toISOString(),
    unexpectedFields: [...params.unexpectedFields],
    issues: [...params.issues],
    severity: params.issues.length > 0 ? 'breaking' : 'additive',
  };
}

export function emitDriftTelemetry(
  listener: DriftListener | undefined,
  event: ContractDriftEvent | null,
): void {
  if (!listener || !event) return;
  try {
    listener(event);
  } catch {
    // Telemetry listeners must never crash application requests.
  }
}
