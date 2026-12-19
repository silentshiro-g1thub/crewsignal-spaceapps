import example from '../../shared/fixtures/example-backup.json';
import win1 from '../../shared/fixtures/legacy/v01-windows.json';
import win2 from '../../shared/fixtures/legacy/v02-windows.json';
import android from '../../shared/fixtures/legacy/legacy-android-backup.json';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { InterchangeService, WebCryptoVault } from '@crewsignal/application';
import {
  CREWSIGNAL_SCHEMA_VERSION,
  FATIGUE_QUESTION_TEXT,
  FATIGUE_SCALE_ID,
  FATIGUE_SCALE_VERSION,
  type BackupBundle,
  type CheckInDraft,
  type CommitCheckInInput,
  type Observation,
  type Workspace,
} from '@crewsignal/shared';
import {
  IndexedDbStorageAdapter,
  StorageError,
  type StorageFaultKind,
} from '../src/storage/indexedDb';

const NOW_ISO = '2026-12-20T08:00:00.000Z';
const WORKSPACE_ID = 'ws-mission-alpha';
const OTHER_WORKSPACE_ID = 'ws-everyday-beta';
const PROFILE_ID = 'profile-crew-1';
const DRAFT_ID = 'draft-morning-1';
const OP_ID = 'op-checkin-001';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    workspaceId: WORKSPACE_ID,
    profileId: PROFILE_ID,
    kind: 'mission',
    name: 'Mission Alpha',
    timezone: 'UTC',
    missionName: 'Artemis Analog',
    missionStartUtc: '2026-12-01T00:00:00.000Z',
    clockVersion: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeDraft(overrides: Partial<CheckInDraft> = {}): CheckInDraft {
  return {
    draftId: DRAFT_ID,
    profileId: PROFILE_ID,
    workspaceId: WORKSPACE_ID,
    revision: 2,
    mode: 'personal',
    metricId: 'sleep',
    stage: 'review',
    rawFields: {
      primary: '',
      hours: '7',
      minutes: '15',
      moodScore: null,
      fatigueScore: null,
    },
    selectedUnit: 'min',
    rawObservedTimeText: '07:15',
    observedMissionDay: 20,
    observedTimeHHMM: '07:15',
    observedAtUtc: '2026-12-20T07:15:00.000Z',
    missionEpochUtc: '2026-12-01T00:00:00.000Z',
    originalTimezone: 'UTC',
    method: 'Self-report sleep log',
    context: 'Morning check-in',
    provenance: 'self_report',
    quality: 'valid',
    note: 'Slept steadily.',
    validationState: {
      valid: true,
      errors: {},
      firstInvalidField: null,
      announcement: null,
    },
    normalizedCandidate: {
      kind: 'sleep_duration',
      durationMinutes: 435,
      reportedNoSleep: false,
      unit: 'min',
      conversionVersion: '1.0.0',
    },
    conversionVersion: '1.0.0',
    retentionStatus: 'retained',
    commitStatus: 'uncommitted',
    committedObservationId: null,
    createdAtUtc: '2026-12-20T07:20:00.000Z',
    updatedAtUtc: '2026-12-20T07:25:00.000Z',
    ...overrides,
  };
}

