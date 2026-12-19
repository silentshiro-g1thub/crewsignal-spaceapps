import {
  CommitCheckInSkipSchema,
  type AuditEvent,
  type CheckInDraft,
  type CheckInEvent,
  type CommitCheckInInput,
  type CommitCheckInReceipt,
  type CommitCheckInSkip,
  type MetricId,
  type Observation,
  type ProfileConfig,
} from './contracts';
import { ENTRY_CONFIRMED_NOTE, validateDraftForReview } from './metrics';

export interface CommitDraftPlan {
  ok: boolean;
  outcome: 'insert' | 'already_in_log' | 'validation_error';
  error: string | null;
  observation: Observation | null;
  draftToCloseId: string | null;
  existingObservation: Observation | null;
}

/**
 * Pure idempotent commit planner shared by browser IndexedDB and native SQLite adapters.
 * Both adapters MUST execute insertion of `observation` + deletion/closure of `draftToCloseId`
 * inside a single atomic transaction.
 * Repeated Add to log, retry after lost acknowledgement, or reopen checks `sourceDraftId`
 * and returns `already_in_log` with the existing receipt rather than duplicating records.
 */
export function planCommitDraft(params: {
  draft: CheckInDraft;
  existingObservations: readonly Observation[];
  observationId: string;
  committedAtUtc: string;
  confirmedUnusualValue?: boolean;
}): CommitDraftPlan {
  const { draft, existingObservations, observationId, committedAtUtc } = params;

  const existing = existingObservations.find(
    (obs) =>
      obs.profileId === draft.profileId &&
      (obs.sourceDraftId === draft.draftId ||
        (draft.committedObservationId !== null &&
          obs.observationId === draft.committedObservationId)),
  );

  if (existing) {
    return {
      ok: true,
      outcome: 'already_in_log',
      error: null,
      observation: existing,
      draftToCloseId: draft.draftId,
      existingObservation: existing,
    };
  }

  const validated = validateDraftForReview(draft, committedAtUtc);
  if (
    !validated.validationState.valid ||
    !validated.entered ||
    !validated.canonical ||
    !validated.timing ||
    (validated.warning && !params.confirmedUnusualValue)
  ) {
    return {
      ok: false,
      outcome: 'validation_error',
      error:
        validated.validationState.announcement ??
        (validated.warning ? 'Confirm the unusual value or return to edit it.' : null) ??
        'Entry validation failed before commit.',
      observation: null,
      draftToCloseId: null,
      existingObservation: null,
    };
  }

  const observation: Observation = {
    observationId,
    profileId: draft.profileId,
    metricId: draft.metricId,
    timing: validated.timing,
    recordedAtUtc: committedAtUtc,
    entered: validated.entered,
    canonical: validated.canonical,
    method: draft.method,
    context: draft.context,
    provenance: draft.provenance,
    quality: draft.quality ?? 'valid',
    qualityNote: validated.warning ? ENTRY_CONFIRMED_NOTE : null,
    note: draft.note.trim().length > 0 ? draft.note.trim() : null,
    sourceDraftId: draft.draftId,
    importBatchId: null,
    correctionHistory: [],
  };

  return {
    ok: true,
    outcome: 'insert',
    error: null,
    observation,
    draftToCloseId: draft.draftId,
    existingObservation: null,
  };
}

export interface UnknownOutcomeResolution {
  status: 'already_in_log' | 'confirmed_not_saved' | 'unconfirmed';
  heading: string;
  message: string;
  existingObservation: Observation | null;
}

/**
 * Resolves an interrupted or unconfirmed commit acknowledgement by checking storage
 * for the stable draft identity (`sourceDraftId`).
 */
export function resolveUnknownCommitOutcome(params: {
  draftId: string;
  profileId: string;
  storageCheckSucceeded: boolean;
  existingObservations: readonly Observation[];
}): UnknownOutcomeResolution {
  if (!params.storageCheckSucceeded) {
    return {
      status: 'unconfirmed',
      heading: 'Addition unconfirmed',
      message:
        'Check the log for this entry before adding again. Stored records could not be checked.',
      existingObservation: null,
    };
  }

  const found = params.existingObservations.find(
    (o) => o.profileId === params.profileId && o.sourceDraftId === params.draftId,
  );

  if (found) {
    return {
      status: 'already_in_log',
      heading: 'Already in your log',
      message: 'Stored on this device. No duplicate entry was created.',
      existingObservation: found,
    };
  }

  return {
    status: 'confirmed_not_saved',
    heading: 'Log addition did not complete',
    message: 'Your draft is still ready in Review. You can try adding again or edit details.',
    existingObservation: null,
  };
}

