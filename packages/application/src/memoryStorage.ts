import {
  planCommitCheckIn,
  type ActionReview,
  type AuditEvent,
  type BackupBundle,
  type CheckInDraft,
  type CheckInEvent,
  type CommitCheckInInput,
  type CommitCheckInReceipt,
  type Insight,
  type MetricSchedule,
  type Observation,
  type PersonalReference,
  type Workspace,
} from '@crewsignal/shared';
import type { ClockPort, StorageHealth, StoragePort, VaultMetadata, WorkspaceBundle } from './ports';
import { StorageUnavailableError, SystemClock } from './ports';

export interface InMemoryStorageFaults {
  simulateLockContention?: boolean;
  simulateInterruptedWrite?: boolean;
  simulateStorageDenied?: boolean;
  simulateDiskQuotaExceeded?: boolean;
  durable?: boolean;
}

interface WorkspaceRecords {
  workspace: Workspace;
  observations: Observation[];
  drafts: CheckInDraft[];
  checkInEvents: CheckInEvent[];
  references: PersonalReference[];
  schedules: MetricSchedule[];
  insights: Insight[];
  actionReviews: ActionReview[];
  auditEvents: AuditEvent[];
  receipts: Map<string, CommitCheckInReceipt>;
  importBatches: Set<string>;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Deterministic in-memory StoragePort with fault-injection hooks for tests.
 * Defaults to `durable: false` and `isMemoryOnly: true` so production guards
 * reject confirming memory-only writes unless tests explicitly opt into `durable: true`.
 */
export class InMemoryStorageAdapter implements StoragePort {
  private readonly clock: ClockPort;
  private readonly workspaces = new Map<string, WorkspaceRecords>();
  private vaultMetadata: VaultMetadata | null = null;
  private faults: InMemoryStorageFaults;

  constructor(options?: { clock?: ClockPort; faults?: InMemoryStorageFaults }) {
    this.clock = options?.clock ?? new SystemClock();
    this.faults = {
      durable: false,
      ...options?.faults,
    };
  }

  get isMemoryOnly(): boolean {
    return !this.faults.durable;
  }

  setFaults(next: InMemoryStorageFaults): void {
    this.faults = { ...this.faults, ...next };
  }

  clearFaults(): void {
    this.faults = { durable: this.faults.durable };
  }

  private assertWriteAllowed(operation: string): void {
    if (this.faults.simulateStorageDenied) {
      throw new StorageUnavailableError(
        'STORAGE_DENIED',
        `Storage access was denied during ${operation}.`,
      );
    }
    if (this.faults.simulateLockContention) {
      throw new StorageUnavailableError(
        'LOCK_CONTENTION',
        `Storage is locked by another operation during ${operation}.`,
      );
    }
    if (this.faults.simulateDiskQuotaExceeded) {
      throw new StorageUnavailableError(
        'DISK_QUOTA_EXCEEDED',
        `Device storage quota exceeded during ${operation}.`,
      );
    }
  }

  private requireWorkspace(workspaceId: string): WorkspaceRecords {
    const rec = this.workspaces.get(workspaceId);
    if (!rec) {
      throw new StorageUnavailableError(
        'NOT_FOUND',
        `Workspace "${workspaceId}" does not exist.`,
      );
    }
    return rec;
  }

  async getStatus(): Promise<StorageHealth> {
    if (this.faults.simulateStorageDenied) {
      return {
        backend: 'memory',
        durable: false,
        isMemoryOnly: true,
        available: false,
        message: 'Storage access denied.',
      };
    }
    const durable = Boolean(this.faults.durable);
    return {
      backend: 'memory',
      durable,
      isMemoryOnly: !durable,
      available: true,
      message: durable
        ? 'In-memory adapter running in simulated durable test mode.'
        : 'In-memory fallback active; records are not persisted across reloads.',
    };
  }

  async listWorkspaces(profileId?: string): Promise<Workspace[]> {
    const all = [...this.workspaces.values()].map((r) => clone(r.workspace));
    return profileId ? all.filter((w) => w.profileId === profileId) : all;
  }

