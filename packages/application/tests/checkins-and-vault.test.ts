import { describe, expect, it } from 'vitest';
import {
  getActiveObservations,
  type CheckInDraft,
  type CommitCheckInInput,
  type Observation,
  type PersonalReference,
} from '@crewsignal/shared';
import {
  CheckInService,
  InMemoryStorageAdapter,
  StorageUnavailableError,
  VaultLockedError,
  WebCryptoVault,
  WorkspaceService,
  type ClockPort,
} from '../src/index';

class FakeClock implements ClockPort {
  private ms: number;
  private readonly tz: string;

  constructor(iso = '2026-12-20T08:00:00.000Z', tz = 'UTC') {
    this.ms = Date.parse(iso);
    this.tz = tz;
  }

  nowIso(): string {
    return new Date(this.ms).toISOString();
  }

  nowMs(): number {
    return this.ms;
  }

  localTimezone(): string {
    return this.tz;
  }

  advanceMinutes(minutes: number): void {
    this.ms += minutes * 60_000;
  }
}

function makeSleepObservation(workspaceId: string, observationId = 'obs-sleep-1'): Observation {
  return {
    observationId,
    profileId: 'prof-1',
    workspaceId,
    metricId: 'sleep',
    timing: {
      kind: 'period',
      missionDay: 1,
      missionEpochUtc: '2026-12-20T00:00:00.000Z',
      startUtc: '2026-12-19T23:00:00.000Z',
      endUtc: '2026-12-20T06:30:00.000Z',
      startMissionDay: 1,
      endMissionDay: 1,
      startTimeLabel: '23:00',
      endTimeLabel: '06:30',
      durationMinutes: 450,
      sleepType: 'main_sleep',
      crossesBoundary: false,
      sourceTimezone: 'UTC',
      ambiguous: false,
    },
    recordedAtUtc: '2026-12-20T08:00:00.000Z',
    entered: {
      kind: 'sleep_duration',
      durationMinutes: 450,
      sleepType: 'main_sleep',
      unit: 'min',
    },
    canonical: {
      kind: 'sleep_duration',
      durationMinutes: 450,
      sleepType: 'main_sleep',
      unit: 'min',
      conversionRuleVersion: 'crewsignal-units-v1',
    },
    method: 'Self-report',
    context: 'Morning check-in',
    provenance: 'manual',
    quality: 'valid',
    qualityNote: null,
    note: null,
    sourceDraftId: null,
    importBatchId: null,
    correctionHistory: [],
    revision: 1,
  };
}

function makeFatigueObservation(
  workspaceId: string,
  observationId = 'obs-fatigue-1',
): Observation {
  return {
    observationId,
    profileId: 'prof-1',
    workspaceId,
    metricId: 'fatigue',
    timing: {
      kind: 'instant',
      timestampUtc: '2026-12-20T08:00:00.000Z',
      missionDay: 1,
      missionEpochUtc: '2026-12-20T00:00:00.000Z',
      timeLabel: '08:00',
      sourceTimezone: 'UTC',
    },
    recordedAtUtc: '2026-12-20T08:00:00.000Z',
    entered: {
      kind: 'fatigue_ordinal',
      value: 2,
      label: 'Mildly tired',
      scaleId: 'crewsignal-fatigue-v1',
      scaleVersion: 1,
      questionText: 'How fatigued do you feel right now?',
    },
    canonical: {
      kind: 'fatigue_ordinal',
      value: 2,
      label: 'Mildly tired',
      scaleId: 'crewsignal-fatigue-v1',
      scaleVersion: 1,
      questionText: 'How fatigued do you feel right now?',
      conversionRuleVersion: 'crewsignal-units-v1',
    },
    method: 'Self-report',
    context: 'Morning check-in',
    provenance: 'manual',
    quality: 'valid',
    qualityNote: null,
    note: null,
    sourceDraftId: null,
    importBatchId: null,
    correctionHistory: [],
    revision: 1,
  };
}

