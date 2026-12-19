import { invoke } from "@tauri-apps/api/core";
import type {
  CryptoPort,
  FilePort,
  NotificationPort,
  StorageHealth,
  StoragePort,
  VaultMetadata,
  VaultMetadataStore,
  WorkspaceBundle,
} from "@crewsignal/application";
import {
  EncryptedVaultEnvelopeSchema,
  type ActionReview,
  type AuditEvent,
  type BackupBundle,
  type CheckInDraft,
  type CommitCheckInInput,
  type CommitCheckInReceipt,
  type EncryptedVaultEnvelope,
  type MetricId,
  type MetricSchedule,
  type Observation,
  type PersonalReference,
  type Workspace,
} from "@crewsignal/shared";
import {
  desktopBridge,
  isTauriRuntime,
  profileConfigToRecord,
  type ActionReviewRecord,
  type ClockHistoryEntry,
} from "./desktopBridge";

const DESKTOP_VAULT_META_KEY = "crewsignal-desktop-vault-meta-v1";

export function createDesktopVaultMetadataStore(): VaultMetadataStore {
  return {
    async load() {
      const native = isTauriRuntime() ? await invoke<string | null>("vault_metadata") : null;
      const raw = native ?? window.localStorage.getItem(DESKTOP_VAULT_META_KEY);
      return raw === null ? null : JSON.parse(raw) as VaultMetadata;
    },
    async save(metadata, seal) {
      if (!isTauriRuntime()) {
        window.localStorage.setItem(DESKTOP_VAULT_META_KEY, JSON.stringify(metadata));
        return;
      }
      if (!seal) throw new Error("Vault initialization requires encryption.");
      const original = await invoke<string[]>("vault_snapshot");
      const sealed = await Promise.all(original.map(async raw => {
        const record = JSON.parse(raw);
        if (isEnvelopeHolder(record)) throw new Error("Existing encrypted records require the original vault.");
        const { workspaceId, observationId, draftId, revision, metricId, profileId } = record ?? {};
        return JSON.stringify({
          workspaceId, observationId, draftId, revision, metricId, profileId,
          __encryptedEnvelope: await seal(raw),
        });
      }));
      await invoke("initialize_vault", { original, sealed, metadata: JSON.stringify(metadata) });
    },
    async clear() {
      if (isTauriRuntime() && await invoke("vault_metadata")) {
        throw new Error("Cannot remove recovery metadata while an encrypted database exists.");
      }
      window.localStorage.removeItem(DESKTOP_VAULT_META_KEY);
    },
  };
}

export interface DesktopStorageAdapterOptions {
  /**
   * Explicitly allow the non-Tauri browser mock store to report `durable: true`.
   * Ignored in production Tauri runtime where real SQLite availability is required.
   */
  allowMockDurability?: boolean;
  /** Optional shared WebCryptoVault port for client-side payload encryption before SQLite storage. */
  cryptoPort?: CryptoPort;
  /** Optional persistent store for non-secret vault salt and verification metadata. */
  metadataStore?: VaultMetadataStore;
}

type MaybeEncryptedObservation = Observation & {
  __encryptedEnvelope?: EncryptedVaultEnvelope;
};

type MaybeEncryptedDraft = CheckInDraft & {
  __encryptedEnvelope?: EncryptedVaultEnvelope;
};

function isEnvelopeHolder(value: unknown): value is { __encryptedEnvelope: EncryptedVaultEnvelope } {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    "__encryptedEnvelope" in (value as Record<string, unknown>) &&
    (value as Record<string, unknown>).__encryptedEnvelope !== undefined
  );
}

function toActionReviewRecord(workspaceId: string, review: ActionReview): ActionReviewRecord {
  return {
    reviewId: review.reviewId,
    profileId: workspaceId,
    actionId: review.actionId,
    observationId: review.insightId ?? review.actionId,
    referenceVersion: null,
    ruleVersion: "1.0.0",
    sourceVersion: "1.0.0",
    reviewedAtUtc: review.reviewedAtUtc,
    reviewed: review.decision === "acknowledged" || review.decision === "dismissed",
  };
}

export class DesktopStorageAdapter implements StoragePort {
  private readonly allowMockDurability: boolean;
  private readonly cryptoPort?: CryptoPort;
  private readonly metadataStore?: VaultMetadataStore;