function makeSleepObservation(
  overrides: Partial<Observation> = {},
): Observation {
  return {
    observationId: 'obs-sleep-1',
    profileId: PROFILE_ID,
    workspaceId: WORKSPACE_ID,
    metricId: 'sleep',
    timing: {
      kind: 'period',
      sleepType: 'main_sleep',
      endingMissionDay: 20,
      durationMinutes: 435,
      reportedAtUtc: '2026-12-20T07:15:00.000Z',
      reportedMissionDay: 20,
      reportedTimeLabel: '07:15',
      missionEpochUtc: '2026-12-01T00:00:00.000Z',
      originalTimezone: 'UTC',
      precision: 'exact_window',
      windowStartUtc: '2026-12-20T00:00:00.000Z',
      windowEndUtc: '2026-12-20T07:15:00.000Z',
      windowStartMissionDay: 20,
      windowStartTimeLabel: '00:00',
      windowEndMissionDay: 20,
      windowEndTimeLabel: '07:15',
    },
    recordedAtUtc: NOW_ISO,
    entered: {
      kind: 'sleep_duration',
      durationMinutes: 435,
      reportedNoSleep: false,
      unit: 'min',
    },
    canonical: {
      kind: 'sleep_duration',
      durationMinutes: 435,
      reportedNoSleep: false,
      unit: 'min',
      conversionVersion: '1.0.0',
    },
    method: 'Self-report sleep log',
    context: 'Morning check-in',
    provenance: 'self_report',
    quality: 'valid',
    qualityNote: null,
    note: 'Slept steadily.',
    sourceDraftId: DRAFT_ID,
    importBatchId: null,
    correctionHistory: [],
    revision: 1,
    ...overrides,
  };
}

function makeFatigueObservation(
  overrides: Partial<Observation> = {},
): Observation {
  return {
    observationId: 'obs-fatigue-1',
    profileId: PROFILE_ID,
    workspaceId: WORKSPACE_ID,
    metricId: 'fatigue',
    timing: {
      kind: 'instant',
      observedAtUtc: '2026-12-20T07:30:00.000Z',
      missionEpochUtc: '2026-12-01T00:00:00.000Z',
      missionDay: 20,
      missionTimeLabel: '07:30',
      originalTimezone: 'UTC',
      precision: 'minute',
    },
    recordedAtUtc: NOW_ISO,
    entered: {
      kind: 'fatigue_ordinal',
      score: 2,
      label: 'Mildly tired',
      scaleId: FATIGUE_SCALE_ID,
      scaleVersion: FATIGUE_SCALE_VERSION,
      questionText: FATIGUE_QUESTION_TEXT,
    },
    canonical: {
      kind: 'fatigue_ordinal',
      score: 2,
      label: 'Mildly tired',
      scaleId: FATIGUE_SCALE_ID,
      scaleVersion: FATIGUE_SCALE_VERSION,
      questionText: FATIGUE_QUESTION_TEXT,
      conversionVersion: '1.0.0',
    },
    method: 'Self-report fatigue scale',
    context: 'Morning check-in',
    provenance: 'self_report',
    quality: 'valid',
    qualityNote: null,
    note: null,
    sourceDraftId: null,
    importBatchId: null,
    correctionHistory: [],
    revision: 1,
    ...overrides,
  };
}

function makeCheckInInput(
  overrides: Partial<CommitCheckInInput> = {},
): CommitCheckInInput {
  return {
    workspaceId: WORKSPACE_ID,
    operationId: OP_ID,
    draftId: DRAFT_ID,
    expectedRevision: 2,
    readings: [
      { observation: makeSleepObservation(), expectedWorkspaceId: WORKSPACE_ID },
      { observation: makeFatigueObservation(), expectedWorkspaceId: WORKSPACE_ID },
    ],
    skipped: [
      {
        eventId: 'skip-fluid-1',
        metric: 'fluid_intake',
        kind: 'skipped',
        reason: 'Not measured yet',
        createdAt: NOW_ISO,
      },
    ],
    ...overrides,
  };
}