export function createWorkflowEvent(params: {
  eventId: string;
  profileId: string;
  eventType: 'measurement_unavailable' | 'check_in_skipped';
  metricId: MetricId | null;
  reason: string | null;
  attemptedAtUtc: string;
  attemptedMissionDay: number;
  attemptedTimeLabel: string;
  missionEpochUtc: string;
  keptDraftId: string | null;
  committedCountInSession: number;
  recordedAtUtc: string;
}): CheckInEvent {
  return {
    eventId: params.eventId,
    profileId: params.profileId,
    eventType: params.eventType,
    metricId: params.metricId,
    reason:
      params.reason && params.reason.trim().length > 0
        ? params.reason.trim()
        : null,
    attemptedAtUtc: params.attemptedAtUtc,
    attemptedMissionDay: params.attemptedMissionDay,
    attemptedTimeLabel: params.attemptedTimeLabel,
    missionEpochUtc: params.missionEpochUtc,
    keptDraftId: params.keptDraftId,
    committedCountInSession: params.committedCountInSession,
    recordedAtUtc: params.recordedAtUtc,
  };
}

export function formatSkipOutcomeMessage(committedCountInSession: number): string {
  if (committedCountInSession <= 0) {
    return 'No measurements added in this check-in.';
  }
  if (committedCountInSession === 1) {
    return '1 measurement added in this check-in.';
  }
  return `${committedCountInSession} measurements added in this check-in.`;
}

export interface RestoreDestinationPlan {
  destination: 'separate_profile' | 'replace_existing';
  targetProfileId: string;
  targetLabel: string;
  requiresConfirmation: boolean;
  offerRecoveryCopy: boolean;
  warningMessage: string | null;
  /**
   * True when a replace names a profile that does not exist. The plan then has
   * no usable target: callers must reject, never write to `targetProfileId`.
   */
  targetMissing: boolean;
}

export function planProfileRestore(params: {
  sourceProfile: ProfileConfig;
  destination: 'separate_profile' | 'replace_existing';
  existingProfiles: readonly ProfileConfig[];
  targetExistingProfileId?: string;
  newProfileId: string;
}): RestoreDestinationPlan {
  if (params.destination === 'separate_profile') {
    const baseName = params.sourceProfile.label;
    const collision = params.existingProfiles.some((p) => p.label === baseName);
    return {
      destination: 'separate_profile',
      targetProfileId: params.newProfileId,
      targetLabel: collision ? `${baseName} (Restored)` : baseName,
      requiresConfirmation: false,
      offerRecoveryCopy: false,
      warningMessage: null,
      targetMissing: false,
    };
  }

  const existing = params.existingProfiles.find(
    (p) => p.profileId === params.targetExistingProfileId,
  );
  if (!existing) {
    // Never fall back to the backup's own profile ID: that would silently
    // write over a profile the user did not choose.
    return {
      destination: 'replace_existing',
      targetProfileId: '',
      targetLabel: '',
      requiresConfirmation: true,
      offerRecoveryCopy: false,
      warningMessage:
        'The profile you chose to replace is no longer on this device. Nothing was changed. Choose a target again.',
      targetMissing: true,
    };
  }
  return {
    destination: 'replace_existing',
    targetProfileId: existing.profileId,
    targetLabel: existing.label,
    requiresConfirmation: true,
    offerRecoveryCopy: true,
    warningMessage: `Replacing "${existing.label}" overwrites its existing observations, workflow events, references, and settings.`,
    targetMissing: false,
  };
}

export interface CommitCheckInContext {
  committedAtUtc: string;
  existingDraft?: CheckInDraft | null;
  existingReceipt?: CommitCheckInReceipt | null;
  existingObservationIds?: ReadonlySet<string> | readonly string[];
  auditEventIdFactory?: (index: number, kind: string) => string;
}

export interface CommitCheckInValidationResult {
  ok: boolean;
  errors: string[];
}

