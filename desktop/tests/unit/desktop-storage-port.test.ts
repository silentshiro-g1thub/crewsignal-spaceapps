import { beforeEach, describe, expect, it } from "vitest";
import { CheckInService } from "@crewsignal/application";
import {
  FATIGUE_QUESTION_TEXT,
  FATIGUE_SCALE_ID,
  FATIGUE_SCALE_VERSION,
  type CheckInDraft,
  type CommitCheckInInput,
  type Observation,
  type Workspace,
} from "@crewsignal/shared";
import { DesktopStorageAdapter } from "../../src/bridge/applicationAdapter";
import { browserMockBackend } from "../../src/bridge/desktopBridge";

const NOW = "2027-03-12T08:00:00.000Z";
const EPOCH = "2027-01-30T00:00:00.000Z";

function makeWorkspace(workspaceId: string, profileId = "prof-1"): Workspace {
  return {
    workspaceId,
    profileId,
    kind: "everyday",
    name: `Workspace ${workspaceId}`,
    timezone: "UTC",
    clockVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeSleepObservation(workspaceId: string, observationId: string): Observation {
  return {
    observationId,
    profileId: "prof-1",
    workspaceId,
    metricId: "sleep",
    timing: {
      kind: "period",
      sleepType: "main_sleep",
      endingMissionDay: 42,
      durationMinutes: 420,
      reportedAtUtc: NOW,
      reportedMissionDay: 42,
      reportedTimeLabel: "08:00",
      missionEpochUtc: EPOCH,
      originalTimezone: "UTC",
      precision: "exact_window",
      windowStartUtc: "2027-03-12T00:00:00.000Z",
      windowEndUtc: "2027-03-12T07:00:00.000Z",
      windowStartMissionDay: 42,
      windowStartTimeLabel: "00:00",
      windowEndMissionDay: 42,
      windowEndTimeLabel: "07:00",
    },
    recordedAtUtc: NOW,
    entered: {
      kind: "sleep_duration",
      durationMinutes: 420,
      reportedNoSleep: false,
      unit: "min",
    },
    canonical: {
      kind: "sleep_duration",
      durationMinutes: 420,
      reportedNoSleep: false,
      unit: "min",
      conversionVersion: "1.0.0",
    },
    method: "manual",
    context: "routine_morning",
    provenance: "self_report",
    quality: "valid",
    qualityNote: null,
    note: "Solid sleep",
    sourceDraftId: null,
    importBatchId: null,
    correctionHistory: [],
    revision: 1,
  };
}

function makeFatigueObservation(workspaceId: string, observationId: string): Observation {
  return {
    observationId,
    profileId: "prof-1",
    workspaceId,
    metricId: "fatigue",
    timing: {
      kind: "instant",
      observedAtUtc: NOW,
      missionEpochUtc: EPOCH,
      missionDay: 42,
      missionTimeLabel: "08:00",
      originalTimezone: "UTC",
      precision: "minute",
    },
    recordedAtUtc: NOW,
    entered: {
      kind: "fatigue_ordinal",
      score: 2,
      label: "Mildly tired",
      scaleId: FATIGUE_SCALE_ID,
      scaleVersion: FATIGUE_SCALE_VERSION,
      questionText: FATIGUE_QUESTION_TEXT,
    },
    canonical: {
      kind: "fatigue_ordinal",
      score: 2,
      label: "Mildly tired",
      scaleId: FATIGUE_SCALE_ID,
      scaleVersion: FATIGUE_SCALE_VERSION,
      questionText: FATIGUE_QUESTION_TEXT,
      conversionVersion: "1.0.0",
    },
    method: "self_report",
    context: "routine_morning",
    provenance: "self_report",
    quality: "valid",
    qualityNote: null,
    note: null,
    sourceDraftId: null,
    importBatchId: null,
    correctionHistory: [],
    revision: 1,
  };
}

function makeDraft(workspaceId: string, draftId: string, revision = 1): CheckInDraft {
  return {
    draftId,
    profileId: "prof-1",
    workspaceId,
    revision,
    mode: "personal",
    metricId: "sleep",
    stage: "review",
    rawFields: { primary: "", hours: "7", minutes: "0", moodScore: null, fatigueScore: null },
    selectedUnit: "min",
    rawObservedTimeText: "07:00",
    observedMissionDay: 42,
    observedTimeHHMM: "07:00",
    observedAtUtc: NOW,
    missionEpochUtc: EPOCH,
    originalTimezone: "UTC",
    method: "manual",
    context: "routine_morning",
    provenance: "self_report",
    quality: "valid",
    note: "",
    validationState: { valid: true, errors: {}, firstInvalidField: null, announcement: null },
    normalizedCandidate: null,
    conversionVersion: "1.0.0",
    retentionStatus: "retained",
    commitStatus: "uncommitted",
    committedObservationId: null,
    createdAtUtc: NOW,
    updatedAtUtc: NOW,
  };
}

describe("DesktopStorageAdapter + CheckInService", () => {
  const wsId = "ws-everyday-1";
  const foreignWsId = "ws-mission-2";
  let storage: DesktopStorageAdapter;
  let service: CheckInService;

  beforeEach(async () => {
    browserMockBackend.setStorageUnavailable(false);
    browserMockBackend.setHooks({
      simulateDraftRetentionFailure: false,
      simulateCommitRollback: false,
      simulateLostAck: false,
      simulateLookupUnavailable: false,
      simulateLogReadFailure: false,
      simulateFileOutcome: null,
    });
    storage = new DesktopStorageAdapter();
    service = new CheckInService({ storage, allowMemoryOnly: true });
    await storage.wipeWorkspaceData(wsId).catch(() => {});
    await storage.wipeWorkspaceData(foreignWsId).catch(() => {});
    await storage.saveWorkspace(makeWorkspace(wsId));
    await storage.saveWorkspace(makeWorkspace(foreignWsId, "prof-2"));
  });

  it("reports non-durable mock status by default outside Tauri", async () => {
    const status = await storage.getStatus();
    expect(status.available).toBe(true);
    expect(status.durable).toBe(false);

    const optIn = new DesktopStorageAdapter({ allowMockDurability: true });
    const optInStatus = await optIn.getStatus();
    expect(optInStatus.available).toBe(true);
    expect(optInStatus.durable).toBe(true);
  });

  it("records sleep and fatigue while skipping fluid_intake atomically", async () => {
    const draft = await storage.saveDraft(wsId, makeDraft(wsId, "draft-1", 1));
    const input: CommitCheckInInput = {
      workspaceId: wsId,
      operationId: "op-checkin-1",
      draftId: draft.draftId,
      expectedRevision: 1,
      readings: [
        { observation: makeSleepObservation(wsId, "obs-sleep-1"), expectedWorkspaceId: wsId },
        { observation: makeFatigueObservation(wsId, "obs-fatigue-1"), expectedWorkspaceId: wsId },
      ],
      skipped: [
        {
          eventId: "skip-fluid-1",
          metric: "fluid_intake",
          kind: "skipped",
          reason: "Measured later",
          createdAt: NOW,
        },
      ],
    };

    const receipt = await service.commitCheckIn(input);
    expect(receipt.replayed).toBe(false);
    expect(receipt.observationIds).toEqual(["obs-sleep-1", "obs-fatigue-1"]);
    expect(receipt.skippedEventIds).toEqual(["skip-fluid-1"]);
    expect(receipt.closedDraftId).toBe("draft-1");
    expect(receipt.auditEventIds.length).toBeGreaterThan(0);

    const bundle = await storage.loadWorkspaceBundle(wsId);
    expect(bundle.observations).toHaveLength(2);
    expect(bundle.checkInEvents).toHaveLength(1);
    expect(bundle.checkInEvents[0]?.metricId).toBe("fluid_intake");
    expect(bundle.drafts).toHaveLength(0);
    expect((await storage.listAuditEvents(wsId)).length).toBe(receipt.auditEventIds.length);
  });

  it("rolls back completely on interrupted save and commits cleanly on retry", async () => {
    await storage.saveDraft(wsId, makeDraft(wsId, "draft-rollback-1", 1));
    const input: CommitCheckInInput = {
      workspaceId: wsId,
      operationId: "op-rollback-1",
      draftId: "draft-rollback-1",
      expectedRevision: 1,
      readings: [{ observation: makeSleepObservation(wsId, "obs-sleep-rb") }],
      skipped: [{ eventId: "skip-fluid-rb", metric: "fluid_intake", kind: "skipped", createdAt: NOW }],
    };

    browserMockBackend.setHooks({
      simulateDraftRetentionFailure: false,
      simulateCommitRollback: true,
      simulateLostAck: false,
      simulateLookupUnavailable: false,
      simulateLogReadFailure: false,
      simulateFileOutcome: null,
    });
    await expect(service.commitCheckIn(input)).rejects.toMatchObject({
      code: "COMMIT_ROLLED_BACK",
    });

    const afterFailure = await storage.loadWorkspaceBundle(wsId);
    expect(afterFailure.observations).toHaveLength(0);
    expect(afterFailure.checkInEvents).toHaveLength(0);
    expect(afterFailure.drafts).toHaveLength(1);
    expect(await storage.getOperationReceipt(wsId, "op-rollback-1")).toBeNull();

    browserMockBackend.setHooks({
      simulateDraftRetentionFailure: false,
      simulateCommitRollback: false,
      simulateLostAck: false,
      simulateLookupUnavailable: false,
      simulateLogReadFailure: false,
      simulateFileOutcome: null,
    });
    const receipt = await service.commitCheckIn(input);
    expect(receipt.replayed).toBe(false);
    expect(receipt.observationIds).toEqual(["obs-sleep-rb"]);
  });

  it("replays duplicate submission and lost-ack retries idempotently", async () => {
    const input: CommitCheckInInput = {
      workspaceId: wsId,
      operationId: "op-idempotent-1",
      readings: [{ observation: makeFatigueObservation(wsId, "obs-fatigue-idem") }],
      skipped: [],
    };

    browserMockBackend.setHooks({
      simulateDraftRetentionFailure: false,
      simulateCommitRollback: false,
      simulateLostAck: true,
      simulateLookupUnavailable: false,
      simulateLogReadFailure: false,
      simulateFileOutcome: null,
    });
    await expect(service.commitCheckIn(input)).rejects.toMatchObject({
      code: "UNKNOWN_OUTCOME",
    });

    browserMockBackend.setHooks({
      simulateDraftRetentionFailure: false,
      simulateCommitRollback: false,
      simulateLostAck: false,
      simulateLookupUnavailable: false,
      simulateLogReadFailure: false,
      simulateFileOutcome: null,
    });
    const retryReceipt = await service.commitCheckIn(input);
    expect(retryReceipt.replayed).toBe(true);
    expect(retryReceipt.observationIds).toEqual(["obs-fatigue-idem"]);

    const duplicateReceipt = await service.commitCheckIn(input);
    expect(duplicateReceipt.replayed).toBe(true);

    const bundle = await storage.loadWorkspaceBundle(wsId);
    expect(bundle.observations).toHaveLength(1);
  });

  it("rejects foreign workspace observations and foreign drafts", async () => {
    await expect(
      service.commitCheckIn({
        workspaceId: wsId,
        operationId: "op-foreign-obs",
        readings: [{ observation: makeSleepObservation(foreignWsId, "obs-foreign") }],
        skipped: [],
      }),
    ).rejects.toThrow(/workspace|foreign/i);

    await storage.saveDraft(foreignWsId, makeDraft(foreignWsId, "draft-foreign", 1));
    await expect(
      service.commitCheckIn({
        workspaceId: wsId,
        operationId: "op-foreign-draft",
        draftId: "draft-foreign",
        expectedRevision: 1,
        readings: [{ observation: makeSleepObservation(wsId, "obs-ok") }],
        skipped: [],
      }),
    ).rejects.toThrow(/draft|workspace/i);
  });

  it("rejects stale draft revisions and numeric values on skipped metrics", async () => {
    await storage.saveDraft(wsId, makeDraft(wsId, "draft-rev", 2));
    await expect(
      service.commitCheckIn({
        workspaceId: wsId,
        operationId: "op-stale-rev",
        draftId: "draft-rev",
        expectedRevision: 1,
        readings: [{ observation: makeSleepObservation(wsId, "obs-stale") }],
        skipped: [],
      }),
    ).rejects.toThrow(/stale|revision/i);

    const badSkip = {
      workspaceId: wsId,
      operationId: "op-bad-skip",
      readings: [],
      skipped: [
        {
          eventId: "skip-with-val",
          metric: "fluid_intake",
          kind: "skipped",
          createdAt: NOW,
          value: 250,
        },
      ],
    } as unknown as CommitCheckInInput;
    await expect(service.commitCheckIn(badSkip)).rejects.toThrow(/skip|value|numeric/i);
  });

  it("refuses saves when storage is unavailable", async () => {
    browserMockBackend.setStorageUnavailable(true);
    const status = await storage.getStatus();
    expect(status.available).toBe(false);
    expect(status.durable).toBe(false);

    await expect(
      service.commitCheckIn({
        workspaceId: wsId,
        operationId: "op-unavailable",
        readings: [{ observation: makeSleepObservation(wsId, "obs-unavail") }],
        skipped: [],
      }),
    ).rejects.toMatchObject({ code: "STORAGE_DENIED" });
  });
});