  constructor(options: DesktopStorageAdapterOptions = {}) {
    this.allowMockDurability = options.allowMockDurability ?? false;
    this.cryptoPort = options.cryptoPort;
    this.metadataStore = options.metadataStore;
  }

  async getVaultMetadata(): Promise<VaultMetadata | null> {
    return this.metadataStore ? this.metadataStore.load() : null;
  }

  async saveVaultMetadata(metadata: VaultMetadata): Promise<void> {
    if (this.metadataStore) {
      await this.metadataStore.save(metadata);
    }
  }

  async clearVaultMetadata(): Promise<void> {
    if (this.metadataStore) {
      await this.metadataStore.clear();
    }
  }

  private async isVaultConfigured(): Promise<boolean> {
    if (this.cryptoPort?.isConfigured?.()) {
      return true;
    }
    const meta = await this.getVaultMetadata();
    return meta !== null;
  }

  private async assertVaultUnlockedForWrite(): Promise<void> {
    if (!this.cryptoPort || this.cryptoPort.isUnlocked()) {
      return;
    }
    const status = this.cryptoPort.getStatus();
    const lockedExplicitly =
      status.lockedReason === "manual_lock" ||
      status.lockedReason === "auto_lock" ||
      status.lockedReason === "key_wiped";
    if (lockedExplicitly || (await this.isVaultConfigured())) {
      throw {
        code: "encryption_locked",
        message: "Vault is locked. Unlock with your passphrase before saving or modifying records.",
      };
    }
  }

  private async maybeEncryptObservation(obs: Observation): Promise<Observation> {
    await this.assertVaultUnlockedForWrite();
    if (!this.cryptoPort || !this.cryptoPort.isUnlocked()) {
      return obs;
    }
    const envelope = await this.cryptoPort.encryptPayload(JSON.stringify(obs));
    const parsed = EncryptedVaultEnvelopeSchema.parse(envelope);
    const wrapped: MaybeEncryptedObservation = {
      ...obs,
      entered: obs.entered.kind === "blood_pressure"
        ? { kind: "blood_pressure", systolic: 0, diastolic: 0, unit: "mmHg", precision: 0 }
        : obs.entered.kind === "sleep_duration"
          ? { kind: "sleep_duration", durationMinutes: 0, reportedNoSleep: false, unit: "min" }
          : obs.entered.kind === "physical_activity"
            ? { kind: "physical_activity", minutes: 0, activityType: "aerobic", unit: "min", precision: 0 }
            : obs.entered.kind === "mood_ordinal"
              ? { ...obs.entered, score: 3, label: "Neutral" }
              : obs.entered.kind === "fatigue_ordinal"
                ? { ...obs.entered, score: 3, label: "Moderately fatigued" }
                : { ...obs.entered, value: 0 },
      canonical: obs.canonical.kind === "blood_pressure"
        ? { kind: "blood_pressure", systolic: 0, diastolic: 0, unit: "mmHg", precision: 0, conversionVersion: obs.canonical.conversionVersion }
        : obs.canonical.kind === "sleep_duration"
          ? { kind: "sleep_duration", durationMinutes: 0, reportedNoSleep: false, unit: "min", conversionVersion: obs.canonical.conversionVersion }
          : obs.canonical.kind === "physical_activity"
            ? { kind: "physical_activity", minutes: 0, activityType: "aerobic", unit: "min", precision: 0, conversionVersion: obs.canonical.conversionVersion }
            : obs.canonical.kind === "mood_ordinal"
              ? { ...obs.canonical, score: 3, label: "Neutral" }
              : obs.canonical.kind === "fatigue_ordinal"
                ? { ...obs.canonical, score: 3, label: "Moderately fatigued" }
                : { ...obs.canonical, value: 0 },
      note: null,
      qualityNote: null,
      correctionHistory: [],
      __encryptedEnvelope: parsed,
    };
    return wrapped;
  }

