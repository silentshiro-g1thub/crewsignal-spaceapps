import {
  evaluateReminderCatchUp,
  WorkspaceSchema,
  type BaselineCopyProvenance,
  type MetricSchedule,
  type PersonalReference,
  type QuietHours,
  type ReminderCatchUpResult,
  type Workspace,
  type WorkspaceKind,
} from '@crewsignal/shared';
import type { ClockPort, StoragePort } from './ports';
import { StorageUnavailableError, SystemClock } from './ports';

export interface CreateWorkspaceInput {
  workspaceId: string;
  profileId: string;
  kind: WorkspaceKind;
  name: string;
  timezone?: string;
  missionName?: string;
  missionStartUtc?: string;
  missionEndUtc?: string;
}

export interface BaselineCopyPreview {
  sourceWorkspaceId: string;
  sourceWorkspaceKind: WorkspaceKind;
  targetWorkspaceId: string;
  references: Array<{
    referenceId: string;
    metricId: PersonalReference['metricId'];
    label: string;
    version: number;
    unit: string;
    hasValue: boolean;
    alreadyCopied: boolean;
  }>;
  summary: string;
}

export interface ReminderEvaluationInput {
  workspaceId: string;
  dueAtUtc: string;
  quietHours?: QuietHours;
  snoozedUntilUtc?: string;
  maxCatchUpMinutes?: number;
}

export interface ReminderEvaluationOutput extends ReminderCatchUpResult {
  snoozed: boolean;
}

export interface WorkspaceServiceOptions {
  storage: StoragePort;
  clock?: ClockPort;
}

/**
 * Manages Everyday, Mission, and isolated Demo workspaces, explicit one-time
 * baseline copying with provenance, schedules, and quiet-hours/snooze reminder checks.
 */
export class WorkspaceService {
  private readonly storage: StoragePort;
  private readonly clock: ClockPort;
  private activeWorkspaceId: string | null = null;

  constructor(options: WorkspaceServiceOptions) {
    this.storage = options.storage;
    this.clock = options.clock ?? new SystemClock();
  }

  getActiveWorkspaceId(): string | null {
    return this.activeWorkspaceId;
  }

  async listWorkspaces(profileId?: string): Promise<Workspace[]> {
    return this.storage.listWorkspaces(profileId);
  }

  async listNonDemoWorkspaces(profileId?: string): Promise<Workspace[]> {
    const all = await this.storage.listWorkspaces(profileId);
    return all.filter((w) => w.kind !== 'demo');
  }

  async createWorkspace(input: CreateWorkspaceInput): Promise<Workspace> {
    const now = this.clock.nowIso();
    const workspace = WorkspaceSchema.parse({
      workspaceId: input.workspaceId,
      profileId: input.profileId,
      kind: input.kind,
      name: input.name,
      timezone: input.timezone ?? this.clock.localTimezone(),
      missionName: input.missionName,
      missionStartUtc: input.missionStartUtc,
      missionEndUtc: input.missionEndUtc,
      clockVersion: 1,
      createdAt: now,
      updatedAt: now,
      archived: false,
    });
    const saved = await this.storage.saveWorkspace(workspace);
    if (!this.activeWorkspaceId) {
      this.activeWorkspaceId = saved.workspaceId;
    }
    return saved;
  }

  async switchWorkspace(workspaceId: string): Promise<Workspace> {
    const all = await this.storage.listWorkspaces();
    const target = all.find((w) => w.workspaceId === workspaceId);
    if (!target) {
      throw new StorageUnavailableError(
        'NOT_FOUND',
        `Workspace "${workspaceId}" does not exist.`,
      );
    }
    if (target.archived) {
      throw new StorageUnavailableError(
        'VALIDATION_ERROR',
        `Workspace "${workspaceId}" is archived and cannot be activated.`,
      );
    }
    this.activeWorkspaceId = target.workspaceId;
    return target;
  }

  async archiveWorkspace(workspaceId: string): Promise<Workspace> {
    const all = await this.storage.listWorkspaces();
    const target = all.find((w) => w.workspaceId === workspaceId);
    if (!target) {
      throw new StorageUnavailableError(
        'NOT_FOUND',
        `Workspace "${workspaceId}" does not exist.`,
      );
    }
    const updated = await this.storage.saveWorkspace({
      ...target,
      archived: true,
      updatedAt: this.clock.nowIso(),
    });
    if (this.activeWorkspaceId === workspaceId) {
      this.activeWorkspaceId = null;
    }
    return updated;
  }

  private assertNotDemoCrossBoundary(source: Workspace, target: Workspace): void {
    if (source.kind === 'demo' || target.kind === 'demo') {
      throw new StorageUnavailableError(
        'FOREIGN_WORKSPACE',
        'Demo workspace records are strictly isolated and cannot copy baselines with Everyday or Mission workspaces.',
      );
    }
  }

