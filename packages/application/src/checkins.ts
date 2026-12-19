import {
  CommitCheckInSkipSchema,
  planCommitCheckIn,
  resolveUnknownCommitOutcome,
  type CheckInDraft,
  type CommitCheckInInput,
  type CommitCheckInReceipt,
  type CommitCheckInSkip,
  type MetricId,
  type Observation,
  type UnknownOutcomeResolution,
} from '@crewsignal/shared';
import type { ClockPort, StoragePort } from './ports';
import { StorageUnavailableError, SystemClock } from './ports';

export interface CheckInServiceOptions {
  storage: StoragePort;
  clock?: ClockPort;
  /** Explicitly allow non-durable / memory-only saves (for isolated demo/test runs only). */
  allowMemoryOnly?: boolean;
}

export interface SkipMetricInput {
  workspaceId: string;
  operationId: string;
  eventId: string;
  metric: MetricId;
  kind: 'skipped' | 'unavailable';
  reason?: string;
}

export interface CorrectObservationInput {
  workspaceId: string;
  operationId: string;
  observationId: string;
  updatedObservation: Observation;
  reason: string;
  expectedRevision?: number;
}

/**
 * Orchestrates check-in drafts, atomic commits, skips, corrections, and idempotent retries.
 * Validates the entire selection via `@crewsignal/shared`'s `planCommitCheckIn` before writing,
 * and refuses to confirm a memory-only save unless explicitly configured for demo/test mode.
 */
export class CheckInService {
  private readonly storage: StoragePort;
  private readonly clock: ClockPort;
  private readonly allowMemoryOnly: boolean;

  constructor(options: CheckInServiceOptions) {
    this.storage = options.storage;
    this.clock = options.clock ?? new SystemClock();
    this.allowMemoryOnly = options.allowMemoryOnly ?? false;
  }

  private async ensureDurableStorage(): Promise<void> {
    const status = await this.storage.getStatus();
    if (!status.available) {
      throw new StorageUnavailableError(
        'STORAGE_DENIED',
        status.message ?? 'Durable storage is currently unavailable.',
      );
    }
    if ((!status.durable || status.isMemoryOnly || this.storage.isMemoryOnly) && !this.allowMemoryOnly) {
      throw new StorageUnavailableError(
        'MEMORY_ONLY_REJECTED',
        'Cannot confirm save on memory-only storage. Configure durable persistence before saving health records.',
      );
    }
  }

  async saveDraft(workspaceId: string, draft: CheckInDraft): Promise<CheckInDraft> {
    await this.ensureDurableStorage();
    if (draft.workspaceId !== undefined && draft.workspaceId !== workspaceId) {
      throw new StorageUnavailableError(
        'FOREIGN_WORKSPACE',
        `Draft "${draft.draftId}" belongs to workspace "${draft.workspaceId}" and cannot be saved to "${workspaceId}".`,
      );
    }
    const nextDraft: CheckInDraft = {
      ...draft,
      workspaceId,
      revision: draft.revision ?? 1,
      updatedAtUtc: this.clock.nowIso(),
    };
    return this.storage.saveDraft(workspaceId, nextDraft);
  }

  async recoverDraft(workspaceId: string, draftId?: string): Promise<CheckInDraft | null> {
    const bundle = await this.storage.loadWorkspaceBundle(workspaceId);
    if (draftId) {
      return bundle.drafts.find((d) => d.draftId === draftId) ?? null;
    }
    if (bundle.drafts.length === 0) return null;
    return [...bundle.drafts].sort((a, b) =>
      b.updatedAtUtc.localeCompare(a.updatedAtUtc),
    )[0] ?? null;
  }

  async recordReading(params: {
    workspaceId: string;
    operationId: string;
    observation: Observation;
    draftId?: string;
    expectedRevision?: number;
  }): Promise<CommitCheckInReceipt> {
    return this.commitCheckIn({
      workspaceId: params.workspaceId,
      operationId: params.operationId,
      draftId: params.draftId,
      expectedRevision: params.expectedRevision,
      readings: [
        {
          observation: params.observation,
          expectedWorkspaceId: params.workspaceId,
        },
      ],
      skipped: [],
    });
  }

  async skipMetric(input: SkipMetricInput): Promise<CommitCheckInReceipt> {
    const parsedSkip = CommitCheckInSkipSchema.safeParse({
      eventId: input.eventId,
      metric: input.metric,
      kind: input.kind,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      createdAt: this.clock.nowIso(),
    });
    if (!parsedSkip.success) {
      throw new StorageUnavailableError(
        'VALIDATION_ERROR',
        `Invalid skip payload: ${parsedSkip.error.issues.map((i) => i.message).join('; ')}`,
      );
    }
    const skip: CommitCheckInSkip = parsedSkip.data;
    return this.commitCheckIn({
      workspaceId: input.workspaceId,
      operationId: input.operationId,
      readings: [],
      skipped: [skip],
    });
  }