export type CommitCheckInPlan =
  | {
      ok: true;
      outcome: 'commit' | 'replayed';
      errors: [];
      observationsToInsert: Observation[];
      skipsToInsert: CommitCheckInSkip[];
      draftToCloseId?: string;
      auditEvents: AuditEvent[];
      receipt: CommitCheckInReceipt;
    }
  | {
      ok: false;
      outcome: 'validation_error';
      errors: string[];
      observationsToInsert: [];
      skipsToInsert: [];
      draftToCloseId?: undefined;
      auditEvents: [];
      receipt: null;
    };

/**
 * Validates an atomic check-in commit payload against workspace ownership,
 * revision preconditions, non-empty selection, and strict no-value skips.
 */
export function validateCommitCheckInSelection(
  input: CommitCheckInInput,
  context?: Partial<CommitCheckInContext>,
): CommitCheckInValidationResult {
  const errors: string[] = [];

  if (!input.workspaceId || input.workspaceId.trim().length === 0) {
    errors.push('workspaceId is required.');
  }
  if (!input.operationId || input.operationId.trim().length === 0) {
    errors.push('operationId is required.');
  }

  if (input.readings.length === 0 && input.skipped.length === 0) {
    errors.push('Check-in submission cannot be empty; include at least one reading or skip.');
  }

  const seenObservationIds = new Set<string>();
  const existingIds =
    context?.existingObservationIds instanceof Set
      ? context.existingObservationIds
      : new Set(context?.existingObservationIds ?? []);

  for (let i = 0; i < input.readings.length; i++) {
    const entry = input.readings[i];
    if (!entry) continue;
    const obs = entry.observation;
    if (entry.expectedWorkspaceId !== undefined && entry.expectedWorkspaceId !== input.workspaceId) {
      errors.push(
        `Reading[${i}] (${obs.observationId}) expectedWorkspaceId "${entry.expectedWorkspaceId}" does not match "${input.workspaceId}".`,
      );
    }
    if (obs.workspaceId !== undefined && obs.workspaceId !== input.workspaceId) {
      errors.push(
        `Reading[${i}] (${obs.observationId}) belongs to foreign workspace "${obs.workspaceId}" (expected "${input.workspaceId}").`,
      );
    }
    if (seenObservationIds.has(obs.observationId)) {
      errors.push(`Duplicate observationId "${obs.observationId}" within the same submission.`);
    }
    seenObservationIds.add(obs.observationId);
    if (existingIds.has(obs.observationId)) {
      errors.push(`Observation "${obs.observationId}" already exists in storage.`);
    }
  }

  const seenSkipIds = new Set<string>();
  for (let i = 0; i < input.skipped.length; i++) {
    const skip = input.skipped[i] as Record<string, unknown> | undefined;
    if (!skip) continue;
    if (Object.prototype.hasOwnProperty.call(skip, 'value') && skip.value !== undefined) {
      errors.push(
        `Skipped entry[${i}] (${String(skip.eventId ?? 'unknown')}) must not carry a value field.`,
      );
      continue;
    }
    const parsed = CommitCheckInSkipSchema.safeParse(skip);
    if (!parsed.success) {
      errors.push(
        `Skipped entry[${i}] is invalid: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
      );
      continue;
    }
    if (seenSkipIds.has(parsed.data.eventId)) {
      errors.push(`Duplicate skip eventId "${parsed.data.eventId}" within the same submission.`);
    }
    seenSkipIds.add(parsed.data.eventId);
  }

  if (input.draftId !== undefined) {
    const draft = context?.existingDraft;
    if (draft === null) {
      errors.push(`Referenced draft "${input.draftId}" was not found.`);
    } else if (draft !== undefined) {
      if (draft.draftId !== input.draftId) {
        errors.push(
          `Loaded draft "${draft.draftId}" does not match requested draftId "${input.draftId}".`,
        );
      }
      if (draft.workspaceId !== undefined && draft.workspaceId !== input.workspaceId) {
        errors.push(
          `Draft "${draft.draftId}" belongs to foreign workspace "${draft.workspaceId}" (expected "${input.workspaceId}").`,
        );
      }
      if (input.expectedRevision !== undefined) {
        const currentRevision = draft.revision ?? 1;
        if (currentRevision !== input.expectedRevision) {
          errors.push(
            `Stale draft revision for "${draft.draftId}": expected ${input.expectedRevision}, found ${currentRevision}.`,
          );
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Plans an atomic v1 check-in commit with idempotent operationId replay,
 * workspace ownership checks, revision checks, strict no-value skips,
 * draft closure, and deterministic audit events.
 */
export function planCommitCheckIn(
  input: CommitCheckInInput,
  context: CommitCheckInContext,
): CommitCheckInPlan {
  if (
    context.existingReceipt &&
    context.existingReceipt.operationId === input.operationId &&
    context.existingReceipt.workspaceId === input.workspaceId
  ) {
    return {
      ok: true,
      outcome: 'replayed',
      errors: [],
      observationsToInsert: [],
      skipsToInsert: [],
      auditEvents: [],
      receipt: {
        ...context.existingReceipt,
        replayed: true,
      },
    };
  }

  const validation = validateCommitCheckInSelection(input, context);
  if (!validation.ok) {
    return {
      ok: false,
      outcome: 'validation_error',
      errors: validation.errors,
      observationsToInsert: [],
      skipsToInsert: [],
      auditEvents: [],
      receipt: null,
    };
  }

  const makeAuditId =
    context.auditEventIdFactory ??
    ((index: number, kind: string) => `audit:${input.operationId}:${kind}:${index}`);

  const observationsToInsert: Observation[] = input.readings.map((entry) => ({
    ...entry.observation,
    workspaceId: input.workspaceId,
    revision: entry.observation.revision ?? 1,
  }));

  const skipsToInsert: CommitCheckInSkip[] = input.skipped.map((skip) => ({
    eventId: skip.eventId,
    metric: skip.metric,
    kind: skip.kind,
    ...(skip.reason !== undefined ? { reason: skip.reason } : {}),
    createdAt: skip.createdAt,
  }));

  const auditEvents: AuditEvent[] = [];
  let auditIndex = 0;

  for (const obs of observationsToInsert) {
    auditEvents.push({
      auditEventId: makeAuditId(auditIndex++, 'reading'),
      workspaceId: input.workspaceId,
      operationId: input.operationId,
      eventType: 'check_in_committed',
      entityType: 'observation',
      entityId: obs.observationId,
      summary: `Committed ${obs.metricId} observation.`,
      occurredAtUtc: context.committedAtUtc,
      revision: obs.revision,
    });
  }

  for (const skip of skipsToInsert) {
    auditEvents.push({
      auditEventId: makeAuditId(auditIndex++, 'skip'),
      workspaceId: input.workspaceId,
      operationId: input.operationId,
      eventType: 'check_in_skipped',
      entityType: 'check_in_event',
      entityId: skip.eventId,
      summary: `Recorded ${skip.kind} event for ${skip.metric}.`,
      occurredAtUtc: context.committedAtUtc,
    });
  }

  const draftToCloseId = input.draftId;
  if (draftToCloseId !== undefined) {
    auditEvents.push({
      auditEventId: makeAuditId(auditIndex++, 'draft_close'),
      workspaceId: input.workspaceId,
      operationId: input.operationId,
      eventType: 'draft_closed',
      entityType: 'draft',
      entityId: draftToCloseId,
      summary: `Closed draft ${draftToCloseId} after commit.`,
      occurredAtUtc: context.committedAtUtc,
      revision:
        context.existingDraft?.revision !== undefined
          ? context.existingDraft.revision
          : undefined,
    });
  }

  const receipt: CommitCheckInReceipt = {
    operationId: input.operationId,
    workspaceId: input.workspaceId,
    committedAt: context.committedAtUtc,
    observationIds: observationsToInsert.map((o) => o.observationId),
    skippedEventIds: skipsToInsert.map((s) => s.eventId),
    ...(draftToCloseId !== undefined ? { closedDraftId: draftToCloseId } : {}),
    auditEventIds: auditEvents.map((a) => a.auditEventId),
    replayed: false,
  };

  return {
    ok: true,
    outcome: 'commit',
    errors: [],
    observationsToInsert,
    skipsToInsert,
    ...(draftToCloseId !== undefined ? { draftToCloseId } : {}),
    auditEvents,
    receipt,
  };
}