  private async maybeDecryptObservation(obs: Observation): Promise<Observation> {
    if (!isEnvelopeHolder(obs)) {
      return obs;
    }
    if (!this.cryptoPort || !this.cryptoPort.isUnlocked()) {
      throw {
        code: "encryption_locked",
        message: "Encrypted desktop record cannot be read while vault is locked.",
      };
    }
    const parsed = EncryptedVaultEnvelopeSchema.parse(obs.__encryptedEnvelope);
    const json = await this.cryptoPort.decryptPayload(parsed);
    return JSON.parse(json) as Observation;
  }

  private async maybeEncryptDraft(draft: CheckInDraft): Promise<CheckInDraft> {
    await this.assertVaultUnlockedForWrite();
    if (!this.cryptoPort || !this.cryptoPort.isUnlocked()) {
      return draft;
    }
    const envelope = await this.cryptoPort.encryptPayload(JSON.stringify(draft));
    const parsed = EncryptedVaultEnvelopeSchema.parse(envelope);
    const wrapped: MaybeEncryptedDraft = {
      ...draft,
      rawFields: { primary: "", moodScore: null },
      entries: undefined,
      note: "",
      normalizedCandidate: null,
      __encryptedEnvelope: parsed,
    };
    return wrapped;
  }

  private async maybeDecryptDraft(draft: CheckInDraft): Promise<CheckInDraft> {
    if (!isEnvelopeHolder(draft)) {
      return draft;
    }
    if (!this.cryptoPort || !this.cryptoPort.isUnlocked()) {
      throw {
        code: "encryption_locked",
        message: "Encrypted desktop draft cannot be read while vault is locked.",
      };
    }
    const parsed = EncryptedVaultEnvelopeSchema.parse(draft.__encryptedEnvelope);
    const json = await this.cryptoPort.decryptPayload(parsed);
    return JSON.parse(json) as CheckInDraft;
  }

  async getStatus(): Promise<StorageHealth> {
    const status = await desktopBridge.getStorageStatus();
    const durable = status.available && (isTauriRuntime() || this.allowMockDurability);
    return {
      backend: isTauriRuntime() ? "sqlite" : "memory",
      available: status.available,
      durable,
      isMemoryOnly: !isTauriRuntime(),
      message: status.message ?? undefined,
    };
  }

  async listWorkspaces(profileId?: string): Promise<Workspace[]> {
    return desktopBridge.listWorkspaces(profileId);
  }

  private async protectRecovery(entry: Record<string, unknown>) {
    await this.assertVaultUnlockedForWrite();
    return this.cryptoPort?.isUnlocked()
      ? { __encryptedEnvelope: await this.cryptoPort.encryptPayload(JSON.stringify(entry)) }
      : entry;
  }

  async saveRecovery(workspaceId: string, entry: Record<string, unknown>): Promise<void> {
    await invoke("save_recovery", { workspaceId, payload: await this.protectRecovery(entry) });
  }

  async saveWorkspace(workspace: Workspace): Promise<Workspace> {
    const health = await this.getStatus();
    if (!health.available) {
      throw {
        code: "STORAGE_UNAVAILABLE",
        message: health.message ?? "Local storage is unavailable. Workspace was not saved.",
      };
    }
    return desktopBridge.saveWorkspace(workspace);
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    await this.assertVaultUnlockedForWrite();
    return desktopBridge.deleteWorkspace(workspaceId);
  }

