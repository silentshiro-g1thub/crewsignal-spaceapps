import type {
  CryptoPort,
  StorageHealth,
  StoragePort,
  VaultMetadata,
  WorkspaceBundle,
} from '@crewsignal/application';
import {
  ActionReviewSchema,
  BackupBundleSchema,
  CheckInDraftSchema,
  CommitCheckInInputSchema,
  EncryptedVaultEnvelopeSchema,
  ObservationSchema,
  PersonalReferenceSchema,
  WorkspaceSchema,
  planCommitCheckIn,
  type ActionReview,
  type AuditEvent,
  type BackupBundle,
  type CheckInDraft,
  type CheckInEvent,
  type CommitCheckInInput,
  type CommitCheckInReceipt,
  type CommitCheckInSkip,
  type EncryptedVaultEnvelope,
  type MetricSchedule,
  type Observation,
  type PersonalReference,
  type Workspace,
} from '@crewsignal/shared';

export const DEFAULT_DB_NAME = 'crewsignal_v1';
export const DEFAULT_DB_VERSION = 3;
const VAULT_META_KEY = 'vault_metadata';

const SCOPED_STORE_ID_FIELDS: Readonly<Record<string, string>> = {
  observations: 'observationId',
  drafts: 'draftId',
  checkin_events: 'eventId',
  personal_references: 'referenceId',
  action_reviews: 'reviewId',
  audit_events: 'auditEventId',
};

function makeScopedKey(workspaceId: string, recordId: string): string {
  return `${workspaceId}::${recordId}`;
}

function stripStorageKey<T>(record: T): T {
  if (!record || typeof record !== 'object') {
    return record;
  }
  if (!Object.prototype.hasOwnProperty.call(record, 'storageKey')) {
    return record;
  }
  const copy = { ...(record as Record<string, unknown>) };
  delete copy.storageKey;
  return copy as T;
}

export const STORE_NAMES = {
  workspaces: 'workspaces',
  observations: 'observations',
  drafts: 'drafts',
  checkInEvents: 'checkin_events',
  personalReferences: 'personal_references',
  schedules: 'schedules',
  actionReviews: 'action_reviews',
  history: 'workspace_history',
  auditEvents: 'audit_events',
  operationReceipts: 'operation_receipts',
  meta: 'meta',
} as const;

export type StorageFaultKind =
  | 'lockContention'
  | 'interruptedWrite'
  | 'storageDenied'
  | 'quotaExceeded';

export type StorageFaultStage =
  | 'open'
  | 'before_commit'
  | 'during_commit'
  | 'write';

export type StorageErrorCode =
  | 'unavailable'
  | 'denied'
  | 'quota_exceeded'
  | 'lock_contention'
  | 'interrupted_write'
  | 'validation_error'
  | 'not_found'
  | 'foreign_workspace'
  | 'stale_revision'
  | 'encryption_locked'
  | 'conflict';

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
  }
}

export interface IndexedDbStorageOptions {
  dbName?: string;
  dbVersion?: number;
  idbFactory?: IDBFactory;
  cryptoPort?: CryptoPort;
  nowIso?: () => string;
  faultInjector?: (
    stage: StorageFaultStage,
    context?: { operationId?: string; workspaceId?: string; store?: string },
  ) => StorageFaultKind | null | undefined;
}

interface EncryptedRecord<TMeta extends Record<string, unknown>> {
  __encrypted: true;
  meta: TMeta;
  envelope: EncryptedVaultEnvelope;
}

interface ReceiptRecord {
  receiptKey: string;
  workspaceId: string;
  operationId: string;
  receipt: CommitCheckInReceipt;
}

interface ScheduleRecord extends MetricSchedule {
  scheduleKey: string;
  workspaceId: string;
}

function makeReceiptKey(workspaceId: string, operationId: string): string {
  return `${workspaceId}::${operationId}`;
}

function makeScheduleKey(workspaceId: string, schedule: MetricSchedule): string {
  const rec = schedule as Record<string, unknown>;
  if (typeof rec.scheduleId === 'string' && rec.scheduleId.length > 0) {
    return `${workspaceId}::${rec.scheduleId}`;
  }
  if (typeof rec.metricId === 'string' && rec.metricId.length > 0) {
    return `${workspaceId}::${rec.metricId}`;
  }
  return `${workspaceId}::${schedule.configuredAtUtc}`;
}

function isEncryptedRecord(value: unknown): value is EncryptedRecord<Record<string, unknown>> {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return rec.__encrypted === true && rec.envelope !== undefined;
}

function faultToStorageError(fault: StorageFaultKind, contextMessage?: string): StorageError {
  const suffix = contextMessage ? ` (${contextMessage})` : '';
  switch (fault) {
    case 'lockContention':
      return new StorageError(
        'lock_contention',
        `Storage is locked by another operation or tab${suffix}. Nothing was saved.`,
      );
    case 'interruptedWrite':
      return new StorageError(
        'interrupted_write',
        `Write was interrupted before commit${suffix}. All changes were rolled back.`,
      );
    case 'storageDenied':
      return new StorageError(
        'denied',
        `Browser denied access to IndexedDB storage${suffix}. No memory-only save was confirmed.`,
      );
    case 'quotaExceeded':
      return new StorageError(
        'quota_exceeded',
        `Device storage quota exceeded${suffix}. All changes were rolled back.`,
      );
  }
}

function mapDomException(err: unknown, fallbackMessage: string): StorageError {
  if (err instanceof StorageError) {
    return err;
  }
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name)
      : '';
  const message =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message)
      : fallbackMessage;

  if (name === 'QuotaExceededError') {
    return new StorageError('quota_exceeded', message || 'Storage quota exceeded.', {
      cause: err,
    });
  }
  if (name === 'SecurityError' || name === 'InvalidAccessError') {
    return new StorageError('denied', message || 'IndexedDB access denied.', {
      cause: err,
    });
  }
  if (name === 'TransactionInactiveError' || name === 'AbortError') {
    return new StorageError('interrupted_write', message || 'Transaction aborted.', {
      cause: err,
    });
  }
  return new StorageError('unavailable', message || fallbackMessage, { cause: err });
}

function classifyValidationErrors(errors: string[]): StorageErrorCode {
  const joined = errors.join(' ').toLowerCase();
  if (joined.includes('foreign workspace') || joined.includes('does not match')) {
    return 'foreign_workspace';
  }
  if (joined.includes('stale draft revision')) {
    return 'stale_revision';
  }
  if (joined.includes('not found')) {
    return 'not_found';
  }
  return 'validation_error';
}

function toHHMM(iso: string): string {
  const match = /T(\d{2}:\d{2})/.exec(iso);
  return match?.[1] ?? '00:00';
}