  async commitCheckIn(input: CommitCheckInInput): Promise<CommitCheckInReceipt> {
    await this.ensureDurableStorage();

    // Check existing receipt first so retries with the same operationId replay idempotently.
    const existingReceipt = await this.storage.getOperationReceipt(
      input.workspaceId,
      input.operationId,
    );
    if (existingReceipt) {
      return { ...existingReceipt, replayed: true };
    }

    const bundle = await this.storage.loadWorkspaceBundle(input.workspaceId);
    const existingDraft =
      input.draftId !== undefined
        ? (bundle.drafts.find((d) => d.draftId === input.draftId) ?? null)
        : undefined;

    const plan = planCommitCheckIn(input, {
      committedAtUtc: this.clock.nowIso(),
      existingDraft,
      existingReceipt,
      existingObservationIds: bundle.observations.map((o) => o.observationId),
    });

    if (!plan.ok) {
      const joined = plan.errors.join(' ');
      const code = joined.includes('Stale draft revision')
        ? 'STALE_REVISION'
        : joined.includes('foreign workspace') || joined.includes('does not match')
          ? 'FOREIGN_WORKSPACE'
          : 'VALIDATION_ERROR';
      throw new StorageUnavailableError(code, joined);
    }

    return this.storage.commitCheckIn(input);
  }

  async retryCommitCheckIn(input: CommitCheckInInput): Promise<CommitCheckInReceipt> {
    return this.commitCheckIn(input);
  }

  async resolveInterruptedCommit(
    workspaceId: string,
    draftId: string,
    profileId: string,
  ): Promise<UnknownOutcomeResolution> {
    try {
      const bundle = await this.storage.loadWorkspaceBundle(workspaceId);
      return resolveUnknownCommitOutcome({
        draftId,
        profileId,
        storageCheckSucceeded: true,
        existingObservations: bundle.observations,
      });
    } catch {
      return resolveUnknownCommitOutcome({
        draftId,
        profileId,
        storageCheckSucceeded: false,
        existingObservations: [],
      });
    }
  }

  async correctObservation(input: CorrectObservationInput): Promise<Observation> {
    await this.ensureDurableStorage();
    const trimmedReason = input.reason.trim();
    if (!trimmedReason) {
      throw new StorageUnavailableError(
        'VALIDATION_ERROR',
        'A correction reason is required.',
      );
    }

    const bundle = await this.storage.loadWorkspaceBundle(input.workspaceId);
    const existing = bundle.observations.find(
      (o) => o.observationId === input.observationId,
    );
    if (!existing) {
      throw new StorageUnavailableError(
        'NOT_FOUND',
        `Observation "${input.observationId}" was not found in workspace "${input.workspaceId}".`,
      );
    }
    if (
      input.updatedObservation.workspaceId !== undefined &&
      input.updatedObservation.workspaceId !== input.workspaceId
    ) {
      throw new StorageUnavailableError(
        'FOREIGN_WORKSPACE',
        `Updated observation belongs to foreign workspace "${input.updatedObservation.workspaceId}".`,
      );
    }

    const currentRevision = existing.revision ?? 1;
    if (
      input.expectedRevision !== undefined &&
      currentRevision !== input.expectedRevision
    ) {
      throw new StorageUnavailableError(
        'STALE_REVISION',
        `Stale observation revision: expected ${input.expectedRevision}, found ${currentRevision}.`,
      );
    }

    const correctedAtUtc = this.clock.nowIso();
    const corrected: Observation = {
      ...input.updatedObservation,
      observationId: `${input.observationId}:rev:${currentRevision + 1}`,
      profileId: existing.profileId,
      workspaceId: input.workspaceId,
      revision: currentRevision + 1,
      recordStatus: 'active',
      supersedesObservationId: existing.observationId,
      recordedAtUtc: correctedAtUtc,
      correctionHistory: [
        ...existing.correctionHistory,
        {
          correctionId: `corr:${input.operationId}`,
          correctedAtUtc,
          reason: trimmedReason,
          previousEntered: existing.entered,
          previousCanonical: existing.canonical,
          previousTiming: existing.timing,
          previousMethod: existing.method,
          previousContext: existing.context,
        },
      ],
    };

    await this.commitCheckIn({
      workspaceId: input.workspaceId,
      operationId: input.operationId,
      readings: [
        {
          observation: corrected,
          expectedWorkspaceId: input.workspaceId,
        },
      ],
      skipped: [],
    });

    if (typeof this.storage.markObservationSuperseded === 'function') {
      await this.storage.markObservationSuperseded(
        input.workspaceId,
        existing.observationId,
        corrected.observationId,
      );
    }

    return corrected;
  }
}