  async loadWorkspaceBundle(workspaceId: string): Promise<WorkspaceBundle> {
    await this.assertVaultUnlockedForWrite();
    const bundle = await desktopBridge.loadWorkspaceBundle(workspaceId);
    if (!bundle.workspace) {
      throw {
        code: "WORKSPACE_NOT_FOUND",
        message: `Workspace ${workspaceId} was not found.`,
      };
    }
    const recovery = await Promise.all((bundle.recovery ?? []).map(async row => {
      if (!isEnvelopeHolder(row)) return row;
      if (!this.cryptoPort?.isUnlocked()) throw new Error("Vault is locked.");
      return JSON.parse(await this.cryptoPort.decryptPayload(row.__encryptedEnvelope)) as Record<string, unknown>;
    }));
    const observations = await Promise.all(
      bundle.observations.map((obs) => this.maybeDecryptObservation(obs)),
    );
    const drafts = await Promise.all(
      bundle.drafts.map((draft) => this.maybeDecryptDraft(draft)),
    );
    return {
      workspace: bundle.workspace,
      recovery,
      observations,
      drafts,
      checkInEvents: bundle.checkinEvents,
      references: bundle.references,
      schedules: bundle.schedules.map((s) => ({ ...s.schedule, metricId: s.metricId })),
      clockHistory: bundle.clockHistory.map(entry => ({ ...entry })),
      corrections: await Promise.all(bundle.corrections.map(async entry => {
        const { previousPayload, newPayload, previous, next, ...rest } = entry as Record<string, unknown>;
        return {
          ...rest,
          previousPayload: await this.maybeDecryptObservation((previousPayload ?? previous) as Observation),
          newPayload: await this.maybeDecryptObservation((newPayload ?? next) as Observation),
        };
      })),
      insights: [],
      actionReviews: bundle.actionReviews.map((r) => ({
        reviewId: r.reviewId,
        profileId: r.profileId ?? workspaceId,
        workspaceId,
        actionId: r.actionId,
        insightId: r.observationId || undefined,
        decision: r.reviewed ? ("acknowledged" as const) : ("recheck" as const),
        reviewedAtUtc: r.reviewedAtUtc,
      })),
      auditEvents: bundle.auditEvents,
    };
  }

  async saveDraft(workspaceId: string, draft: CheckInDraft): Promise<CheckInDraft> {
    const health = await this.getStatus();
    if (!health.available) {
      throw {
        code: "STORAGE_UNAVAILABLE",
        message: health.message ?? "Local storage is unavailable. Draft was not saved.",
      };
    }
    const scopedDraft: CheckInDraft = {
      ...draft,
      workspaceId: draft.workspaceId ?? workspaceId,
    };
    const encryptedDraft = await this.maybeEncryptDraft(scopedDraft);
    const result = await desktopBridge.saveDraft(workspaceId, encryptedDraft);
    if (isTauriRuntime() && !result.retained) {
      throw {
        code: "DRAFT_NOT_DURABLE",
        message: "Draft could not be persisted to local storage. Refusing memory-only confirmation.",
      };
    }
    return scopedDraft;
  }

  async deleteDraft(workspaceId: string, draftId: string): Promise<void> {
    await this.assertVaultUnlockedForWrite();
    await desktopBridge.deleteDraft(workspaceId, draftId);
  }

  async commitCheckIn(input: CommitCheckInInput): Promise<CommitCheckInReceipt> {
    const health = await this.getStatus();
    if (!health.available) {
      throw {
        code: "STORAGE_UNAVAILABLE",
        message: health.message ?? "Local storage is unavailable. Check-in was not committed.",
      };
    }
    if (isTauriRuntime() && !health.durable) {
      throw {
        code: "STORAGE_NOT_DURABLE",
        message: "Local storage is not durable. Refusing memory-only check-in commit.",
      };
    }
    await this.assertVaultUnlockedForWrite();
    const preparedReadings = await Promise.all(
      input.readings.map(async (r) => ({
        ...r,
        observation: await this.maybeEncryptObservation(r.observation),
      })),
    );
    return desktopBridge.commitCheckIn({ ...input, readings: preparedReadings });
  }

  async getOperationReceipt(
    workspaceId: string,
    operationId: string,
  ): Promise<CommitCheckInReceipt | null> {
    return desktopBridge.getOperationReceipt(workspaceId, operationId);
  }

  async upsertPersonalReference(
    workspaceId: string,
    ref: PersonalReference,
  ): Promise<PersonalReference> {
    await this.assertVaultUnlockedForWrite();
    const scopedRef: PersonalReference = {
      ...ref,
      workspaceId: ref.workspaceId ?? workspaceId,
    };
    return desktopBridge.upsertPersonalReference(workspaceId, scopedRef);
  }

  async deletePersonalReference(workspaceId: string, referenceId: string): Promise<void> {
    await this.assertVaultUnlockedForWrite();
    const bundle = await desktopBridge.loadWorkspaceBundle(workspaceId);
    const target = bundle.references.find((r) => r.referenceId === referenceId);
    if (!target) return;
    await desktopBridge.upsertPersonalReference(workspaceId, {
      ...target,
      workspaceId,
      status: "superseded",
    });
  }

