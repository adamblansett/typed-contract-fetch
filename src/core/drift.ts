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

export interface DriftEndpointSummary {
  total: number;
  additive: number;
  breaking: number;
  unexpectedFields: Record<string, number>;
}

export interface DriftSummary {
  totalEvents: number;
  bySeverity: {
    additive: number;
    breaking: number;
  };
  byEndpoint: Record<string, DriftEndpointSummary>;
  byUnexpectedField: Record<string, number>;
}

export interface DriftReporterOptions {
  /** Optional cap on stored raw events in `getEvents()`. Summaries still track all events. */
  maxEvents?: number;
}

export interface DriftReporter {
  onDrift: DriftListener;
  getSummary: () => DriftSummary;
  getEvents: () => ContractDriftEvent[];
  reset: () => void;
}

/**
 * Creates an in-memory drift telemetry aggregator suitable for passing as `onDrift`.
 */
export function createDriftReporter(
  options: DriftReporterOptions = {},
): DriftReporter {
  let events: ContractDriftEvent[] = [];
  let totalEvents = 0;
  let additiveCount = 0;
  let breakingCount = 0;
  let byEndpoint: Record<string, DriftEndpointSummary> = {};
  let byUnexpectedField: Record<string, number> = {};

  const onDrift: DriftListener = (event) => {
    totalEvents += 1;
    if (event.severity === 'additive') {
      additiveCount += 1;
    } else {
      breakingCount += 1;
    }

    let endpointEntry = byEndpoint[event.endpoint];
    if (!endpointEntry) {
      endpointEntry = {
        total: 0,
        additive: 0,
        breaking: 0,
        unexpectedFields: {},
      };
      byEndpoint[event.endpoint] = endpointEntry;
    }

    endpointEntry.total += 1;
    if (event.severity === 'additive') {
      endpointEntry.additive += 1;
    } else {
      endpointEntry.breaking += 1;
    }

    for (const fieldPath of event.unexpectedFields) {
      endpointEntry.unexpectedFields[fieldPath] =
        (endpointEntry.unexpectedFields[fieldPath] ?? 0) + 1;
      byUnexpectedField[fieldPath] = (byUnexpectedField[fieldPath] ?? 0) + 1;
    }

    const storedEvent: ContractDriftEvent = {
      ...event,
      unexpectedFields: [...event.unexpectedFields],
      issues: [...event.issues],
    };

    const maxEvents = options.maxEvents;
    if (maxEvents === undefined || maxEvents > 0) {
      events.push(storedEvent);
      if (maxEvents !== undefined && events.length > maxEvents) {
        events.shift();
      }
    }
  };

  const getSummary = (): DriftSummary => {
    const endpointSnapshot: Record<string, DriftEndpointSummary> = {};
    for (const [endpoint, stats] of Object.entries(byEndpoint)) {
      endpointSnapshot[endpoint] = {
        total: stats.total,
        additive: stats.additive,
        breaking: stats.breaking,
        unexpectedFields: { ...stats.unexpectedFields },
      };
    }

    return {
      totalEvents,
      bySeverity: {
        additive: additiveCount,
        breaking: breakingCount,
      },
      byEndpoint: endpointSnapshot,
      byUnexpectedField: { ...byUnexpectedField },
    };
  };

  const getEvents = (): ContractDriftEvent[] =>
    events.map((event) => ({
      ...event,
      unexpectedFields: [...event.unexpectedFields],
      issues: [...event.issues],
    }));

  const reset = (): void => {
    events = [];
    totalEvents = 0;
    additiveCount = 0;
    breakingCount = 0;
    byEndpoint = {};
    byUnexpectedField = {};
  };

  return {
    onDrift,
    getSummary,
    getEvents,
    reset,
  };
}