  async saveWorkspace(workspace: Workspace): Promise<Workspace> {
    this.assertWriteAllowed('saveWorkspace');
    const existing = this.workspaces.get(workspace.workspaceId);
    const saved = clone(workspace);
    if (existing) {
      existing.workspace = saved;
    } else {
      this.workspaces.set(saved.workspaceId, {
        workspace: saved,
        observations: [],
        drafts: [],
        checkInEvents: [],
        references: [],
        schedules: [],
        insights: [],
        actionReviews: [],
        auditEvents: [],
        receipts: new Map(),
        importBatches: new Set(),
      });
    }
    return clone(saved);
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    this.assertWriteAllowed('deleteWorkspace');
    this.workspaces.delete(workspaceId);
  }

  async loadWorkspaceBundle(workspaceId: string): Promise<WorkspaceBundle> {
    if (this.faults.simulateStorageDenied) {
      throw new StorageUnavailableError(
        'STORAGE_DENIED',
        'Storage access was denied during loadWorkspaceBundle.',
      );
    }
    const rec = this.requireWorkspace(workspaceId);
    return {
      workspace: clone(rec.workspace),
      observations: clone(rec.observations),
      drafts: clone(rec.drafts),
      checkInEvents: clone(rec.checkInEvents),
      references: clone(rec.references),
      schedules: clone(rec.schedules),
      insights: clone(rec.insights),
      actionReviews: clone(rec.actionReviews),
      auditEvents: clone(rec.auditEvents),
    };
  }

  async saveDraft(workspaceId: string, draft: CheckInDraft): Promise<CheckInDraft> {
    this.assertWriteAllowed('saveDraft');
    const rec = this.requireWorkspace(workspaceId);
    if (draft.workspaceId !== undefined && draft.workspaceId !== workspaceId) {
      throw new StorageUnavailableError(
        'FOREIGN_WORKSPACE',
        `Draft "${draft.draftId}" belongs to workspace "${draft.workspaceId}".`,
      );
    }
    const next = clone({ ...draft, workspaceId });
    const idx = rec.drafts.findIndex((d) => d.draftId === next.draftId);
    if (idx >= 0) {
      rec.drafts[idx] = next;
    } else {
      rec.drafts.push(next);
    }
    return clone(next);
  }

  async deleteDraft(workspaceId: string, draftId: string): Promise<void> {
    this.assertWriteAllowed('deleteDraft');
    const rec = this.requireWorkspace(workspaceId);
    rec.drafts = rec.drafts.filter((d) => d.draftId !== draftId);
  }