  async upsertSchedule(
    workspaceId: string,
    schedule: MetricSchedule & { metricId?: MetricId },
  ): Promise<MetricSchedule> {
    await this.assertVaultUnlockedForWrite();
    const metricId = schedule.metricId;
    if (!metricId) {
      throw {
        code: "SCHEDULE_METRIC_REQUIRED",
        message: "Schedule metricId is required to persist a desktop schedule.",
      };
    }
    const scopedSchedule: MetricSchedule = {
      ...schedule,
      workspaceId: schedule.workspaceId ?? workspaceId,
    };
    await desktopBridge.upsertSchedule(workspaceId, metricId, scopedSchedule);
    return scopedSchedule;
  }

  async recordActionReview(
    workspaceId: string,
    review: ActionReview,
  ): Promise<ActionReview> {
    await this.assertVaultUnlockedForWrite();
    const scopedReview: ActionReview = {
      ...review,
      workspaceId: review.workspaceId ?? workspaceId,
    };
    await desktopBridge.recordActionReview(workspaceId, toActionReviewRecord(workspaceId, scopedReview));
    return scopedReview;
  }

  async commitBatchObservations(
    workspaceId: string,
    observations: Observation[],
    batchId: string,
    options?: { replaceObservationIds?: readonly string[] },
  ): Promise<{ inserted: number; skipped: number }> {
    await this.assertVaultUnlockedForWrite();
    const replaceSet = new Set(options?.replaceObservationIds ?? []);
    const existingById = new Map<string, Observation>();
    if (replaceSet.size > 0) {
      const bundle = await this.loadWorkspaceBundle(workspaceId);
      for (const existing of bundle.observations) {
        existingById.set(existing.observationId, await this.maybeEncryptObservation(existing));
      }
    }
    const preparedObs = await Promise.all(
      observations.map((obs) =>
        this.maybeEncryptObservation({
          ...obs,
          workspaceId: obs.workspaceId ?? workspaceId,
        }),
      ),
    );
    if ([...replaceSet].some(id => !existingById.has(id))) throw new Error("CSV conflict target no longer exists.");
    const newObservations = preparedObs.filter((o) => !replaceSet.has(o.observationId));
    const nowIso = new Date().toISOString();
    const conflictReplacements = preparedObs
      .filter((o) => replaceSet.has(o.observationId))
      .map((newPayload) => ({
        observationId: newPayload.observationId,
        previousPayload: existingById.get(newPayload.observationId) ?? newPayload,
        newPayload,
        reason: "CSV import conflict resolved using imported whole entry",
        correctedAt: nowIso,
      }));
    const result = await desktopBridge.commitCsvBatch({
      profileId: workspaceId,
      batchId,
      newObservations,
      conflictReplacements,
      summary: { source: "application_adapter", count: preparedObs.length },
    });
    const written = result.insertedCount + result.replacedCount;
    return {
      inserted: written,
      skipped: Math.max(0, preparedObs.length - written),
    };
  }

  async restoreBackup(
    workspaceId: string,
    bundle: BackupBundle,
    mode: "merge" | "replace",
  ): Promise<{ restoredCount: number }> {
    await this.assertVaultUnlockedForWrite();
    const target = (await this.listWorkspaces()).find(w => w.workspaceId === workspaceId);
    if (!target) throw new Error("Workspace not found.");
    const encryptedObs = await Promise.all(
      bundle.observations.map((o) => this.maybeEncryptObservation({ ...o, workspaceId, profileId: target.profileId })),
    );
    const corrections = await Promise.all((bundle.history?.corrections ?? []).map(async entry => {
      const { previousPayload, newPayload, previous, next, ...rest } = entry;
      return {
        ...rest,
        previousPayload: await this.maybeEncryptObservation((previousPayload ?? previous) as Observation),
        newPayload: await this.maybeEncryptObservation((newPayload ?? next) as Observation),
      };
    }));
    const profileRecord = profileConfigToRecord(bundle.profile, bundle.exportedAtUtc);
    const result = await desktopBridge.restoreBackup({
      recovery: await Promise.all((bundle.history?.recovery ?? []).map(async (entry, index): Promise<[string, unknown]> =>
        [bundle.exportedAtUtc + ":" + index, await this.protectRecovery(entry)])),
      targetMode: mode === "merge" ? "merge_profile" : "replace_profile",
      targetProfileId: workspaceId,
      profile: profileRecord,
      observations: encryptedObs,
      corrections,
      checkinEvents: bundle.checkInEvents.map(e => ({ ...e, workspaceId, profileId: target.profileId })),
      references: bundle.references.map(r => ({ ...r, workspaceId, profileId: target.profileId })),
      actionReviews: (bundle.history?.actionReviews ?? []).map(r => toActionReviewRecord(workspaceId, r as ActionReview)),
      schedules: Object.entries(bundle.profile.schedules).flatMap(([id, schedule]) =>
        schedule ? [{ metricId: id as MetricId, schedule: { ...schedule, workspaceId, metricId: id as MetricId } }] : []),
      clockHistory: (bundle.history?.clockHistory ?? []) as unknown as ClockHistoryEntry[],
    });
    return { restoredCount: result.observationCount };
  }