function makeDraft(workspaceId: string, draftId = 'draft-1', revision = 1): CheckInDraft {
  return {
    draftId,
    profileId: 'prof-1',
    workspaceId,
    revision,
    metricId: 'sleep',
    missionDay: 1,
    timeHHMM: '08:00',
    periodStartMissionDay: 1,
    periodStartHHMM: '23:00',
    periodEndMissionDay: 1,
    periodEndHHMM: '06:30',
    sleepType: 'main_sleep',
    rawFields: {},
    method: 'Self-report',
    context: 'Morning check-in',
    provenance: 'manual',
    quality: 'valid',
    note: '',
    status: 'editing',
    validationState: { valid: true, fieldErrors: {}, warning: null, announcement: null },
    updatedAtUtc: '2026-12-20T08:00:00.000Z',
    committedObservationId: null,
  };
}

function makeReference(workspaceId: string, referenceId = 'ref-hr-1'): PersonalReference {
  return {
    referenceId,
    profileId: 'prof-1',
    workspaceId,
    metricId: 'heart_rate',
    version: 1,
    provenance: 'entered_preflight',
    method: 'Resting morning',
    context: 'Baseline',
    unit: 'bpm',
    value: { kind: 'scalar', value: 62, unit: 'bpm' },
    sampleCount: 1,
    distinctObservedDays: 1,
    selectedObservationIds: [],
    ambiguousDays: [],
    status: 'active',
    locked: false,
    unavailableReason: null,
    createdAtUtc: '2026-12-20T07:00:00.000Z',
    label: 'Resting HR Baseline',
  };
}

async function setupDurable() {
  const clock = new FakeClock();
  const storage = new InMemoryStorageAdapter({ clock, faults: { durable: true } });
  const workspaces = new WorkspaceService({ storage, clock });
  const checkIns = new CheckInService({ storage, clock });
  const everyday = await workspaces.createWorkspace({
    workspaceId: 'ws-everyday',
    profileId: 'prof-1',
    kind: 'everyday',
    name: 'Everyday Life',
    timezone: 'UTC',
  });
  return { clock, storage, workspaces, checkIns, everyday };
}