function mapSkipToCheckInEvent(
  skip: CommitCheckInSkip,
  workspaceId: string,
  profileId: string,
  committedAtUtc: string,
  committedCountInSession: number,
): CheckInEvent {
  // Intentionally omits any numeric value field.
  return {
    eventId: skip.eventId,
    profileId,
    workspaceId,
    eventType: skip.kind === 'unavailable' ? 'measurement_unavailable' : 'check_in_skipped',
    metricId: skip.metric,
    reason: skip.reason ?? null,
    attemptedAtUtc: skip.createdAt,
    attemptedMissionDay: 1,
    attemptedTimeLabel: toHHMM(skip.createdAt),
    missionEpochUtc: skip.createdAt,
    keptDraftId: null,
    committedCountInSession,
    recordedAtUtc: committedAtUtc,
  };
}

function ensureStoreWithIndex(
  db: IDBDatabase,
  name: string,
  keyPath: string,
  indexName?: string,
  indexKeyPath?: string,
): void {
  if (!db.objectStoreNames.contains(name)) {
    const store = db.createObjectStore(name, { keyPath });
    if (indexName && indexKeyPath) {
      store.createIndex(indexName, indexKeyPath, { unique: false });
    }
  }
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(mapDomException(request.error, 'IndexedDB request failed.'));
  });
}

function awaitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(mapDomException(tx.error, 'IndexedDB transaction failed.'));
    tx.onabort = () =>
      reject(mapDomException(tx.error, 'IndexedDB transaction aborted.'));
  });
}

function assertNoRawSkipValues(input: unknown): void {
  if (!input || typeof input !== 'object') {
    return;
  }
  const skipped = (input as { skipped?: unknown }).skipped;
  if (!Array.isArray(skipped)) {
    return;
  }
  for (let i = 0; i < skipped.length; i++) {
    const item = skipped[i];
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(rec, 'value') && rec.value !== undefined) {
        throw new StorageError(
          'validation_error',
          `Skipped entry[${i}] (${String(rec.eventId ?? 'unknown')}) must not carry a numeric value.`,
        );
      }
    }
  }
}

export class IndexedDbStorageAdapter implements StoragePort {
  readonly dbName: string;
  readonly dbVersion: number;
  private readonly idbFactory: IDBFactory | undefined;
  private readonly cryptoPort: CryptoPort | undefined;
  private readonly nowIso: () => string;
  private readonly faultInjector: IndexedDbStorageOptions['faultInjector'];
  private db: IDBDatabase | null = null;
  private openPromise: Promise<IDBDatabase> | null = null;

  constructor(options: IndexedDbStorageOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_DB_NAME;
    this.dbVersion = options.dbVersion ?? DEFAULT_DB_VERSION;
    this.idbFactory = options.idbFactory ?? globalThis.indexedDB;
    this.cryptoPort = options.cryptoPort;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
    this.faultInjector = options.faultInjector;
  }

  private checkFault(
    stage: StorageFaultStage,
    context?: { operationId?: string; workspaceId?: string; store?: string },
  ): StorageFaultKind | null {
    const fault = this.faultInjector?.(stage, context);
    return fault ?? null;
  }

  private async openDb(): Promise<IDBDatabase> {
    const openFault = this.checkFault('open');
    if (openFault) {
      throw faultToStorageError(openFault, 'open');
    }

    if (this.db) {
      return this.db;
    }

    if (!this.idbFactory) {
      throw new StorageError(
        'unavailable',
        'IndexedDB is unavailable in this environment. No memory-only save was confirmed.',
      );
    }

    if (this.openPromise) {
      return this.openPromise;
    }

    this.openPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = this.idbFactory!.open(this.dbName, this.dbVersion);
      } catch (err) {
        this.openPromise = null;
        reject(mapDomException(err, 'Failed to open IndexedDB database.'));
        return;
      }

      request.onupgradeneeded = () => {
        const db = request.result;
        const tx = request.transaction;
        ensureStoreWithIndex(db, STORE_NAMES.history, 'storageKey', 'by_workspace', 'workspaceId');
        ensureStoreWithIndex(db, STORE_NAMES.workspaces, 'workspaceId');
        ensureStoreWithIndex(
          db,
          STORE_NAMES.schedules,
          'scheduleKey',
          'by_workspace',
          'workspaceId',
        );
        ensureStoreWithIndex(
          db,
          STORE_NAMES.operationReceipts,
          'receiptKey',
          'by_workspace',
          'workspaceId',
        );
        ensureStoreWithIndex(db, STORE_NAMES.meta, 'key');

        const scopedEntries = Object.entries(SCOPED_STORE_ID_FIELDS);
        const storesToMigrate: Array<{ storeName: string; idField: string }> = [];

        for (const [storeName, idField] of scopedEntries) {
          if (!db.objectStoreNames.contains(storeName)) {
            ensureStoreWithIndex(db, storeName, 'storageKey', 'by_workspace', 'workspaceId');
          } else if (tx && tx.objectStore(storeName).keyPath !== 'storageKey') {
            storesToMigrate.push({ storeName, idField });
          }
        }

        if (storesToMigrate.length === 0 || !tx) {
          return;
        }

        // Safely migrate v1 globally-keyed records to workspace-scoped `storageKey` inside the versionchange transaction.
        const snapshots = new Map<string, Array<Record<string, unknown>>>();
        let loadedCount = 0;

        for (const { storeName, idField } of storesToMigrate) {
          const oldStore = tx.objectStore(storeName);
          const getAllReq = oldStore.getAll();
          getAllReq.onsuccess = () => {
            const rawRows = (getAllReq.result ?? []) as Array<Record<string, unknown>>;
            const migratedRows = rawRows.map((row) => {
              const meta = isEncryptedRecord(row) ? (row.meta as Record<string, unknown>) : row;
              const wsId =
                typeof meta.workspaceId === 'string' && meta.workspaceId.length > 0
                  ? meta.workspaceId
                  : typeof row.workspaceId === 'string' && row.workspaceId.length > 0
                    ? row.workspaceId
                    : 'default';
              const rawId =
                typeof meta[idField] === 'string' && (meta[idField] as string).length > 0
                  ? (meta[idField] as string)
                  : typeof row[idField] === 'string' && (row[idField] as string).length > 0
                    ? (row[idField] as string)
                    : String(Math.random());
              const storageKey = makeScopedKey(wsId, rawId);
              if (isEncryptedRecord(row)) {
                return {
                  ...row,
                  storageKey,
                  workspaceId: wsId,
                  meta: { ...meta, storageKey, workspaceId: wsId },
                };
              }
              return { ...row, storageKey, workspaceId: wsId };
            });
            snapshots.set(storeName, migratedRows);
            loadedCount += 1;

            if (loadedCount === storesToMigrate.length) {
              for (const entry of storesToMigrate) {
                db.deleteObjectStore(entry.storeName);
                const nextStore = db.createObjectStore(entry.storeName, {
                  keyPath: 'storageKey',
                });
                nextStore.createIndex('by_workspace', 'workspaceId', { unique: false });
                for (const record of snapshots.get(entry.storeName) ?? []) {
                  nextStore.put(record);
                }
              }
            }
          };
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          if (this.db === db) {
            this.db = null;
          }
        };
        this.db = db;
        this.openPromise = null;
        resolve(db);
      };