  async listAuditEvents(workspaceId: string): Promise<AuditEvent[]> {
    return desktopBridge.listAuditEvents(workspaceId);
  }

  async wipeWorkspaceData(workspaceId: string): Promise<void> {
    await this.assertVaultUnlockedForWrite();
    if (isTauriRuntime()) {
      await invoke("wipe_workspace_data", { workspaceId });
      return;
    }
    const workspace = (await this.listWorkspaces()).find(w => w.workspaceId === workspaceId);
    if (workspace) {
      await desktopBridge.deleteWorkspace(workspaceId);
      await desktopBridge.saveWorkspace(workspace);
    }
  }
}

export class DesktopFileAdapter implements FilePort {
  async saveTextFile(opts: {
    suggestedName: string;
    content: string;
    mimeType: string;
    extensions?: string[];
  }): Promise<{ saved: boolean; location?: string }> {
    const res = await desktopBridge.saveExportFile({
      defaultFileName: opts.suggestedName,
      filterName: opts.mimeType || "Text",
      extensions: opts.extensions ?? ["json"],
      content: opts.content,
    });
    return {
      saved: res.status === "saved",
      location: res.path ?? undefined,
    };
  }

  async openTextFile(opts?: {
    acceptExtensions?: string[];
    acceptMimeTypes?: string[];
    maxBytes?: number;
  }): Promise<{ name: string; content: string; byteLength: number } | null> {
    const res = await desktopBridge.openImportFile({
      filterName: "Import",
      extensions: opts?.acceptExtensions ?? ["json", "csv"],
    });
    if (res.status !== "loaded" || typeof res.content !== "string") {
      return null;
    }
    return {
      name: res.path ?? "import",
      content: res.content,
      byteLength: new TextEncoder().encode(res.content).byteLength,
    };
  }
}

export class DesktopNotificationAdapter implements NotificationPort {
  private permission: "granted" | "denied" | "default" = "default";

  async getPermission(): Promise<"granted" | "denied" | "default"> {
    if (typeof Notification !== "undefined") {
      return Notification.permission;
    }
    return this.permission;
  }

  async requestPermission(): Promise<"granted" | "denied" | "default"> {
    if (typeof Notification !== "undefined" && typeof Notification.requestPermission === "function") {
      const next = await Notification.requestPermission();
      this.permission = next;
      return next;
    }
    this.permission = "denied";
    return this.permission;
  }

  async showLocalReminder(opts: { id: string; title: string; body: string; scheduledAtUtc?: string }): Promise<{
    delivered: boolean;
    reason?: string;
  }> {
    const permission = await this.getPermission();
    if (permission !== "granted") {
      return { delivered: false, reason: "permission_not_granted" };
    }
    if (typeof Notification !== "undefined") {
      new Notification(opts.title, { body: opts.body, tag: opts.id });
      return { delivered: true };
    }
    return { delivered: false, reason: "notification_api_unavailable" };
  }

  getDeliveryLimits() {
    return {
      supportsBackgroundScheduling: isTauriRuntime(),
      supportsExactTiming: isTauriRuntime(),
      requiresAppOpen: !isTauriRuntime(),
      maxScheduledCount: isTauriRuntime() ? 64 : 8,
      note: isTauriRuntime()
        ? "Desktop reminders require OS notification permission and may be delayed by OS power saving."
        : "Browser preview reminders only fire while the app window is open.",
    };
  }
}
