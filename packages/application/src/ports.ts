import type {
  ActionReview,
  AuditEvent,
  BackupBundle,
  CheckInDraft,
  CheckInEvent,
  CommitCheckInInput,
  CommitCheckInReceipt,
  EncryptedVaultEnvelope,
  Insight,
  MetricSchedule,
  Observation,
  PersonalReference,
  Workspace,
} from '@crewsignal/shared';

export interface StorageHealth {
  backend: 'memory' | 'indexeddb' | 'sqlite';
  durable: boolean;
  isMemoryOnly: boolean;
  available: boolean;
  quotaBytes?: number;
  usedBytes?: number;
  message?: string;
}

export interface WorkspaceBundle {
  workspace: Workspace;
  observations: Observation[];
  drafts: CheckInDraft[];
  checkInEvents: CheckInEvent[];
  references: PersonalReference[];
  schedules: MetricSchedule[];
  recovery?: Record<string, unknown>[];
  corrections?: Record<string, unknown>[];
  clockHistory?: Record<string, unknown>[];
  insights: Insight[];
  actionReviews: ActionReview[];
  auditEvents: AuditEvent[];
}

export interface StoragePort {
  /** True when the adapter is memory-only and must never confirm a durable save. */
  readonly isMemoryOnly?: boolean;
  getStatus(): Promise<StorageHealth>;
  listWorkspaces(profileId?: string): Promise<Workspace[]>;
  saveRecovery?(workspaceId: string, entry: Record<string, unknown>): Promise<void>;
  saveWorkspace(workspace: Workspace): Promise<Workspace>;
  deleteWorkspace(workspaceId: string): Promise<void>;
  loadWorkspaceBundle(workspaceId: string): Promise<WorkspaceBundle>;
  saveDraft(workspaceId: string, draft: CheckInDraft): Promise<CheckInDraft>;
  deleteDraft(workspaceId: string, draftId: string): Promise<void>;
  commitCheckIn(input: CommitCheckInInput): Promise<CommitCheckInReceipt>;
  getOperationReceipt(
    workspaceId: string,
    operationId: string,
  ): Promise<CommitCheckInReceipt | null>;
  upsertPersonalReference(
    workspaceId: string,
    ref: PersonalReference,
  ): Promise<PersonalReference>;
  deletePersonalReference(workspaceId: string, referenceId: string): Promise<void>;
  upsertSchedule(workspaceId: string, schedule: MetricSchedule): Promise<MetricSchedule>;
  recordActionReview(workspaceId: string, review: ActionReview): Promise<ActionReview>;
  commitBatchObservations(
    workspaceId: string,
    observations: Observation[],
    batchId: string,
    options?: { replaceObservationIds?: readonly string[] },
  ): Promise<{ inserted: number; skipped: number }>;
  markObservationSuperseded?(
    workspaceId: string,
    observationId: string,
    supersededById: string,
  ): Promise<void>;
  getVaultMetadata?(): Promise<VaultMetadata | null>;
  saveVaultMetadata?(metadata: VaultMetadata): Promise<void>;
  clearVaultMetadata?(): Promise<void>;
  restoreBackup(
    workspaceId: string,
    bundle: BackupBundle,
    mode: 'merge' | 'replace',
  ): Promise<{ restoredCount: number }>;
  listAuditEvents(workspaceId: string): Promise<AuditEvent[]>;
  wipeWorkspaceData(workspaceId: string): Promise<void>;
}

export interface VaultMetadata {
  format: 'crewsignal-vault-meta-v1';
  algorithm: 'AES-GCM';
  kdf: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
  saltBase64: string;
  verificationEnvelope: EncryptedVaultEnvelope;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface VaultMetadataStore {
  load(): Promise<VaultMetadata | null>;
  save(metadata: VaultMetadata, seal?: (json: string) => Promise<EncryptedVaultEnvelope>): Promise<void>;
  clear(): Promise<void>;
}

export interface VaultStatus {
  unlocked: boolean;
  configured?: boolean;
  autoLockMinutes: number;
  lastActivityAtMs: number | null;
  lockedReason?: 'initial' | 'manual_lock' | 'auto_lock' | 'key_wiped';
  iterations: number;
}

export interface CryptoPort {
  isUnlocked(): boolean;
  isConfigured?(): boolean;
  hydrateMetadata?(): Promise<boolean>;
  getStatus(): VaultStatus;
  unlock(passphrase: string): Promise<void>;
  lock(): void;
  wipeSessionKey(): void;
  touchActivity(): void;
  checkAutoLock(): boolean;
  getAutoLockMinutes(): number;
  setAutoLockMinutes(minutes: number): void;
  encryptPayload(plaintextJson: string): Promise<EncryptedVaultEnvelope>;
  decryptPayload(envelope: EncryptedVaultEnvelope): Promise<string>;
  sealBackup(plaintextJson: string, passphrase: string): Promise<EncryptedVaultEnvelope>;
  openBackup(envelope: EncryptedVaultEnvelope, passphrase: string): Promise<string>;
  formatRecoveryGuidance(): string;
}

export interface ClockPort {
  nowIso(): string;
  nowMs(): number;
  localTimezone(): string;
}

export class SystemClock implements ClockPort {
  nowIso(): string {
    return new Date().toISOString();
  }

  nowMs(): number {
    return Date.now();
  }

  localTimezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }
}

export interface FileSaveOptions {
  suggestedName: string;
  content: string;
  mimeType: string;
  extensions?: string[];
}

export interface FileOpenOptions {
  acceptExtensions?: string[];
  acceptMimeTypes?: string[];
  maxBytes?: number;
}

export interface FileOpenResult {
  name: string;
  content: string;
  byteLength: number;
}

export interface FilePort {
  saveTextFile(opts: FileSaveOptions): Promise<{ saved: boolean; location?: string }>;
  openTextFile(opts?: FileOpenOptions): Promise<FileOpenResult | null>;
}

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export interface ReminderDeliveryLimits {
  supportsBackgroundScheduling: boolean;
  supportsExactTiming: boolean;
  requiresAppOpen: boolean;
  maxScheduledCount: number | null;
  note: string;
}

export interface LocalReminderOptions {
  id: string;
  title: string;
  body: string;
  scheduledAtUtc?: string;
}

export interface NotificationPort {
  getPermission(): Promise<NotificationPermissionState>;
  requestPermission(): Promise<NotificationPermissionState>;
  showLocalReminder(opts: LocalReminderOptions): Promise<{ delivered: boolean; reason?: string }>;
  getDeliveryLimits(): ReminderDeliveryLimits;
}

export type StorageErrorCode =
  | 'STORAGE_UNAVAILABLE'
  | 'MEMORY_ONLY_REJECTED'
  | 'LOCK_CONTENTION'
  | 'INTERRUPTED_WRITE'
  | 'STORAGE_DENIED'
  | 'DISK_QUOTA_EXCEEDED'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'STALE_REVISION'
  | 'FOREIGN_WORKSPACE';

export class StorageUnavailableError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string) {
    super(message);
    this.name = 'StorageUnavailableError';
    this.code = code;
  }
}