  async previewBaselineCopy(
    sourceWorkspaceId: string,
    targetWorkspaceId: string,
    referenceIds?: readonly string[],
  ): Promise<BaselineCopyPreview> {
    if (sourceWorkspaceId === targetWorkspaceId) {
      throw new StorageUnavailableError(
        'VALIDATION_ERROR',
        'Source and target workspaces must be different.',
      );
    }
    const sourceBundle = await this.storage.loadWorkspaceBundle(sourceWorkspaceId);
    const targetBundle = await this.storage.loadWorkspaceBundle(targetWorkspaceId);
    this.assertNotDemoCrossBoundary(sourceBundle.workspace, targetBundle.workspace);

    const existingCopiedKeys = new Set(
      targetBundle.references
        .filter((r) => r.baselineCopyProvenance !== undefined)
        .map(
          (r) =>
            `${r.baselineCopyProvenance?.sourceWorkspaceId}:${r.baselineCopyProvenance?.sourceReferenceId}`,
        ),
    );

    const selected = referenceIds
      ? sourceBundle.references.filter((r) => referenceIds.includes(r.referenceId))
      : sourceBundle.references.filter((r) => r.status === 'active');

    const references = selected.map((ref) => ({
      referenceId: ref.referenceId,
      metricId: ref.metricId,
      label: ref.label,
      version: ref.version,
      unit: ref.unit,
      hasValue: ref.value !== null,
      alreadyCopied: existingCopiedKeys.has(`${sourceWorkspaceId}:${ref.referenceId}`),
    }));

    const copyableCount = references.filter((r) => !r.alreadyCopied).length;
    return {
      sourceWorkspaceId,
      sourceWorkspaceKind: sourceBundle.workspace.kind,
      targetWorkspaceId,
      references,
      summary: `${copyableCount} baseline reference(s) ready to copy from "${sourceBundle.workspace.name}" to "${targetBundle.workspace.name}".`,
    };
  }

  async copyBaselineOnce(params: {
    sourceWorkspaceId: string;
    targetWorkspaceId: string;
    referenceIds?: readonly string[];
    selectedSummaryKeys?: string[];
  }): Promise<PersonalReference[]> {
    const { sourceWorkspaceId, targetWorkspaceId } = params;
    if (sourceWorkspaceId === targetWorkspaceId) {
      throw new StorageUnavailableError(
        'VALIDATION_ERROR',
        'Source and target workspaces must be different.',
      );
    }
    const sourceBundle = await this.storage.loadWorkspaceBundle(sourceWorkspaceId);
    const targetBundle = await this.storage.loadWorkspaceBundle(targetWorkspaceId);
    this.assertNotDemoCrossBoundary(sourceBundle.workspace, targetBundle.workspace);

    const alreadyCopied = new Set(
      targetBundle.references
        .filter((r) => r.baselineCopyProvenance !== undefined)
        .map(
          (r) =>
            `${r.baselineCopyProvenance?.sourceWorkspaceId}:${r.baselineCopyProvenance?.sourceReferenceId}`,
        ),
    );

    const candidates = params.referenceIds
      ? sourceBundle.references.filter((r) => params.referenceIds?.includes(r.referenceId))
      : sourceBundle.references.filter((r) => r.status === 'active');

    const copied: PersonalReference[] = [];
    const copiedAt = this.clock.nowIso();

    for (const ref of candidates) {
      const key = `${sourceWorkspaceId}:${ref.referenceId}`;
      if (alreadyCopied.has(key)) {
        continue;
      }
      const provenance: BaselineCopyProvenance = {
        sourceWorkspaceId,
        sourceReferenceId: ref.referenceId,
        sourceVersion: ref.version,
        copiedAt,
        sourceKind: sourceBundle.workspace.kind,
        selectedSummaryKeys: params.selectedSummaryKeys ?? [ref.metricId],
      };
      const nextRef: PersonalReference = {
        ...ref,
        referenceId: `copy:${sourceWorkspaceId}:${ref.referenceId}:to:${targetWorkspaceId}`,
        profileId: targetBundle.workspace.profileId,
        workspaceId: targetWorkspaceId,
        revision: 1,
        selectedObservationIds: [],
        baselineCopyProvenance: provenance,
        createdAtUtc: copiedAt,
      };
      copied.push(await this.storage.upsertPersonalReference(targetWorkspaceId, nextRef));
    }

    return copied;
  }

  async removeBaseline(workspaceId: string, referenceId: string): Promise<void> {
    await this.storage.deletePersonalReference(workspaceId, referenceId);
  }

  async upsertSchedule(
    workspaceId: string,
    schedule: MetricSchedule,
  ): Promise<MetricSchedule> {
    return this.storage.upsertSchedule(workspaceId, {
      ...schedule,
      workspaceId,
    });
  }

  async evaluateReminder(
    input: ReminderEvaluationInput,
  ): Promise<ReminderEvaluationOutput> {
    const bundle = await this.storage.loadWorkspaceBundle(input.workspaceId);
    const nowUtc = this.clock.nowIso();

    if (input.snoozedUntilUtc && Date.parse(input.snoozedUntilUtc) > Date.parse(nowUtc)) {
      return {
        action: 'not_due',
        overdueMinutes: 0,
        inQuietHours: false,
        snoozed: true,
        reason: `Reminder is snoozed until ${input.snoozedUntilUtc}.`,
      };
    }

    const result = evaluateReminderCatchUp({
      dueAtUtc: input.dueAtUtc,
      nowUtc,
      timeZone: bundle.workspace.timezone,
      quietHours: input.quietHours ?? bundle.workspace.quietHours,
      maxCatchUpMinutes: input.maxCatchUpMinutes,
    });

    return {
      ...result,
      snoozed: false,
    };
  }
}