describe('CheckInService persistence & fault handling', () => {
  it('records sleep + fatigue and skips fluid_intake without numeric value', async () => {
    const { storage, checkIns, everyday } = await setupDurable();
    const input: CommitCheckInInput = {
      workspaceId: everyday.workspaceId,
      operationId: 'op-morning-1',
      readings: [
        { observation: makeSleepObservation(everyday.workspaceId) },
        { observation: makeFatigueObservation(everyday.workspaceId) },
      ],
      skipped: [
        {
          eventId: 'skip-fluid-1',
          metric: 'fluid_intake',
          kind: 'skipped',
          reason: 'Did not measure morning water yet',
          createdAt: '2026-12-20T08:00:00.000Z',
        },
      ],
    };

    const receipt = await checkIns.commitCheckIn(input);
    expect(receipt.replayed).toBe(false);
    expect(receipt.observationIds).toEqual(['obs-sleep-1', 'obs-fatigue-1']);
    expect(receipt.skippedEventIds).toEqual(['skip-fluid-1']);
    expect(receipt.auditEventIds).toHaveLength(3);

    const bundle = await storage.loadWorkspaceBundle(everyday.workspaceId);
    expect(bundle.observations).toHaveLength(2);
    expect(bundle.checkInEvents).toHaveLength(1);
    expect(bundle.checkInEvents[0]?.metricId).toBe('fluid_intake');
    expect('value' in (bundle.checkInEvents[0] as Record<string, unknown>)).toBe(false);
  });

  it('handles interrupted save and replays idempotently on retry', async () => {
    const { storage, checkIns, everyday } = await setupDurable();
    const input: CommitCheckInInput = {
      workspaceId: everyday.workspaceId,
      operationId: 'op-retry-1',
      readings: [{ observation: makeSleepObservation(everyday.workspaceId) }],
      skipped: [],
    };

    storage.setFaults({ simulateInterruptedWrite: true });
    await expect(checkIns.commitCheckIn(input)).rejects.toMatchObject({
      code: 'INTERRUPTED_WRITE',
    });

    const afterInterrupt = await storage.loadWorkspaceBundle(everyday.workspaceId);
    expect(afterInterrupt.observations).toHaveLength(0);

    storage.setFaults({ simulateInterruptedWrite: false });
    const first = await checkIns.retryCommitCheckIn(input);
    const second = await checkIns.retryCommitCheckIn(input);

    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.operationId).toBe(first.operationId);
    expect(second.observationIds).toEqual(first.observationIds);
    expect(second.auditEventIds).toEqual(first.auditEventIds);

    const bundle = await storage.loadWorkspaceBundle(everyday.workspaceId);
    expect(bundle.observations).toHaveLength(1);
  });

  it('surfaces lock contention, storage denial, and disk quota exceeded', async () => {
    const { storage, checkIns, everyday } = await setupDurable();
    const input: CommitCheckInInput = {
      workspaceId: everyday.workspaceId,
      operationId: 'op-faults-1',
      readings: [{ observation: makeSleepObservation(everyday.workspaceId) }],
      skipped: [],
    };

    storage.setFaults({ simulateLockContention: true });
    await expect(checkIns.commitCheckIn(input)).rejects.toMatchObject({
      code: 'LOCK_CONTENTION',
    });

    storage.clearFaults();
    storage.setFaults({ simulateStorageDenied: true });
    await expect(checkIns.commitCheckIn(input)).rejects.toMatchObject({
      code: 'STORAGE_DENIED',
    });

    storage.clearFaults();
    storage.setFaults({ simulateDiskQuotaExceeded: true });
    await expect(checkIns.commitCheckIn(input)).rejects.toMatchObject({
      code: 'DISK_QUOTA_EXCEEDED',
    });
  });

  it('rejects duplicate submission, empty submission, foreign IDs, and stale revisions', async () => {
    const { storage, checkIns, everyday } = await setupDurable();
    await checkIns.saveDraft(everyday.workspaceId, makeDraft(everyday.workspaceId, 'draft-1', 2));

    // Empty submission
    await expect(
      checkIns.commitCheckIn({
        workspaceId: everyday.workspaceId,
        operationId: 'op-empty',
        readings: [],
        skipped: [],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    // Foreign workspace observation
    await expect(
      checkIns.commitCheckIn({
        workspaceId: everyday.workspaceId,
        operationId: 'op-foreign',
        readings: [{ observation: makeSleepObservation('ws-other', 'obs-foreign-1') }],
        skipped: [],
      }),
    ).rejects.toMatchObject({ code: 'FOREIGN_WORKSPACE' });

    // Stale draft revision
    await expect(
      checkIns.commitCheckIn({
        workspaceId: everyday.workspaceId,
        operationId: 'op-stale',
        draftId: 'draft-1',
        expectedRevision: 1,
        readings: [{ observation: makeSleepObservation(everyday.workspaceId) }],
        skipped: [],
      }),
    ).rejects.toMatchObject({ code: 'STALE_REVISION' });

    // Valid commit
    await checkIns.commitCheckIn({
      workspaceId: everyday.workspaceId,
      operationId: 'op-dup-1',
      readings: [{ observation: makeSleepObservation(everyday.workspaceId, 'obs-dup-1') }],
      skipped: [],
    });

    // Duplicate observationId with a different operationId
    await expect(
      checkIns.commitCheckIn({
        workspaceId: everyday.workspaceId,
        operationId: 'op-dup-2',
        readings: [{ observation: makeSleepObservation(everyday.workspaceId, 'obs-dup-1') }],
        skipped: [],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const bundle = await storage.loadWorkspaceBundle(everyday.workspaceId);
    expect(bundle.observations).toHaveLength(1);
  });

  it('never confirms a memory-only save when durable persistence is required', async () => {
    const clock = new FakeClock();
    const memoryOnly = new InMemoryStorageAdapter({ clock, faults: { durable: false } });
    await memoryOnly.saveWorkspace({
      workspaceId: 'ws-mem',
      profileId: 'prof-1',
      kind: 'everyday',
      name: 'Temp',
      timezone: 'UTC',
      clockVersion: 1,
      createdAt: clock.nowIso(),
      updatedAt: clock.nowIso(),
    });
    const checkIns = new CheckInService({ storage: memoryOnly, clock });

    await expect(
      checkIns.commitCheckIn({
        workspaceId: 'ws-mem',
        operationId: 'op-mem-1',
        readings: [{ observation: makeSleepObservation('ws-mem') }],
        skipped: [],
      }),
    ).rejects.toBeInstanceOf(StorageUnavailableError);

    await expect(
      checkIns.commitCheckIn({
        workspaceId: 'ws-mem',
        operationId: 'op-mem-1',
        readings: [{ observation: makeSleepObservation('ws-mem') }],
        skipped: [],
      }),
    ).rejects.toMatchObject({ code: 'MEMORY_ONLY_REJECTED' });
  });
});

describe('WebCryptoVault lock, auto-lock, and encrypted backups', () => {
  it('unlocks, encrypts/decrypts in memory, auto-locks on idle, and wipes keys', async () => {
    const clock = new FakeClock();
    const vault = new WebCryptoVault({
      clock,
      iterations: 100_000,
      autoLockMinutes: 5,
    });

    expect(vault.isUnlocked()).toBe(false);
    await expect(vault.encryptPayload('{"test":1}')).rejects.toBeInstanceOf(
      VaultLockedError,
    );

    await vault.unlock('correct horse battery staple');
    expect(vault.isUnlocked()).toBe(true);

    const envelope = await vault.encryptPayload(JSON.stringify({ sleep: 450 }));
    expect(envelope.format).toBe('crewsignal-vault-v1');
    expect(envelope.algorithm).toBe('AES-GCM');
    expect(envelope.kdf).toBe('PBKDF2');

    const plaintext = await vault.decryptPayload(envelope);
    expect(JSON.parse(plaintext)).toEqual({ sleep: 450 });

    clock.advanceMinutes(6);
    expect(vault.checkAutoLock()).toBe(true);
    expect(vault.isUnlocked()).toBe(false);
    expect(vault.getStatus().lockedReason).toBe('auto_lock');

    vault.wipeSessionKey();
    expect(vault.getStatus().lockedReason).toBe('key_wiped');
    expect(vault.formatRecoveryGuidance().toLowerCase()).toContain('passphrase');
  });

  it('seals and opens encrypted backups and rejects wrong passphrase', async () => {
    const vault = new WebCryptoVault({ iterations: 100_000 });
    const payload = JSON.stringify({ profile: 'prof-1', count: 2 });

    const sealed = await vault.sealBackup(payload, 'backup-pass-123');
    const opened = await vault.openBackup(sealed, 'backup-pass-123');
    expect(opened).toBe(payload);

    await expect(vault.openBackup(sealed, 'wrong-passphrase')).rejects.toThrow(
      /Decryption failed/i,
    );
  });

  it('persists vault salt and verifier so lock/unlock with same passphrase decrypts prior records and wrong passphrase fails', async () => {
    const clock = new FakeClock();
    let storedMeta: Parameters<NonNullable<ConstructorParameters<typeof WebCryptoVault>[0]>['metadataStore'] extends { save(m: infer M): unknown } ? M : never> | null = null;
    const metadataStore = {
      async load() {
        return storedMeta;
      },
      async save(meta: NonNullable<typeof storedMeta>) {
        storedMeta = meta;
      },
      async clear() {
        storedMeta = null;
      },
    };

    const vault1 = new WebCryptoVault({ clock, iterations: 100_000, metadataStore });
    await vault1.unlock('shared-vault-secret');
    const envelope = await vault1.encryptPayload(JSON.stringify({ heartRate: 64 }));
    vault1.lock();

    // Unlocking a brand-new vault instance backed by persisted metadata verifies passphrase and reuses salt.
    const vault2 = new WebCryptoVault({ clock, iterations: 100_000, metadataStore });
    await expect(vault2.unlock('wrong-secret')).rejects.toThrow(/Decryption failed|verification/i);
    expect(vault2.isUnlocked()).toBe(false);

    await vault2.unlock('shared-vault-secret');
    expect(vault2.isUnlocked()).toBe(true);
    const decrypted = await vault2.decryptPayload(envelope);
    expect(JSON.parse(decrypted)).toEqual({ heartRate: 64 });
  });

  it('supersedes original observations when corrected so active views never double-count', async () => {
    const { storage, checkIns, everyday } = await setupDurable();
    const original = makeSleepObservation(everyday.workspaceId, 'obs-corr-1');
    await checkIns.commitCheckIn({
      workspaceId: everyday.workspaceId,
      operationId: 'op-orig-1',
      readings: [{ observation: original, expectedWorkspaceId: everyday.workspaceId }],
      skipped: [],
    });

    const corrected = await checkIns.correctObservation({
      workspaceId: everyday.workspaceId,
      operationId: 'op-corr-1',
      observationId: 'obs-corr-1',
      updatedObservation: {
        ...original,
        entered: { ...original.entered, durationMinutes: 480 } as Observation['entered'],
        canonical: { ...original.canonical, durationMinutes: 480 } as Observation['canonical'],
      },
      reason: 'Fixed sleep duration typo',
    });

    const bundle = await storage.loadWorkspaceBundle(everyday.workspaceId);
    expect(bundle.observations).toHaveLength(2);
    const active = getActiveObservations(bundle.observations);
    expect(active).toHaveLength(1);
    expect(active[0]?.observationId).toBe(corrected.observationId);
    expect(active[0]?.supersedesObservationId).toBe('obs-corr-1');
    expect(bundle.observations.find((o) => o.observationId === 'obs-corr-1')?.recordStatus).toBe(
      'superseded',
    );
  });
});

describe('WorkspaceService isolation & one-time baseline copy', () => {
  it('isolates Everyday, Mission, and Demo workspaces and copies baselines once with provenance', async () => {
    const { storage, workspaces, everyday } = await setupDurable();
    const mission = await workspaces.createWorkspace({
      workspaceId: 'ws-mission',
      profileId: 'prof-1',
      kind: 'mission',
      name: 'Artemis Analog',
      timezone: 'UTC',
      missionName: 'Analog-1',
      missionStartUtc: '2026-12-20T00:00:00.000Z',
    });
    const demo = await workspaces.createWorkspace({
      workspaceId: 'ws-demo',
      profileId: 'prof-demo',
      kind: 'demo',
      name: 'Demo Walkthrough',
      timezone: 'UTC',
    });

    await storage.upsertPersonalReference(
      everyday.workspaceId,
      makeReference(everyday.workspaceId, 'ref-hr-1'),
    );

    // Demo isolation
    await expect(
      workspaces.previewBaselineCopy(everyday.workspaceId, demo.workspaceId),
    ).rejects.toMatchObject({ code: 'FOREIGN_WORKSPACE' });

    const preview = await workspaces.previewBaselineCopy(
      everyday.workspaceId,
      mission.workspaceId,
    );
    expect(preview.references).toHaveLength(1);
    expect(preview.references[0]?.alreadyCopied).toBe(false);

    const firstCopy = await workspaces.copyBaselineOnce({
      sourceWorkspaceId: everyday.workspaceId,
      targetWorkspaceId: mission.workspaceId,
    });
    expect(firstCopy).toHaveLength(1);
    expect(firstCopy[0]?.baselineCopyProvenance?.sourceWorkspaceId).toBe(
      everyday.workspaceId,
    );
    expect(firstCopy[0]?.baselineCopyProvenance?.sourceReferenceId).toBe('ref-hr-1');

    // Second copy is a no-op (one-time copy)
    const secondCopy = await workspaces.copyBaselineOnce({
      sourceWorkspaceId: everyday.workspaceId,
      targetWorkspaceId: mission.workspaceId,
    });
    expect(secondCopy).toHaveLength(0);

    // Removal
    await workspaces.removeBaseline(mission.workspaceId, firstCopy[0]!.referenceId);
    const missionBundle = await storage.loadWorkspaceBundle(mission.workspaceId);
    expect(missionBundle.references).toHaveLength(0);
  });
});