function makeBackupBundle(): BackupBundle {
  return {
    kind: 'crewsignal-backup',
    schemaVersion: CREWSIGNAL_SCHEMA_VERSION,
    exportedAtUtc: '2026-12-20T09:00:00.000Z',
    confirmedFullProfileData: true,
    profile: {
      profileId: 'legacy-desktop-profile',
      label: 'Desktop Crew Profile',
      alias: null,
      mode: 'personal',
      scenarioId: null,
      missionName: 'Artemis Analog',
      missionEpochUtc: '2026-12-01T00:00:00.000Z',
      displayTimezone: 'UTC',
      snapshotUtc: null,
      createdAtUtc: '2026-12-01T00:00:00.000Z',
      clockVersion: 1,
      schedules: {
        heart_rate: null,
        blood_pressure: null,
        blood_glucose: null,
        body_temperature: null,
        sleep: null,
        mood: null,
      },
    },
    preferences: {
      appearance: 'system',
      activeProfileId: 'legacy-desktop-profile',
      displayUnits: {
        blood_glucose: 'mmol/L',
        body_temperature: 'C',
      },
      helpMode: 'unconfigured',
    },
    observations: [
      makeSleepObservation({
        observationId: 'obs-backup-sleep-1',
        profileId: 'legacy-desktop-profile',
        workspaceId: undefined,
      }),
      makeFatigueObservation({
        observationId: 'obs-backup-fatigue-1',
        profileId: 'legacy-desktop-profile',
        workspaceId: undefined,
      }),
    ],
    checkInEvents: [
      {
        eventId: 'ev-backup-skip-1',
        profileId: 'legacy-desktop-profile',
        eventType: 'check_in_skipped',
        metricId: 'fluid_intake',
        reason: 'Carried over from desktop backup',
        attemptedAtUtc: '2026-12-19T08:00:00.000Z',
        attemptedMissionDay: 19,
        attemptedTimeLabel: '08:00',
        missionEpochUtc: '2026-12-01T00:00:00.000Z',
        keptDraftId: null,
        committedCountInSession: 1,
        recordedAtUtc: '2026-12-19T08:00:00.000Z',
      },
    ],
    references: [],
    insights: [],
    history: {
      actionReviews: [],
      clockHistory: [],
      corrections: [],
    },
    summaryCounts: {
      observationCount: 2,
      moodCount: 0,
      noteCount: 1,
      eventCount: 1,
      referenceCount: 0,
    },
  };
}