  async commitCheckIn(input: CommitCheckInInput): Promise<CommitCheckInReceipt> {
    this.assertWriteAllowed('commitCheckIn');
    const rec = this.requireWorkspace(input.workspaceId);
    const existingReceipt = rec.receipts.get(input.operationId) ?? null;
    const existingDraft =
      input.draftId !== undefined
        ? (rec.drafts.find((d) => d.draftId === input.draftId) ?? null)
        : undefined;

    const plan = planCommitCheckIn(input, {
      committedAtUtc: this.clock.nowIso(),
      existingDraft,
      existingReceipt,
      existingObservationIds: rec.observations.map((o) => o.observationId),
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

    if (plan.outcome === 'replayed') {
      return clone(plan.receipt);
    }

    if (this.faults.simulateInterruptedWrite) {
      throw new StorageUnavailableError(
        'INTERRUPTED_WRITE',
        'Write was interrupted before commit completed. No changes were saved.',
      );
    }

    // Atomic in-memory apply after all validation and fault checks pass.
    for (const obs of plan.observationsToInsert) {
      rec.observations.push(clone(obs));
    }
    for (const skip of plan.skipsToInsert) {
      const evt: CheckInEvent = {
        eventId: skip.eventId,
        profileId: rec.workspace.profileId,
        workspaceId: input.workspaceId,
        eventType:
          skip.kind === 'unavailable' ? 'measurement_unavailable' : 'check_in_skipped',
        metricId: skip.metric,
        reason: skip.reason ?? null,
        attemptedAtUtc: skip.createdAt,
        attemptedMissionDay: 1,
        attemptedTimeLabel: skip.createdAt.slice(11, 16),
        missionEpochUtc: rec.workspace.missionStartUtc ?? rec.workspace.createdAt,
        keptDraftId: null,
        committedCountInSession: plan.observationsToInsert.length,
        recordedAtUtc: plan.receipt.committedAt,
      };
      rec.checkInEvents.push(evt);
    }
    if (plan.draftToCloseId !== undefined) {
      rec.drafts = rec.drafts.filter((d) => d.draftId !== plan.draftToCloseId);
    }
    for (const audit of plan.auditEvents) {
      rec.auditEvents.push(clone(audit));
    }
    rec.receipts.set(input.operationId, clone(plan.receipt));

    return clone(plan.receipt);
  }

  async getOperationReceipt(
    workspaceId: string,
    operationId: string,
  ): Promise<CommitCheckInReceipt | null> {
    if (this.faults.simulateStorageDenied) {
      throw new StorageUnavailableError(
        'STORAGE_DENIED',
        'Storage access was denied during getOperationReceipt.',
      );
    }
    const rec = this.requireWorkspace(workspaceId);
    const receipt = rec.receipts.get(operationId);
    return receipt ? clone(receipt) : null;
  }

  async upsertPersonalReference(
    workspaceId: string,
    ref: PersonalReference,
  ): Promise<PersonalReference> {
    this.assertWriteAllowed('upsertPersonalReference');
    const rec = this.requireWorkspace(workspaceId);
    if (ref.workspaceId !== undefined && ref.workspaceId !== workspaceId) {
      throw new StorageUnavailableError(
        'FOREIGN_WORKSPACE',
        `Reference "${ref.referenceId}" belongs to workspace "${ref.workspaceId}".`,
      );
    }
    const next = clone({ ...ref, workspaceId });
    const idx = rec.references.findIndex((r) => r.referenceId === next.referenceId);
    if (idx >= 0) {
      rec.references[idx] = next;
    } else {
      rec.references.push(next);
    }
    return clone(next);
  }

  async deletePersonalReference(workspaceId: string, referenceId: string): Promise<void> {
    this.assertWriteAllowed('deletePersonalReference');
    const rec = this.requireWorkspace(workspaceId);
    rec.references = rec.references.filter((r) => r.referenceId !== referenceId);
  }

  async upsertSchedule(
    workspaceId: string,
    schedule: MetricSchedule,
  ): Promise<MetricSchedule> {
    this.assertWriteAllowed('upsertSchedule');
    const rec = this.requireWorkspace(workspaceId);
    const next = clone({ ...schedule, workspaceId });
    const idx = rec.schedules.findIndex((s) =>
      next.metricId
        ? s.metricId === next.metricId
        : s.configuredAtUtc === next.configuredAtUtc && s.intervalHours === next.intervalHours,
    );
    if (idx >= 0) {
      rec.schedules[idx] = next;
    } else {
      rec.schedules.push(next);
    }
    return clone(next);
  }

  async recordActionReview(
    workspaceId: string,
    review: ActionReview,
  ): Promise<ActionReview> {
    this.assertWriteAllowed('recordActionReview');
    const rec = this.requireWorkspace(workspaceId);
    const next = clone({ ...review, workspaceId });
    rec.actionReviews.push(next);
    return clone(next);
  }

  async commitBatchObservations(
    workspaceId: string,
    observations: Observation[],
    batchId: string,
    options?: { replaceObservationIds?: readonly string[] },
  ): Promise<{ inserted: number; skipped: number }> {
    this.assertWriteAllowed('commitBatchObservations');
    const rec = this.requireWorkspace(workspaceId);
    if (rec.importBatches.has(batchId)) {
      return { inserted: 0, skipped: observations.length };
    }
    if (this.faults.simulateInterruptedWrite) {
      throw new StorageUnavailableError(
        'INTERRUPTED_WRITE',
        'Batch import was interrupted before commit completed.',
      );
    }
    const replaceSet = new Set(options?.replaceObservationIds ?? []);
    const existingIdxById = new Map<string, number>();
    rec.observations.forEach((o, idx) => existingIdxById.set(o.observationId, idx));
    let inserted = 0;
    let skipped = 0;
    for (const obs of observations) {
      const normalized = clone({
        ...obs,
        workspaceId,
        importBatchId: batchId,
        revision: obs.revision ?? 1,
      });
      const existingIdx = existingIdxById.get(obs.observationId);
      if (existingIdx !== undefined) {
        if (replaceSet.has(obs.observationId)) {
          rec.observations[existingIdx] = normalized;
          inserted++;
        } else {
          skipped++;
        }
        continue;
      }
      existingIdxById.set(obs.observationId, rec.observations.length);
      rec.observations.push(normalized);
      inserted++;
    }
    rec.importBatches.add(batchId);
    return { inserted, skipped };
  }

  async markObservationSuperseded(
    workspaceId: string,
    observationId: string,
    _supersededById: string,
  ): Promise<void> {
    this.assertWriteAllowed('markObservationSuperseded');
    const rec = this.requireWorkspace(workspaceId);
    const target = rec.observations.find((o) => o.observationId === observationId);
    if (target) {
      target.recordStatus = 'superseded';
    }
  }

  async getVaultMetadata(): Promise<VaultMetadata | null> {
    return this.vaultMetadata ? clone(this.vaultMetadata) : null;
  }

  async saveVaultMetadata(metadata: VaultMetadata): Promise<void> {
    this.assertWriteAllowed('saveVaultMetadata');
    this.vaultMetadata = clone(metadata);
  }

  async clearVaultMetadata(): Promise<void> {
    this.assertWriteAllowed('clearVaultMetadata');
    this.vaultMetadata = null;
  }

  async restoreBackup(
    workspaceId: string,
    bundle: BackupBundle,
    mode: 'merge' | 'replace',
  ): Promise<{ restoredCount: number }> {
    this.assertWriteAllowed('restoreBackup');
    const rec = this.requireWorkspace(workspaceId);
    if (this.faults.simulateInterruptedWrite) {
      throw new StorageUnavailableError(
        'INTERRUPTED_WRITE',
        'Backup restore was interrupted before completion.',
      );
    }

    const nextObservations = bundle.observations.map((o) =>
      clone({ ...o, workspaceId, profileId: rec.workspace.profileId }),
    );
    const nextEvents = bundle.checkInEvents.map((e) =>
      clone({ ...e, workspaceId, profileId: rec.workspace.profileId }),
    );
    const nextRefs = bundle.references.map((r) =>
      clone({ ...r, workspaceId, profileId: rec.workspace.profileId }),
    );
    const nextInsights = bundle.insights.map((i) =>
      clone({ ...i, workspaceId, profileId: rec.workspace.profileId }),
    );

    if (mode === 'replace') {
      rec.observations = nextObservations;
      rec.checkInEvents = nextEvents;
      rec.references = nextRefs;
      rec.insights = nextInsights;
      return { restoredCount: nextObservations.length };
    }

    const obsIds = new Set(rec.observations.map((o) => o.observationId));
    let restoredCount = 0;
    for (const obs of nextObservations) {
      if (!obsIds.has(obs.observationId)) {
        rec.observations.push(obs);
        obsIds.add(obs.observationId);
        restoredCount++;
      }
    }
    const eventIds = new Set(rec.checkInEvents.map((e) => e.eventId));
    for (const evt of nextEvents) {
      if (!eventIds.has(evt.eventId)) {
        rec.checkInEvents.push(evt);
        eventIds.add(evt.eventId);
      }
    }
    const refIds = new Set(rec.references.map((r) => r.referenceId));
    for (const ref of nextRefs) {
      if (!refIds.has(ref.referenceId)) {
        rec.references.push(ref);
        refIds.add(ref.referenceId);
      }
    }
    const insightIds = new Set(rec.insights.map((i) => i.insightId));
    for (const ins of nextInsights) {
      if (!insightIds.has(ins.insightId)) {
        rec.insights.push(ins);
        insightIds.add(ins.insightId);
      }
    }
    return { restoredCount };
  }

  async listAuditEvents(workspaceId: string): Promise<AuditEvent[]> {
    const rec = this.requireWorkspace(workspaceId);
    return clone(rec.auditEvents);
  }

  async wipeWorkspaceData(workspaceId: string): Promise<void> {
    this.assertWriteAllowed('wipeWorkspaceData');
    const rec = this.requireWorkspace(workspaceId);
    rec.observations = [];
    rec.drafts = [];
    rec.checkInEvents = [];
    rec.references = [];
    rec.schedules = [];
    rec.insights = [];
    rec.actionReviews = [];
    rec.auditEvents = [];
    rec.receipts.clear();
    rec.importBatches.clear();
  }
}