      request.onerror = () => {
        this.openPromise = null;
        reject(mapDomException(request.error, 'Failed to open IndexedDB database.'));
      };

      request.onblocked = () => {
        this.openPromise = null;
        reject(
          new StorageError(
            'lock_contention',
            'IndexedDB upgrade is blocked by another open tab or connection.',
          ),
        );
      };
    });

    return this.openPromise;
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.openPromise = null;
  }

  async getVaultMetadata(): Promise<VaultMetadata | null> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.meta, 'readonly');
    const rec = await requestToPromise<{ key: string; value: VaultMetadata } | undefined>(
      tx.objectStore(STORE_NAMES.meta).get(VAULT_META_KEY),
    );
    await awaitTransaction(tx);
    return rec?.value ?? null;
  }

  async saveVaultMetadata(
    metadata: VaultMetadata,
    seal?: (json: string) => Promise<EncryptedVaultEnvelope>,
  ): Promise<void> {
    const db = await this.openDb();
    const stores = [STORE_NAMES.observations, STORE_NAMES.drafts, STORE_NAMES.history];
    // WebCrypto yields outside the IndexedDB transaction. Compare the original
    // records again inside the write transaction before publishing the vault.
    const read = db.transaction(stores);
    const snapshots = await Promise.all(stores.map(async (name) => {
      const rows = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const req = read.objectStore(name).getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const records = await Promise.all(rows.map(async (row) => {
        if (!seal || isEncryptedRecord(row)) throw new Error('Cannot initialize vault over existing records.');
        const { storageKey, workspaceId, revision, observationId, draftId } = row;
        const meta = { storageKey, workspaceId, revision, observationId, draftId };
        const envelope = await seal(JSON.stringify(stripStorageKey(row)));
        return { ...meta, __encrypted: true, meta, envelope };
      }));
      return { name, rows, records };
    }));
    const tx = db.transaction([...stores, STORE_NAMES.meta], 'readwrite');
    const done = awaitTransaction(tx);
    for (const { name, rows, records } of snapshots) {
      const store = tx.objectStore(name);
      const current = store.getAll();
      current.onsuccess = () => {
        if (JSON.stringify(current.result) !== JSON.stringify(rows)) {
          tx.abort();
          return;
        }
        for (const record of records) store.put(record);
      };
    }
    tx.objectStore(STORE_NAMES.meta).add({ key: VAULT_META_KEY, value: metadata });
    await done;
  }

  async clearVaultMetadata(): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.meta, 'readwrite');
    tx.objectStore(STORE_NAMES.meta).delete(VAULT_META_KEY);
    await awaitTransaction(tx);
  }

  private async isVaultConfiguredInStorage(): Promise<boolean> {
    if (this.cryptoPort?.isConfigured?.()) {
      return true;
    }
    return (await this.getVaultMetadata()) !== null;
  }

  private async assertVaultUnlockedForWrite(): Promise<void> {
    if (!this.cryptoPort) {
      return;
    }
    if (this.cryptoPort.isUnlocked()) {
      return;
    }
    const status = this.cryptoPort.getStatus();
    const wasLockedExplicitly =
      status.lockedReason === 'manual_lock' ||
      status.lockedReason === 'auto_lock' ||
      status.lockedReason === 'key_wiped';
    const configured = wasLockedExplicitly || (await this.isVaultConfiguredInStorage());
    if (configured) {
      throw new StorageError(
        'encryption_locked',
        'Vault is locked. Unlock with your passphrase before saving or modifying records.',
      );
    }
  }

  private async maybeEncryptRecord<T extends Record<string, unknown>, TMeta extends Record<string, unknown>>(
    payload: T,
    meta: TMeta,
  ): Promise<(T & { storageKey?: unknown }) | (TMeta & EncryptedRecord<TMeta>)> {
    await this.assertVaultUnlockedForWrite();
    if (!this.cryptoPort || !this.cryptoPort.isUnlocked()) {
      return { ...payload, ...(meta.storageKey !== undefined ? { storageKey: meta.storageKey } : {}) };
    }
    const envelope = (await this.cryptoPort.encryptPayload(
      JSON.stringify(payload),
    )) as EncryptedVaultEnvelope;
    const parsedEnvelope = EncryptedVaultEnvelopeSchema.parse(envelope);
    return {
      ...meta,
      __encrypted: true,
      meta,
      envelope: parsedEnvelope,
    };
  }

  private async maybeDecryptRecord<T>(record: unknown): Promise<T> {
    if (!isEncryptedRecord(record)) {
      return stripStorageKey(record as T);
    }
    if (!this.cryptoPort || !this.cryptoPort.isUnlocked()) {
      throw new StorageError(
        'encryption_locked',
        'Encrypted record cannot be read while vault is locked.',
      );
    }
    const parsedEnvelope = EncryptedVaultEnvelopeSchema.parse(record.envelope);
    const decrypted = await this.cryptoPort.decryptPayload(parsedEnvelope);
    if (typeof decrypted === 'string') {
      return stripStorageKey(JSON.parse(decrypted) as T);
    }
    return stripStorageKey(decrypted as T);
  }

  private extractDraftMeta(raw: unknown): {
    draftId: string;
    workspaceId?: string;
    revision?: number;
  } | null {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    if (isEncryptedRecord(raw)) {
      const meta = raw.meta as Record<string, unknown>;
      if (typeof meta.draftId !== 'string') {
        return null;
      }
      return {
        draftId: meta.draftId,
        workspaceId: typeof meta.workspaceId === 'string' ? meta.workspaceId : undefined,
        revision: typeof meta.revision === 'number' ? meta.revision : undefined,
      };
    }
    const rec = raw as Record<string, unknown>;
    if (typeof rec.draftId !== 'string') {
      return null;
    }
    return {
      draftId: rec.draftId,
      workspaceId: typeof rec.workspaceId === 'string' ? rec.workspaceId : undefined,
      revision: typeof rec.revision === 'number' ? rec.revision : undefined,
    };
  }

  async getStatus(): Promise<StorageHealth> {
    try {
      await this.openDb();
      return {
        backend: 'indexeddb',
        durable: true,
        isMemoryOnly: false,
        available: true,
        message: `IndexedDB (${this.dbName} v${this.dbVersion})`,
      };
    } catch (err) {
      const mapped = mapDomException(err, 'IndexedDB is unavailable.');
      return {
        backend: 'indexeddb',
        durable: false,
        isMemoryOnly: false,
        available: false,
        message: mapped.message,
      };
    }
  }

  async listWorkspaces(profileId?: string): Promise<Workspace[]> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.workspaces, 'readonly');
    const all = await requestToPromise<Workspace[]>(
      tx.objectStore(STORE_NAMES.workspaces).getAll(),
    );
    await awaitTransaction(tx);
    return profileId ? all.filter((w) => w.profileId === profileId) : all;
  }

  async saveRecovery(workspaceId: string, entry: Record<string, unknown>): Promise<void> {
    const storageKey = makeScopedKey(workspaceId, 'legacy');
    const row = await this.maybeEncryptRecord({ workspaceId, recovery: [entry] }, { storageKey, workspaceId });
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.history, 'readwrite');
    tx.objectStore(STORE_NAMES.history).add(row);
    await awaitTransaction(tx);
  }

  async saveWorkspace(workspace: Workspace): Promise<Workspace> {
    await this.assertVaultUnlockedForWrite();
    const parsed = WorkspaceSchema.safeParse(workspace);
    if (!parsed.success) {
      throw new StorageError(
        'validation_error',
        `Invalid workspace: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    const writeFault = this.checkFault('write', {
      workspaceId: parsed.data.workspaceId,
      store: STORE_NAMES.workspaces,
    });
    if (writeFault) {
      throw faultToStorageError(writeFault, 'saveWorkspace');
    }

    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.workspaces, 'readwrite');
    tx.objectStore(STORE_NAMES.workspaces).put(parsed.data);
    await awaitTransaction(tx);
    return parsed.data;
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    await this.wipeWorkspaceData(workspaceId);
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.workspaces, 'readwrite');
    tx.objectStore(STORE_NAMES.workspaces).delete(workspaceId);
    await awaitTransaction(tx);
  }

  async loadWorkspaceBundle(workspaceId: string): Promise<WorkspaceBundle> {
    await this.assertVaultUnlockedForWrite();
    const db = await this.openDb();
    const storeNames = [
      STORE_NAMES.history,
      STORE_NAMES.workspaces,
      STORE_NAMES.observations,
      STORE_NAMES.drafts,
      STORE_NAMES.checkInEvents,
      STORE_NAMES.personalReferences,
      STORE_NAMES.schedules,
      STORE_NAMES.actionReviews,
      STORE_NAMES.auditEvents,
    ];
    const tx = db.transaction(storeNames, 'readonly');

    const [
      workspace,
      rawObservations,
      rawDrafts,
      rawEvents,
      rawRefs,
      rawSchedules,
      rawReviews,
      rawAudits,
      rawHistory,
    ] = await Promise.all([
      requestToPromise<Workspace | undefined>(
        tx.objectStore(STORE_NAMES.workspaces).get(workspaceId),
      ),
      requestToPromise<unknown[]>(
        tx.objectStore(STORE_NAMES.observations).index('by_workspace').getAll(workspaceId),
      ),
      requestToPromise<unknown[]>(
        tx.objectStore(STORE_NAMES.drafts).index('by_workspace').getAll(workspaceId),
      ),
      requestToPromise<CheckInEvent[]>(
        tx.objectStore(STORE_NAMES.checkInEvents).index('by_workspace').getAll(workspaceId),
      ),
      requestToPromise<PersonalReference[]>(
        tx
          .objectStore(STORE_NAMES.personalReferences)
          .index('by_workspace')
          .getAll(workspaceId),
      ),
      requestToPromise<ScheduleRecord[]>(
        tx.objectStore(STORE_NAMES.schedules).index('by_workspace').getAll(workspaceId),
      ),
      requestToPromise<ActionReview[]>(
        tx.objectStore(STORE_NAMES.actionReviews).index('by_workspace').getAll(workspaceId),
      ),
      requestToPromise<AuditEvent[]>(
        tx.objectStore(STORE_NAMES.auditEvents).index('by_workspace').getAll(workspaceId),
      ),
      requestToPromise<unknown[]>(tx.objectStore(STORE_NAMES.history).index('by_workspace').getAll(workspaceId)),
    ]);

    await awaitTransaction(tx);

    if (!workspace) {
      throw new StorageError('not_found', `Workspace "${workspaceId}" was not found.`);
    }

    const observations = await Promise.all(
      rawObservations.map((r) => this.maybeDecryptRecord<Observation>(r)),
    );
    const drafts = await Promise.all(
      rawDrafts.map((r) => this.maybeDecryptRecord<CheckInDraft>(r)),
    );
    const history = await Promise.all(rawHistory.map(row => this.maybeDecryptRecord<
      Pick<WorkspaceBundle, 'clockHistory' | 'corrections' | 'recovery' | 'insights'>
    >(row)));
    const checkInEvents = rawEvents.map((e) => stripStorageKey(e));
    const references = rawRefs.map((r) => stripStorageKey(r));
    const actionReviews = rawReviews.map((r) => stripStorageKey(r));
    const auditEvents = rawAudits.map((a) => stripStorageKey(a));
    const schedules: MetricSchedule[] = rawSchedules.map(({ scheduleKey: _k, ...rest }) => rest);

    return {
      workspace,
      observations,
      drafts,
      checkInEvents,
      references,
      schedules,
      insights: history.flatMap(h => h.insights ?? []),
      corrections: history.flatMap(h => h.corrections ?? []),
      clockHistory: history.flatMap(h => h.clockHistory ?? []),
      recovery: history.flatMap(h => h.recovery ?? []),
      actionReviews,
      auditEvents,
    };
  }

  async saveDraft(workspaceId: string, draft: CheckInDraft): Promise<CheckInDraft> {
    const parsed = CheckInDraftSchema.safeParse(draft);
    if (!parsed.success) {
      throw new StorageError(
        'validation_error',
        `Invalid draft: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    if (parsed.data.workspaceId !== undefined && parsed.data.workspaceId !== workspaceId) {
      throw new StorageError(
        'foreign_workspace',
        `Draft "${parsed.data.draftId}" belongs to workspace "${parsed.data.workspaceId}", expected "${workspaceId}".`,
      );
    }

    const writeFault = this.checkFault('write', {
      workspaceId,
      store: STORE_NAMES.drafts,
    });
    if (writeFault) {
      throw faultToStorageError(writeFault, 'saveDraft');
    }

    const normalized: CheckInDraft = {
      ...parsed.data,
      workspaceId,
      revision: parsed.data.revision ?? 1,
    };

    const storageKey = makeScopedKey(workspaceId, normalized.draftId);
    const prepared = await this.maybeEncryptRecord(normalized, {
      storageKey,
      draftId: normalized.draftId,
      workspaceId,
      revision: normalized.revision ?? 1,
    });

    const db = await this.openDb();
    const tx = db.transaction([STORE_NAMES.workspaces, STORE_NAMES.drafts], 'readwrite');
    const completion = awaitTransaction(tx);

    const wsReq = tx.objectStore(STORE_NAMES.workspaces).get(workspaceId);
    wsReq.onsuccess = () => {
      if (!wsReq.result) {
        tx.abort();
        return;
      }
      tx.objectStore(STORE_NAMES.drafts).put(prepared);
    };

    try {
      await completion;
    } catch (err) {
      if (err instanceof StorageError && err.code === 'interrupted_write') {
        throw new StorageError(
          'not_found',
          `Workspace "${workspaceId}" was not found for draft "${normalized.draftId}".`,
          { cause: err },
        );
      }
      throw err;
    }

    return normalized;
  }

  async deleteDraft(workspaceId: string, draftId: string): Promise<void> {
    await this.assertVaultUnlockedForWrite();
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.drafts, 'readwrite');
    let rejected: StorageError | null = null;
    const completion = awaitTransaction(tx);

    const store = tx.objectStore(STORE_NAMES.drafts);
    const scopedKey = makeScopedKey(workspaceId, draftId);
    const getReq = store.get(scopedKey);
    getReq.onsuccess = () => {
      const meta = this.extractDraftMeta(getReq.result);
      if (!meta) {
        return;
      }
      if (meta.workspaceId !== undefined && meta.workspaceId !== workspaceId) {
        rejected = new StorageError(
          'foreign_workspace',
          `Draft "${draftId}" belongs to workspace "${meta.workspaceId}", expected "${workspaceId}".`,
        );
        tx.abort();
        return;
      }
      store.delete(scopedKey);
    };

    try {
      await completion;
    } catch (err) {
      if (rejected) {
        throw rejected;
      }
      throw err;
    }
  }

  async commitCheckIn(input: CommitCheckInInput): Promise<CommitCheckInReceipt> {
    // Reject skips with numeric values before Zod strips or rejects.
    assertNoRawSkipValues(input);

    const parsed = CommitCheckInInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new StorageError(
        'validation_error',
        `Invalid check-in submission: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    const validInput = parsed.data;
    const receiptKey = makeReceiptKey(validInput.workspaceId, validInput.operationId);
    const committedAtUtc = this.nowIso();

    // Prepare encrypted payloads BEFORE opening the IDB transaction so async
    // crypto never causes IndexedDB auto-commit mid-transaction.
    await this.assertVaultUnlockedForWrite();
    const preparedObservations = new Map<string, unknown>();
    for (const entry of validInput.readings) {
      const normalizedObs: Observation = {
        ...entry.observation,
        workspaceId: validInput.workspaceId,
        revision: entry.observation.revision ?? 1,
      };
      const record = await this.maybeEncryptRecord(normalizedObs, {
        storageKey: makeScopedKey(validInput.workspaceId, normalizedObs.observationId),
        observationId: normalizedObs.observationId,
        workspaceId: validInput.workspaceId,
        revision: normalizedObs.revision ?? 1,
      });
      preparedObservations.set(normalizedObs.observationId, record);
    }

    const db = await this.openDb();

    return new Promise<CommitCheckInReceipt>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(
          [
            STORE_NAMES.workspaces,
            STORE_NAMES.observations,
            STORE_NAMES.checkInEvents,
            STORE_NAMES.drafts,
            STORE_NAMES.auditEvents,
            STORE_NAMES.operationReceipts,
          ],
          'readwrite',
        );
      } catch (err) {
        reject(mapDomException(err, 'Failed to start check-in transaction.'));
        return;
      }

      let outcomeReceipt: CommitCheckInReceipt | null = null;
      let abortReason: StorageError | null = null;

      const abortWith = (error: StorageError) => {
        abortReason = error;
        try {
          tx.abort();
        } catch {
          // Ignore if already aborting.
        }
      };

      tx.oncomplete = () => {
        if (outcomeReceipt) {
          resolve(outcomeReceipt);
        } else {
          reject(
            abortReason ??
              new StorageError('interrupted_write', 'Transaction finished without a receipt.'),
          );
        }
      };

      tx.onerror = () => {
        reject(
          abortReason ??
            mapDomException(tx.error, 'Check-in transaction failed and was rolled back.'),
        );
      };

      tx.onabort = () => {
        reject(
          abortReason ??
            mapDomException(tx.error, 'Check-in transaction aborted and was rolled back.'),
        );
      };

      const receiptsStore = tx.objectStore(STORE_NAMES.operationReceipts);
      const workspacesStore = tx.objectStore(STORE_NAMES.workspaces);
      const draftsStore = tx.objectStore(STORE_NAMES.drafts);
      const observationsStore = tx.objectStore(STORE_NAMES.observations);
      const eventsStore = tx.objectStore(STORE_NAMES.checkInEvents);
      const auditStore = tx.objectStore(STORE_NAMES.auditEvents);

      // Step 1: Check idempotency receipt first.
      const receiptReq = receiptsStore.get(receiptKey);
      receiptReq.onerror = () =>
        abortWith(mapDomException(receiptReq.error, 'Failed to read operation receipt.'));
      receiptReq.onsuccess = () => {
        const existingReceiptRec = receiptReq.result as ReceiptRecord | undefined;
        if (existingReceiptRec) {
          outcomeReceipt = {
            ...existingReceiptRec.receipt,
            replayed: true,
          };
          return;
        }

        // Step 2: Verify workspace exists.
        const wsReq = workspacesStore.get(validInput.workspaceId);
        wsReq.onerror = () =>
          abortWith(mapDomException(wsReq.error, 'Failed to verify workspace.'));
        wsReq.onsuccess = () => {
          const workspace = wsReq.result as Workspace | undefined;
          if (!workspace) {
            abortWith(
              new StorageError(
                'not_found',
                `Workspace "${validInput.workspaceId}" does not exist.`,
              ),
            );
            return;
          }

          const checkObservationsAndCommit = (existingDraft: CheckInDraft | null | undefined) => {
            const existingObservationIds = new Set<string>();
            const readingsToCheck = validInput.readings;
            let checkedCount = 0;

            const proceedToPlan = () => {
              const plan = planCommitCheckIn(validInput, {
                committedAtUtc,
                existingDraft,
                existingReceipt: null,
                existingObservationIds,
              });

              if (!plan.ok) {
                abortWith(
                  new StorageError(
                    classifyValidationErrors(plan.errors),
                    plan.errors.join(' '),
                  ),
                );
                return;
              }

              try {
                // Insert observations.
                for (const obs of plan.observationsToInsert) {
                  const record =
                    preparedObservations.get(obs.observationId) ?? {
                      ...obs,
                      storageKey: makeScopedKey(validInput.workspaceId, obs.observationId),
                    };
                  observationsStore.put(record);
                }

                // Simulate mid-write fault after observations are queued to prove full rollback.
                const duringFault = this.checkFault('during_commit', {
                  operationId: validInput.operationId,
                  workspaceId: validInput.workspaceId,
                });
                if (duringFault) {
                  abortWith(faultToStorageError(duringFault, 'during_commit'));
                  return;
                }

                // Insert skip/unavailable events (no numeric values).
                for (const skip of plan.skipsToInsert) {
                  const event = mapSkipToCheckInEvent(
                    skip,
                    validInput.workspaceId,
                    workspace.profileId,
                    committedAtUtc,
                    plan.observationsToInsert.length,
                  );
                  eventsStore.put({
                    ...event,
                    storageKey: makeScopedKey(validInput.workspaceId, event.eventId),
                  });
                }

                // Close draft if referenced.
                if (plan.draftToCloseId !== undefined) {
                  draftsStore.delete(makeScopedKey(validInput.workspaceId, plan.draftToCloseId));
                }

                // Write audit events.
                for (const auditEvent of plan.auditEvents) {
                  auditStore.put({
                    ...auditEvent,
                    storageKey: makeScopedKey(validInput.workspaceId, auditEvent.auditEventId),
                  });
                }

                // Write idempotency receipt.
                const receiptRecord: ReceiptRecord = {
                  receiptKey,
                  workspaceId: validInput.workspaceId,
                  operationId: validInput.operationId,
                  receipt: plan.receipt,
                };
                receiptsStore.put(receiptRecord);

                // Final pre-commit fault check (simulates crash right before commit).
                const beforeCommitFault = this.checkFault('before_commit', {
                  operationId: validInput.operationId,
                  workspaceId: validInput.workspaceId,
                });
                if (beforeCommitFault) {
                  abortWith(faultToStorageError(beforeCommitFault, 'before_commit'));
                  return;
                }

                outcomeReceipt = plan.receipt;
              } catch (err) {
                abortWith(mapDomException(err, 'Failed to write check-in records.'));
              }
            };

            if (readingsToCheck.length === 0) {
              proceedToPlan();
              return;
            }

            for (const entry of readingsToCheck) {
              const obsId = entry.observation.observationId;
              const obsReq = observationsStore.get(
                makeScopedKey(validInput.workspaceId, obsId),
              );
              obsReq.onerror = () =>
                abortWith(mapDomException(obsReq.error, `Failed to check observation "${obsId}".`));
              obsReq.onsuccess = () => {
                if (obsReq.result !== undefined) {
                  existingObservationIds.add(obsId);
                }
                checkedCount += 1;
                if (checkedCount === readingsToCheck.length) {
                  proceedToPlan();
                }
              };
            }
          };

          // Step 3: Verify draft if provided (ownership + revision).
          if (validInput.draftId !== undefined) {
            const draftReq = draftsStore.get(
              makeScopedKey(validInput.workspaceId, validInput.draftId),
            );
            draftReq.onerror = () =>
              abortWith(mapDomException(draftReq.error, 'Failed to load draft.'));
            draftReq.onsuccess = () => {
              const meta = this.extractDraftMeta(draftReq.result);
              if (!meta) {
                abortWith(
                  new StorageError(
                    'not_found',
                    `Referenced draft "${validInput.draftId}" was not found.`,
                  ),
                );
                return;
              }
              if (meta.workspaceId !== undefined && meta.workspaceId !== validInput.workspaceId) {
                abortWith(
                  new StorageError(
                    'foreign_workspace',
                    `Draft "${meta.draftId}" belongs to foreign workspace "${meta.workspaceId}" (expected "${validInput.workspaceId}").`,
                  ),
                );
                return;
              }
              const currentRevision = meta.revision ?? 1;
              if (
                validInput.expectedRevision !== undefined &&
                currentRevision !== validInput.expectedRevision
              ) {
                abortWith(
                  new StorageError(
                    'stale_revision',
                    `Stale draft revision for "${meta.draftId}": expected ${validInput.expectedRevision}, found ${currentRevision}.`,
                  ),
                );
                return;
              }
              const draftStub = {
                draftId: meta.draftId,
                workspaceId: meta.workspaceId,
                revision: currentRevision,
              } as CheckInDraft;
              checkObservationsAndCommit(draftStub);
            };
          } else {
            checkObservationsAndCommit(undefined);
          }
        };
      };
    });
  }

  async getOperationReceipt(
    workspaceId: string,
    operationId: string,
  ): Promise<CommitCheckInReceipt | null> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.operationReceipts, 'readonly');
    const record = await requestToPromise<ReceiptRecord | undefined>(
      tx.objectStore(STORE_NAMES.operationReceipts).get(makeReceiptKey(workspaceId, operationId)),
    );
    await awaitTransaction(tx);
    return record ? record.receipt : null;
  }

  async upsertPersonalReference(
    workspaceId: string,
    ref: PersonalReference,
  ): Promise<PersonalReference> {
    const parsed = PersonalReferenceSchema.safeParse(ref);
    if (!parsed.success) {
      throw new StorageError(
        'validation_error',
        `Invalid personal reference: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }
    if (parsed.data.workspaceId !== undefined && parsed.data.workspaceId !== workspaceId) {
      throw new StorageError(
        'foreign_workspace',
        `Reference "${parsed.data.referenceId}" belongs to workspace "${parsed.data.workspaceId}", expected "${workspaceId}".`,
      );
    }
    await this.assertVaultUnlockedForWrite();
    const normalized: PersonalReference = { ...parsed.data, workspaceId };
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.personalReferences, 'readwrite');
    tx.objectStore(STORE_NAMES.personalReferences).put({
      ...normalized,
      storageKey: makeScopedKey(workspaceId, normalized.referenceId),
    });
    await awaitTransaction(tx);
    return normalized;
  }

  async deletePersonalReference(workspaceId: string, referenceId: string): Promise<void> {
    await this.assertVaultUnlockedForWrite();
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.personalReferences, 'readwrite');
    const store = tx.objectStore(STORE_NAMES.personalReferences);
    const completion = awaitTransaction(tx);
    let rejected: StorageError | null = null;
    const scopedKey = makeScopedKey(workspaceId, referenceId);

    const req = store.get(scopedKey);
    req.onsuccess = () => {
      const existing = req.result as PersonalReference | undefined;
      if (!existing) {
        return;
      }
      if (existing.workspaceId !== undefined && existing.workspaceId !== workspaceId) {
        rejected = new StorageError(
          'foreign_workspace',
          `Reference "${referenceId}" belongs to workspace "${existing.workspaceId}", expected "${workspaceId}".`,
        );
        tx.abort();
        return;
      }
      store.delete(scopedKey);
    };

    try {
      await completion;
    } catch (err) {
      if (rejected) {
        throw rejected;
      }
      throw err;
    }
  }

  async upsertSchedule(
    workspaceId: string,
    schedule: MetricSchedule,
  ): Promise<MetricSchedule> {
    await this.assertVaultUnlockedForWrite();
    if (schedule.workspaceId !== undefined && schedule.workspaceId !== workspaceId) {
      throw new StorageError(
        'foreign_workspace',
        `Schedule belongs to workspace "${schedule.workspaceId}", expected "${workspaceId}".`,
      );
    }
    const record: ScheduleRecord = {
      ...schedule,
      workspaceId,
      scheduleKey: makeScheduleKey(workspaceId, schedule),
    };
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.schedules, 'readwrite');
    tx.objectStore(STORE_NAMES.schedules).put(record);
    await awaitTransaction(tx);
    const { scheduleKey: _k, ...result } = record;
    return result;
  }

  async recordActionReview(
    workspaceId: string,
    review: ActionReview,
  ): Promise<ActionReview> {
    const parsed = ActionReviewSchema.safeParse(review);
    if (!parsed.success) {
      throw new StorageError(
        'validation_error',
        `Invalid action review: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }
    if (parsed.data.workspaceId !== undefined && parsed.data.workspaceId !== workspaceId) {
      throw new StorageError(
        'foreign_workspace',
        `Action review "${parsed.data.reviewId}" belongs to workspace "${parsed.data.workspaceId}", expected "${workspaceId}".`,
      );
    }
    await this.assertVaultUnlockedForWrite();
    const normalized: ActionReview = { ...parsed.data, workspaceId };
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.actionReviews, 'readwrite');
    tx.objectStore(STORE_NAMES.actionReviews).put({
      ...normalized,
      storageKey: makeScopedKey(workspaceId, normalized.reviewId),
    });
    await awaitTransaction(tx);
    return normalized;
  }

  async markObservationSuperseded(
    workspaceId: string,
    observationId: string,
    _supersededById: string,
  ): Promise<void> {
    await this.assertVaultUnlockedForWrite();
    const db = await this.openDb();
    const readTx = db.transaction(STORE_NAMES.observations, 'readonly');
    const scopedKey = makeScopedKey(workspaceId, observationId);
    const existingRaw = await requestToPromise<unknown>(
      readTx.objectStore(STORE_NAMES.observations).get(scopedKey),
    );
    await awaitTransaction(readTx);
    if (!existingRaw) {
      return;
    }
    const existing = await this.maybeDecryptRecord<Observation>(existingRaw);
    const updated: Observation = {
      ...existing,
      workspaceId,
      recordStatus: 'superseded',
    };
    const prepared = await this.maybeEncryptRecord(updated, {
      storageKey: scopedKey,
      observationId: updated.observationId,
      workspaceId,
      revision: updated.revision ?? 1,
    });
    const writeTx = db.transaction(STORE_NAMES.observations, 'readwrite');
    writeTx.objectStore(STORE_NAMES.observations).put(prepared);
    await awaitTransaction(writeTx);
  }

  async commitBatchObservations(
    workspaceId: string,
    observations: Observation[],
    batchId: string,
    options?: { replaceObservationIds?: readonly string[] },
  ): Promise<{ inserted: number; skipped: number }> {
    await this.assertVaultUnlockedForWrite();
    const replaceSet = new Set(options?.replaceObservationIds ?? []);
    const prepared: Array<{ scopedKey: string; observationId: string; record: unknown }> = [];
    for (const obs of observations) {
      const parsed = ObservationSchema.safeParse(obs);
      if (!parsed.success) {
        throw new StorageError(
          'validation_error',
          `Invalid observation in batch "${batchId}": ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        );
      }
      if (parsed.data.workspaceId !== undefined && parsed.data.workspaceId !== workspaceId) {
        throw new StorageError(
          'foreign_workspace',
          `Observation "${parsed.data.observationId}" belongs to foreign workspace "${parsed.data.workspaceId}".`,
        );
      }
      const normalized: Observation = {
        ...parsed.data,
        workspaceId,
        importBatchId: parsed.data.importBatchId ?? batchId,
        revision: parsed.data.revision ?? 1,
      };
      const scopedKey = makeScopedKey(workspaceId, normalized.observationId);
      const record = await this.maybeEncryptRecord(normalized, {
        storageKey: scopedKey,
        observationId: normalized.observationId,
        workspaceId,
        revision: normalized.revision ?? 1,
      });
      prepared.push({ scopedKey, observationId: normalized.observationId, record });
    }

    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAMES.observations, 'readwrite');
      const store = tx.objectStore(STORE_NAMES.observations);
      let inserted = 0;
      let skipped = 0;

      tx.oncomplete = () => resolve({ inserted, skipped });
      tx.onerror = () =>
        reject(mapDomException(tx.error, `Batch import "${batchId}" failed.`));
      tx.onabort = () =>
        reject(mapDomException(tx.error, `Batch import "${batchId}" aborted.`));

      for (const item of prepared) {
        const checkReq = store.get(item.scopedKey);
        checkReq.onsuccess = () => {
          if (checkReq.result !== undefined && !replaceSet.has(item.observationId)) {
            skipped += 1;
          } else {
            store.put(item.record);
            inserted += 1;
          }
        };
      }
    });
  }

  async restoreBackup(
    workspaceId: string,
    bundle: BackupBundle,
    mode: 'merge' | 'replace',
  ): Promise<{ restoredCount: number }> {
    const parsed = BackupBundleSchema.safeParse(bundle);
    if (!parsed.success) {
      throw new StorageError(
        'validation_error',
        `Invalid backup bundle: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    await this.assertVaultUnlockedForWrite();
    const validBundle = parsed.data;
    const target = (await this.listWorkspaces()).find(w => w.workspaceId === workspaceId);
    if (!target) throw new StorageError('not_found', 'Restore target not found.');
    if ((target.kind === 'demo') !== (validBundle.profile.mode === 'demo')) {
      throw new StorageError('validation_error', 'Backup and workspace modes differ.');
    }
    const historyKey = makeScopedKey(workspaceId, 'backup:' + validBundle.exportedAtUtc);
    const historyRow = await this.maybeEncryptRecord({
      workspaceId, corrections: validBundle.history?.corrections ?? [],
      clockHistory: validBundle.history?.clockHistory ?? [], recovery: validBundle.history?.recovery ?? [],
      insights: validBundle.insights.map(i => ({ ...i, workspaceId, profileId: target.profileId })),
    }, { workspaceId, storageKey: historyKey });
    const restoredAtUtc = this.nowIso();

    const preparedObservations = await Promise.all(
      validBundle.observations.map(async (obs) => {
        const normalized: Observation = {
          ...obs,
          profileId: target.profileId,
          workspaceId,
          revision: obs.revision ?? 1,
        };
        const scopedKey = makeScopedKey(workspaceId, normalized.observationId);
        const record = await this.maybeEncryptRecord(normalized, {
          storageKey: scopedKey,
          observationId: normalized.observationId,
          workspaceId,
          revision: normalized.revision ?? 1,
        });
        return { scopedKey, record };
      }),
    );

    const db = await this.openDb();
    const storeNames = [
      STORE_NAMES.history,
      STORE_NAMES.schedules,
      STORE_NAMES.workspaces,
      STORE_NAMES.drafts,
      STORE_NAMES.operationReceipts,
      STORE_NAMES.observations,
      STORE_NAMES.checkInEvents,
      STORE_NAMES.personalReferences,
      STORE_NAMES.actionReviews,
      STORE_NAMES.auditEvents,
    ];

    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      let restoredCount = 0;
      let abortReason: StorageError | null = null;

      tx.oncomplete = () => resolve({ restoredCount });
      tx.onerror = () =>
        reject(abortReason ?? mapDomException(tx.error, 'Backup restore failed.'));
      tx.onabort = () =>
        reject(abortReason ?? mapDomException(tx.error, 'Backup restore aborted.'));

      const wsReq = tx.objectStore(STORE_NAMES.workspaces).get(workspaceId);
      wsReq.onsuccess = () => {
        if (!wsReq.result) {
          abortReason = new StorageError(
            'not_found',
            `Target workspace "${workspaceId}" does not exist.`,
          );
          tx.abort();
          return;
        }

        const writeRecords = () => {
          const historyStore = tx.objectStore(STORE_NAMES.history);
          const previous = historyStore.get(historyKey);
          previous.onsuccess = () => {
            if (previous.result === undefined) historyStore.put(historyRow);
          };
          const obsStore = tx.objectStore(STORE_NAMES.observations);
          const evStore = tx.objectStore(STORE_NAMES.checkInEvents);
          const refStore = tx.objectStore(STORE_NAMES.personalReferences);
          const revStore = tx.objectStore(STORE_NAMES.actionReviews);
          const auditStore = tx.objectStore(STORE_NAMES.auditEvents);

          const pendingItems: Array<{
            store: IDBObjectStore;
            scopedKey: string;
            value: unknown;
          }> = [];

          for (const [metricId, schedule] of Object.entries(validBundle.profile.schedules)) {
            if (!schedule) continue;
            const scoped = { ...schedule, workspaceId, metricId } as MetricSchedule;
            const scheduleKey = makeScheduleKey(workspaceId, scoped);
            pendingItems.push({
              store: tx.objectStore(STORE_NAMES.schedules),
              scopedKey: scheduleKey,
              value: { ...scoped, scheduleKey },
            });
          }
          for (const item of preparedObservations) {
            pendingItems.push({
              store: obsStore,
              scopedKey: item.scopedKey,
              value: item.record,
            });
          }
          for (const ev of validBundle.checkInEvents) {
            const scopedKey = makeScopedKey(workspaceId, ev.eventId);
            pendingItems.push({
              store: evStore,
              scopedKey,
              value: { ...ev, workspaceId, profileId: target.profileId, storageKey: scopedKey },
            });
          }
          for (const ref of validBundle.references) {
            const scopedKey = makeScopedKey(workspaceId, ref.referenceId);
            pendingItems.push({
              store: refStore,
              scopedKey,
              value: { ...ref, workspaceId, profileId: target.profileId, storageKey: scopedKey },
            });
          }
          for (const rawReview of validBundle.history?.actionReviews ?? []) {
            const parsedRev = ActionReviewSchema.safeParse(rawReview);
            if (parsedRev.success) {
              const scopedKey = makeScopedKey(workspaceId, parsedRev.data.reviewId);
              pendingItems.push({
                store: revStore,
                scopedKey,
                value: { ...parsedRev.data, workspaceId, profileId: target.profileId, storageKey: scopedKey },
              });
            }
          }

          const writeAudit = () => {
            const auditEventId = `audit:restore:${workspaceId}:${restoredAtUtc}:${restoredCount}`;
            const auditEvent: AuditEvent & { storageKey: string } = {
              storageKey: makeScopedKey(workspaceId, auditEventId),
              auditEventId,
              workspaceId,
              operationId: `restore:${restoredAtUtc}`,
              eventType: 'backup_restored',
              entityType: 'backup',
              entityId: validBundle.profile.profileId,
              summary: `Restored ${restoredCount} records (${mode}) from backup exported at ${validBundle.exportedAtUtc}.`,
              occurredAtUtc: restoredAtUtc,
            };
            auditStore.put(auditEvent);
          };

          if (pendingItems.length === 0) {
            writeAudit();
            return;
          }

          if (mode === 'replace') {
            for (const item of pendingItems) {
              item.store.put(item.value);
              restoredCount += 1;
            }
            writeAudit();
            return;
          }

          // Merge mode: check collisions transactionally within THIS workspace only.
          let checked = 0;
          for (const item of pendingItems) {
            const existsReq = item.store.get(item.scopedKey);
            existsReq.onsuccess = () => {
              if (existsReq.result === undefined) {
                item.store.put(item.value);
                restoredCount += 1;
              }
              checked += 1;
              if (checked === pendingItems.length) {
                writeAudit();
              }
            };
          }
        };

        if (mode === 'replace') {
          const clearTargets = [
            STORE_NAMES.history,
            STORE_NAMES.drafts,
            STORE_NAMES.operationReceipts,
            STORE_NAMES.auditEvents,
            STORE_NAMES.schedules,
            STORE_NAMES.observations,
            STORE_NAMES.checkInEvents,
            STORE_NAMES.personalReferences,
            STORE_NAMES.actionReviews,
          ];
          let cleared = 0;
          for (const name of clearTargets) {
            const store = tx.objectStore(name);
            const keyReq = store.index('by_workspace').getAllKeys(workspaceId);
            keyReq.onsuccess = () => {
              for (const key of keyReq.result) {
                store.delete(key);
              }
              cleared += 1;
              if (cleared === clearTargets.length) {
                writeRecords();
              }
            };
          }
        } else {
          writeRecords();
        }
      };
    });
  }

  async listAuditEvents(workspaceId: string): Promise<AuditEvent[]> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_NAMES.auditEvents, 'readonly');
    const events = await requestToPromise<AuditEvent[]>(
      tx.objectStore(STORE_NAMES.auditEvents).index('by_workspace').getAll(workspaceId),
    );
    await awaitTransaction(tx);
    return events.map((e) => stripStorageKey(e));
  }

  async wipeWorkspaceData(workspaceId: string): Promise<void> {
    await this.assertVaultUnlockedForWrite();
    const db = await this.openDb();
    const workspaceStores = [
      STORE_NAMES.history,
      STORE_NAMES.observations,
      STORE_NAMES.drafts,
      STORE_NAMES.checkInEvents,
      STORE_NAMES.personalReferences,
      STORE_NAMES.schedules,
      STORE_NAMES.actionReviews,
      STORE_NAMES.auditEvents,
      STORE_NAMES.operationReceipts,
    ];

    return new Promise((resolve, reject) => {
      const tx = db.transaction(workspaceStores, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(mapDomException(tx.error, `Failed to wipe workspace "${workspaceId}".`));
      tx.onabort = () =>
        reject(mapDomException(tx.error, `Wipe aborted for workspace "${workspaceId}".`));

      for (const name of workspaceStores) {
        const store = tx.objectStore(name);
        const req = store.index('by_workspace').getAllKeys(workspaceId);
        req.onsuccess = () => {
          for (const key of req.result) {
            store.delete(key);
          }
        };
      }
    });
  }
}