describe('IndexedDbStorageAdapter', () => {
  let idbFactory: IDBFactory;

  beforeEach(() => {
    idbFactory = new IDBFactory();
  });

  it('rolls back interrupted check-in, retries idempotently, replays receipts, and survives close/reopen offline', async () => {
    let activeFault: StorageFaultKind | null = 'interruptedWrite';

    const adapter = new IndexedDbStorageAdapter({
      dbName: 'crewsignal_v1_test',
      idbFactory,
      nowIso: () => NOW_ISO,
      faultInjector: (stage) => (stage === 'during_commit' ? activeFault : null),
    });

    await adapter.saveWorkspace(makeWorkspace());
    await adapter.saveDraft(WORKSPACE_ID, makeDraft());

    // 1. Interrupted write rolls back EVERYTHING (0 observations, 0 skips, draft still open).
    const input = makeCheckInInput();
    await expect(adapter.commitCheckIn(input)).rejects.toMatchObject({
      name: 'StorageError',
      code: 'interrupted_write',
    });

    const afterRollback = await adapter.loadWorkspaceBundle(WORKSPACE_ID);
    expect(afterRollback.observations).toHaveLength(0);
    expect(afterRollback.checkInEvents).toHaveLength(0);
    expect(afterRollback.drafts).toHaveLength(1);
    expect(afterRollback.drafts[0]?.draftId).toBe(DRAFT_ID);
    expect(afterRollback.auditEvents).toHaveLength(0);
    expect(await adapter.getOperationReceipt(WORKSPACE_ID, OP_ID)).toBeNull();

    // 2. Retry with same operationId commits atomically, closes draft, writes audit events.
    activeFault = null;
    const firstReceipt = await adapter.commitCheckIn(input);
    expect(firstReceipt.replayed).toBe(false);
    expect(firstReceipt.operationId).toBe(OP_ID);
    expect(firstReceipt.workspaceId).toBe(WORKSPACE_ID);
    expect(firstReceipt.observationIds).toEqual(['obs-sleep-1', 'obs-fatigue-1']);
    expect(firstReceipt.skippedEventIds).toEqual(['skip-fluid-1']);
    expect(firstReceipt.closedDraftId).toBe(DRAFT_ID);
    expect(firstReceipt.auditEventIds).toHaveLength(4);

    // 3. Duplicate submission with same operationId returns identical receipt with replayed: true.
    const replayReceipt = await adapter.commitCheckIn(input);
    expect(replayReceipt).toEqual({
      ...firstReceipt,
      replayed: true,
    });

    // 4. Close DB and reopen fresh IndexedDbStorageAdapter offline against same IDBFactory.
    adapter.close();
    const reopened = new IndexedDbStorageAdapter({
      dbName: 'crewsignal_v1_test',
      idbFactory,
      nowIso: () => NOW_ISO,
    });

    const bundle = await reopened.loadWorkspaceBundle(WORKSPACE_ID);
    expect(bundle.observations.map((o) => o.observationId).sort()).toEqual([
      'obs-fatigue-1',
      'obs-sleep-1',
    ]);
    expect(bundle.checkInEvents).toHaveLength(1);
    expect(bundle.checkInEvents[0]?.eventId).toBe('skip-fluid-1');
    expect(bundle.checkInEvents[0]?.metricId).toBe('fluid_intake');
    expect(Object.prototype.hasOwnProperty.call(bundle.checkInEvents[0], 'value')).toBe(false);
    expect(bundle.drafts).toHaveLength(0);
    expect(bundle.auditEvents).toHaveLength(4);

    const savedReceipt = await reopened.getOperationReceipt(WORKSPACE_ID, OP_ID);
    expect(savedReceipt).toEqual(firstReceipt);

    reopened.close();
  });

  it('restores a cross-platform JSON backup bundle and preserves counts and IDs', async () => {
    const adapter = new IndexedDbStorageAdapter({
      dbName: 'crewsignal_v1_restore',
      idbFactory,
      nowIso: () => NOW_ISO,
    });

    await adapter.saveWorkspace(makeWorkspace());
    const backup = makeBackupBundle();

    const result = await adapter.restoreBackup(WORKSPACE_ID, backup, 'merge');
    expect(result.restoredCount).toBe(3);

    const bundle = await adapter.loadWorkspaceBundle(WORKSPACE_ID);
    expect(bundle.observations.map((o) => o.observationId).sort()).toEqual([
      'obs-backup-fatigue-1',
      'obs-backup-sleep-1',
    ]);
    expect(bundle.observations.every((o) => o.workspaceId === WORKSPACE_ID)).toBe(true);
    expect(bundle.checkInEvents.map((e) => e.eventId)).toEqual(['ev-backup-skip-1']);
    expect(bundle.auditEvents.some((a) => a.eventType === 'backup_restored')).toBe(true);

    adapter.close();
  });

  it('handles lock contention, storage denial, and quota exceeded without partial writes or memory-only fallback', async () => {
    // Storage denied never confirms a memory-only save.
    const deniedAdapter = new IndexedDbStorageAdapter({
      dbName: 'crewsignal_v1_denied',
      idbFactory,
      faultInjector: (stage) => (stage === 'open' ? 'storageDenied' : null),
    });
    const status = await deniedAdapter.getStatus();
    expect(status.available).toBe(false);
    await expect(deniedAdapter.saveWorkspace(makeWorkspace())).rejects.toMatchObject({
      code: 'denied',
    });

    // Lock contention aborts commit cleanly.
    let fault: StorageFaultKind | null = 'lockContention';
    const faultAdapter = new IndexedDbStorageAdapter({
      dbName: 'crewsignal_v1_faults',
      idbFactory,
      nowIso: () => NOW_ISO,
      faultInjector: (stage) => (stage === 'before_commit' ? fault : null),
    });

    await faultAdapter.saveWorkspace(makeWorkspace());
    await faultAdapter.saveDraft(WORKSPACE_ID, makeDraft());

    await expect(faultAdapter.commitCheckIn(makeCheckInInput())).rejects.toMatchObject({
      code: 'lock_contention',
    });

    // Quota exceeded aborts commit cleanly with zero partial rows.
    fault = 'quotaExceeded';
    await expect(
      faultAdapter.commitCheckIn(makeCheckInInput({ operationId: 'op-quota-1' })),
    ).rejects.toMatchObject({
      code: 'quota_exceeded',
    });

    const bundle = await faultAdapter.loadWorkspaceBundle(WORKSPACE_ID);
    expect(bundle.observations).toHaveLength(0);
    expect(bundle.checkInEvents).toHaveLength(0);
    expect(bundle.drafts).toHaveLength(1);
    expect(bundle.auditEvents).toHaveLength(0);

    faultAdapter.close();
  });

  it('rejects foreign workspace IDs, stale draft revisions, and skips with numeric values', async () => {
    const adapter = new IndexedDbStorageAdapter({
      dbName: 'crewsignal_v1_validation',
      idbFactory,
      nowIso: () => NOW_ISO,
    });

    await adapter.saveWorkspace(makeWorkspace());
    await adapter.saveWorkspace(
      makeWorkspace({
        workspaceId: OTHER_WORKSPACE_ID,
        kind: 'everyday',
        name: 'Everyday Beta',
      }),
    );
    await adapter.saveDraft(WORKSPACE_ID, makeDraft({ revision: 3 }));

    // Foreign workspace reading rejected.
    await expect(
      adapter.commitCheckIn(
        makeCheckInInput({
          operationId: 'op-foreign-obs',
          expectedRevision: 3,
          readings: [
            {
              observation: makeSleepObservation({ workspaceId: OTHER_WORKSPACE_ID }),
              expectedWorkspaceId: WORKSPACE_ID,
            },
          ],
        }),
      ),
    ).rejects.toBeInstanceOf(StorageError);

    // Stale draft revision rejected.
    await expect(
      adapter.commitCheckIn(
        makeCheckInInput({
          operationId: 'op-stale-draft',
          expectedRevision: 1,
        }),
      ),
    ).rejects.toMatchObject({
      code: 'stale_revision',
    });

    // Skip carrying a numeric value rejected.
    await expect(
      adapter.commitCheckIn({
        ...makeCheckInInput({ operationId: 'op-skip-value', expectedRevision: 3 }),
        skipped: [
          {
            eventId: 'skip-bad-1',
            metric: 'fluid_intake',
            kind: 'skipped',
            createdAt: NOW_ISO,
            value: 250,
          } as unknown as CommitCheckInInput['skipped'][number],
        ],
      }),
    ).rejects.toMatchObject({
      code: 'validation_error',
    });

    const bundle = await adapter.loadWorkspaceBundle(WORKSPACE_ID);
    expect(bundle.observations).toHaveLength(0);
    expect(bundle.checkInEvents).toHaveLength(0);
    expect(bundle.drafts).toHaveLength(1);

    adapter.close();
  });

  it('persists every legacy fixture and reopens the readings and recovery history', async () => {
    for (const [index, input] of [example, win1, win2, android].entries()) {
      const storage = new IndexedDbStorageAdapter({ dbName: 'migration-' + index, idbFactory });
      const service = new InterchangeService({ storage });
      const result = await service.persistMigration(input, { profileMapping: {
        'sim-01-crew-01': 'everyday', 'win-v01-personal-01': 'everyday',
        'win-v02-personal-01': 'mission', 'android-personal-01': 'everyday',
      } });
      storage.close();
      const reopened = new IndexedDbStorageAdapter({ dbName: 'migration-' + index, idbFactory });
      const bundles = await Promise.all((await reopened.listWorkspaces()).map(w => reopened.loadWorkspaceBundle(w.workspaceId)));
      expect(bundles.flatMap(b => b.observations)).toHaveLength('records' in input ? input.records.length : input.observations.length);
      expect(bundles.flatMap(b => b.recovery ?? [])).toHaveLength(result.workspacesCreated);
      reopened.close();
    }
  });

  it('C1: decrypts encrypted records after lock/unlock with same passphrase and blocks writes while locked', async () => {
    let adapterRef: IndexedDbStorageAdapter | null = null;
    const vault = new WebCryptoVault({
      iterations: 100_000,
      metadataStore: {
        load: async () => (adapterRef ? adapterRef.getVaultMetadata() : null),
        save: async (meta, seal) => {
          if (!adapterRef) throw new Error('Adapter not ready');
          await adapterRef.saveVaultMetadata(meta, seal);
        },
        clear: async () => {
          if (adapterRef) await adapterRef.clearVaultMetadata();
        },
      },
    });
    const adapter = new IndexedDbStorageAdapter({
      dbName: 'crewsignal_v2_vault_roundtrip',
      idbFactory,
      cryptoPort: vault,
      nowIso: () => NOW_ISO,
    });
    adapterRef = adapter;

    await adapter.saveWorkspace(makeWorkspace());
    await adapter.commitCheckIn(makeCheckInInput({ draftId: undefined, expectedRevision: undefined }));
    await adapter.saveDraft(WORKSPACE_ID, makeDraft());
    await vault.unlock('passphrase-123');

    vault.lock();
    await expect(adapter.loadWorkspaceBundle(WORKSPACE_ID)).rejects.toMatchObject({
      code: 'encryption_locked',
    });
    // Plaintext write while locked must be refused.
    await expect(adapter.saveDraft(WORKSPACE_ID, makeDraft())).rejects.toMatchObject({
      code: 'encryption_locked',
    });

    // Wrong passphrase fails and keeps vault locked.
    await expect(vault.unlock('wrong-passphrase')).rejects.toThrow();
    expect(vault.isUnlocked()).toBe(false);

    // Same passphrase unlocks and decrypts records created before activation.
    await vault.unlock('passphrase-123');
    const bundle = await adapter.loadWorkspaceBundle(WORKSPACE_ID);
    expect(bundle.observations).toHaveLength(2);
    expect(bundle.observations.map((o) => o.observationId).sort()).toEqual([
      'obs-fatigue-1',
      'obs-sleep-1',
    ]);
    adapter.close();
  });

  it('C2: isolates identical backup restores across workspaces without overwriting records', async () => {
    const adapter = new IndexedDbStorageAdapter({
      dbName: 'crewsignal_v2_workspace_isolation',
      idbFactory,
      nowIso: () => NOW_ISO,
    });

    await adapter.saveWorkspace(makeWorkspace({ workspaceId: 'ws-a', name: 'Workspace A' }));
    await adapter.saveWorkspace(
      makeWorkspace({ workspaceId: 'ws-b', kind: 'everyday', name: 'Workspace B' }),
    );
    const backup = makeBackupBundle();

    await adapter.restoreBackup('ws-a', backup, 'merge');
    await adapter.restoreBackup('ws-b', backup, 'merge');

    const bundleA = await adapter.loadWorkspaceBundle('ws-a');
    const bundleB = await adapter.loadWorkspaceBundle('ws-b');
    expect(bundleA.observations).toHaveLength(2);
    expect(bundleB.observations).toHaveLength(2);
    expect(bundleA.checkInEvents).toHaveLength(1);
    expect(bundleB.checkInEvents).toHaveLength(1);
    expect(bundleA.observations.every((o) => o.workspaceId === 'ws-a')).toBe(true);
    expect(bundleB.observations.every((o) => o.workspaceId === 'ws-b')).toBe(true);
    adapter.close();
  });

  it('C2: upgrades a v1 globally-keyed IndexedDB database to v2 without losing existing records', async () => {
    const dbName = 'crewsignal_v1_to_v2_upgrade';
    await new Promise<void>((resolve, reject) => {
      const req = idbFactory.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('workspaces', { keyPath: 'workspaceId' });
        const obs = db.createObjectStore('observations', { keyPath: 'observationId' });
        obs.createIndex('by_workspace', 'workspaceId', { unique: false });
        db.createObjectStore('drafts', { keyPath: 'draftId' }).createIndex(
          'by_workspace',
          'workspaceId',
          { unique: false },
        );
        db.createObjectStore('checkin_events', { keyPath: 'eventId' }).createIndex(
          'by_workspace',
          'workspaceId',
          { unique: false },
        );
        db.createObjectStore('personal_references', { keyPath: 'referenceId' }).createIndex(
          'by_workspace',
          'workspaceId',
          { unique: false },
        );
        db.createObjectStore('schedules', { keyPath: 'scheduleKey' }).createIndex(
          'by_workspace',
          'workspaceId',
          { unique: false },
        );
        db.createObjectStore('action_reviews', { keyPath: 'reviewId' }).createIndex(
          'by_workspace',
          'workspaceId',
          { unique: false },
        );
        db.createObjectStore('audit_events', { keyPath: 'auditEventId' }).createIndex(
          'by_workspace',
          'workspaceId',
          { unique: false },
        );
        db.createObjectStore('operation_receipts', { keyPath: 'receiptKey' }).createIndex(
          'by_workspace',
          'workspaceId',
          { unique: false },
        );
        db.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['workspaces', 'observations'], 'readwrite');
        tx.objectStore('workspaces').put(makeWorkspace({ workspaceId: 'ws-v1' }));
        tx.objectStore('observations').put(
          makeSleepObservation({ workspaceId: 'ws-v1', observationId: 'obs-v1-keep' }),
        );
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });

    const upgraded = new IndexedDbStorageAdapter({
      dbName,
      idbFactory,
      nowIso: () => NOW_ISO,
    });
    await upgraded.saveWorkspace(makeWorkspace({ workspaceId: 'ws-v2', name: 'Second' }));
    await upgraded.commitBatchObservations(
      'ws-v2',
      [makeSleepObservation({ workspaceId: 'ws-v2', observationId: 'obs-v1-keep' })],
      'batch-v2',
    );

    const b1 = await upgraded.loadWorkspaceBundle('ws-v1');
    const b2 = await upgraded.loadWorkspaceBundle('ws-v2');
    expect(b1.observations).toHaveLength(1);
    expect(b2.observations).toHaveLength(1);
    expect(b1.observations[0]?.observationId).toBe('obs-v1-keep');
    expect(b2.observations[0]?.observationId).toBe('obs-v1-keep');
    upgraded.close();
  });

  it('H1 & H4: accepts valid personal backup restore and persists migrated legacy records', async () => {
    const adapter = new IndexedDbStorageAdapter({
      dbName: 'crewsignal_v2_interchange',
      idbFactory,
      nowIso: () => NOW_ISO,
    });
    const service = new InterchangeService({ storage: adapter });
    await adapter.saveWorkspace(makeWorkspace({ workspaceId: 'ws-personal', kind: 'everyday' }));

    const personalRestore = await service.restoreBackup({
      targetWorkspaceId: 'ws-personal',
      rawPayload: JSON.stringify(makeBackupBundle()),
      mode: 'merge',
      rejectPersonalInPublicDemo: false,
    });
    expect(personalRestore.restoredCount).toBe(3);

    await expect(
      service.restoreBackup({
        targetWorkspaceId: 'ws-personal',
        rawPayload: JSON.stringify(makeBackupBundle()),
        mode: 'merge',
        rejectPersonalInPublicDemo: true,
      }),
    ).rejects.toThrow();

    adapter.close();
  });
});
