const crypto = require('node:crypto');
const { storage } = require('./storage');
const { transitionCaseStatus } = require('./case-lifecycle');
const { computePlanHash } = require('./investigations');
const { createApprovalRecordModel } = require('../models/approval-record');
const { platformClient } = require('../clients/platform-client');
const { queueAppliedNotifications } = require('./notifications');

function hashPayload(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

async function submitCaseDecision(
  caseId,
  payload,
  { idempotencyKey = null, actorId = 'demo-admin', traceId = null } = {}
) {
  const scopedKey = idempotencyKey ? `decision:${caseId}:${idempotencyKey}` : null;

  if (scopedKey) {
    const existing = storage.getIdempotency(scopedKey);
    if (existing) {
      if (existing.hash === hashPayload(payload)) {
        return existing.result;
      }
      const conflictError = new Error('Idempotency key already used with different decision payload.');
      conflictError.status = 409;
      conflictError.code = 'IDEMPOTENCY_CONFLICT';
      throw conflictError;
    }
  }

  const current = await storage.getRecoveryRequestById(caseId);
  if (!current) {
    const error = new Error(`Recovery case '${caseId}' not found.`);
    error.status = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }

  if (current.status !== 'awaiting_approval') {
    const error = new Error(`Case '${caseId}' is in '${current.status}' status and cannot be decided.`);
    error.status = 409;
    error.code = 'INVALID_STATE_TRANSITION';
    error.details = { currentStatus: current.status, requiredStatus: 'awaiting_approval' };
    throw error;
  }

  if (payload.scenarioRevision !== current.scenarioRevision) {
    await transitionCaseStatus(caseId, {
      toStatus: 'stale',
      expectedVersion: payload.version ?? current.version,
      actorId,
      traceId,
      eventType: 'CASE_MARKED_STALE',
      details: {
        expectedRevision: payload.scenarioRevision,
        currentRevision: current.scenarioRevision
      }
    });

    const staleError = new Error('Investigate the updated scenario before approving this plan.');
    staleError.status = 409;
    staleError.code = 'STALE_SCENARIO';
    staleError.details = {
      expectedRevision: payload.scenarioRevision,
      currentRevision: current.scenarioRevision
    };
    throw staleError;
  }

  if (payload.decision === 'reject') {
    const approvalRecord = createApprovalRecordModel({
      caseId,
      recoveryPlanId: payload.recoveryPlanId || null,
      scenarioRevision: current.scenarioRevision,
      decision: 'reject',
      reason: payload.reason,
      actorId
    });

    const updated = await transitionCaseStatus(caseId, {
      toStatus: 'rejected',
      expectedVersion: payload.version ?? current.version,
      actorId,
      traceId,
      eventType: 'CASE_REJECTED',
      details: {
        decisionId: approvalRecord.decisionId,
        reason: approvalRecord.reason
      },
      patch: {
        decisionId: approvalRecord.decisionId,
        applicationStatus: 'not_applicable'
      }
    });

    await storage.saveApprovalRecord(approvalRecord);

    const result = {
      httpStatus: 200,
      body: {
        caseId: updated.caseId,
        decisionId: approvalRecord.decisionId,
        status: updated.status,
        reason: approvalRecord.reason,
        version: updated.version
      }
    };

    if (scopedKey) {
      storage.setIdempotency(scopedKey, { hash: hashPayload(payload), result });
    }
    return result;
  }

  // Approve branch: bind decision to the exact immutable server-side plan.
  const plans = current.planReferences || [];
  const plan = plans.find((p) => p.recoveryPlanId === payload.recoveryPlanId);
  if (!plan) {
    const error = new Error(`Recovery plan '${payload.recoveryPlanId}' not found on case '${caseId}'.`);
    error.status = 422;
    error.code = 'PLAN_NOT_FOUND';
    throw error;
  }

  if (plan.validationStatus !== 'valid') {
    const error = new Error('Only validated recovery plans can be approved.');
    error.status = 422;
    error.code = 'PLAN_NOT_VALIDATED';
    error.details = { validationStatus: plan.validationStatus };
    throw error;
  }

  if (plan.scenarioRevision !== current.scenarioRevision) {
    const staleError = new Error('Selected plan belongs to an older scenario revision.');
    staleError.status = 409;
    staleError.code = 'STALE_SCENARIO';
    staleError.details = {
      planRevision: plan.scenarioRevision,
      currentRevision: current.scenarioRevision
    };
    throw staleError;
  }

  const serverHash = computePlanHash(plan.moves);
  if (serverHash !== plan.planHash || (payload.planHash && payload.planHash !== serverHash)) {
    const mismatchError = new Error('Proposed moves do not match the validated plan hash.');
    mismatchError.status = 409;
    mismatchError.code = 'PLAN_MISMATCH';
    throw mismatchError;
  }

  const approvalRecord = createApprovalRecordModel({
    caseId,
    recoveryPlanId: plan.recoveryPlanId,
    candidateId: plan.candidateId || null,
    scenarioRevision: current.scenarioRevision,
    planHash: serverHash,
    decision: 'approve',
    reason: payload.reason,
    actorId
  });

  const updated = await transitionCaseStatus(caseId, {
    toStatus: 'approved',
    expectedVersion: payload.version ?? current.version,
    actorId,
    traceId,
    eventType: 'CASE_APPROVED',
    details: {
      decisionId: approvalRecord.decisionId,
      recoveryPlanId: plan.recoveryPlanId,
      candidateId: plan.candidateId || null,
      scenarioRevision: current.scenarioRevision,
      planHash: serverHash
    },
    patch: {
      selectedPlanId: plan.recoveryPlanId,
      decisionId: approvalRecord.decisionId,
      applicationStatus: 'queued',
      reconciling: false
    }
  });

  await storage.saveApprovalRecord(approvalRecord);

  const result = {
    httpStatus: 202,
    body: {
      caseId: updated.caseId,
      decisionId: approvalRecord.decisionId,
      recoveryPlanId: plan.recoveryPlanId,
      status: updated.status,
      applicationStatus: 'queued',
      version: updated.version
    }
  };

  if (scopedKey) {
    storage.setIdempotency(scopedKey, { hash: hashPayload(payload), result });
  }
  return result;
}

async function applyApprovedCase(
  caseId,
  { actorId = 'demo-admin', traceId = null, client = platformClient } = {}
) {
  const current = await storage.getRecoveryRequestById(caseId);
  if (!current) {
    const error = new Error(`Recovery case '${caseId}' not found.`);
    error.status = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }

  if (current.status === 'applied') {
    return {
      caseId: current.caseId,
      status: 'applied',
      applicationId: current.applicationId,
      scenarioRevision: current.scenarioRevision,
      version: current.version
    };
  }

  if (current.status !== 'approved' && current.status !== 'application_failed') {
    const error = new Error(`Case '${caseId}' cannot be applied from '${current.status}' status.`);
    error.status = 409;
    error.code = 'INVALID_STATE_TRANSITION';
    error.details = { currentStatus: current.status };
    throw error;
  }

  const approval = await storage.getApprovalRecordById(current.decisionId);
  if (!approval || approval.decision !== 'approve') {
    const error = new Error('No valid approval record bound to this recovery case.');
    error.status = 422;
    error.code = 'APPROVAL_REQUIRED';
    throw error;
  }

  const plan = (current.planReferences || []).find((p) => p.recoveryPlanId === approval.recoveryPlanId);
  if (!plan || computePlanHash(plan.moves) !== approval.planHash) {
    const error = new Error('Approved plan moves no longer match the recorded approval hash.');
    error.status = 409;
    error.code = 'PLAN_MISMATCH';
    throw error;
  }

  const idempotencyKey = `apply-${approval.decisionId}`;

  const applyingCase = await transitionCaseStatus(caseId, {
    toStatus: 'applying',
    expectedVersion: current.version,
    actorId,
    traceId,
    eventType: 'APPLICATION_REQUESTED',
    details: {
      decisionId: approval.decisionId,
      recoveryPlanId: approval.recoveryPlanId,
      idempotencyKey
    },
    patch: {
      applicationStatus: 'applying'
    }
  });

  try {
    const receipt = await client.applyApprovedPlan({
      scenarioId: applyingCase.scenarioId,
      scenarioRevision: applyingCase.scenarioRevision,
      decisionId: approval.decisionId,
      recoveryPlanId: approval.recoveryPlanId,
      candidateId: approval.candidateId,
      moves: plan.moves,
      idempotencyKey,
      traceId
    });

    const appliedCase = await transitionCaseStatus(caseId, {
      toStatus: 'applied',
      expectedVersion: applyingCase.version,
      actorId,
      traceId,
      eventType: 'CASE_APPLIED',
      details: {
        applicationId: receipt.applicationId,
        previousRevision: receipt.previousRevision,
        scenarioRevision: receipt.scenarioRevision,
        isMock: receipt.isMock
      },
      patch: {
        applicationId: receipt.applicationId,
        scenarioRevision: receipt.scenarioRevision,
        applicationStatus: 'applied',
        reconciling: false
      }
    });

    // Queue simulated in-app notifications; delivery failure never rolls back applied state.
    let notificationsQueued = 0;
    try {
      const disruption = await storage.getDisruptionById(appliedCase.disruptionId);
      const sent = await queueAppliedNotifications({
        recoveryCase: appliedCase,
        disruption,
        applicationId: receipt.applicationId,
        moves: plan.moves,
        actorId,
        traceId
      });
      notificationsQueued = sent.length;
    } catch {
      notificationsQueued = 0;
    }

    return {
      caseId: appliedCase.caseId,
      status: appliedCase.status,
      applicationId: appliedCase.applicationId,
      previousRevision: receipt.previousRevision,
      scenarioRevision: appliedCase.scenarioRevision,
      isMock: receipt.isMock,
      notificationsQueued,
      version: appliedCase.version
    };
  } catch (error) {
    if (error.code === 'STALE_SCENARIO') {
      await transitionCaseStatus(caseId, {
        toStatus: 'stale',
        expectedVersion: applyingCase.version,
        actorId,
        traceId,
        eventType: 'APPLICATION_STALE',
        details: { message: error.message },
        patch: { applicationStatus: 'stale', reconciling: false }
      });
    } else if (error.code === 'PLATFORM_TIMEOUT') {
      await transitionCaseStatus(caseId, {
        toStatus: 'application_failed',
        expectedVersion: applyingCase.version,
        actorId,
        traceId,
        eventType: 'APPLICATION_RECONCILING',
        details: { idempotencyKey, message: error.message },
        patch: { applicationStatus: 'reconciling', reconciling: true }
      });
    } else {
      await transitionCaseStatus(caseId, {
        toStatus: 'application_failed',
        expectedVersion: applyingCase.version,
        actorId,
        traceId,
        eventType: 'APPLICATION_FAILED',
        details: { errorCode: error.code || 'PLATFORM_UNAVAILABLE', message: error.message },
        patch: { applicationStatus: 'failed', reconciling: false }
      });
    }
    throw error;
  }
}

async function listCaseDecisions(caseId) {
  const current = await storage.getRecoveryRequestById(caseId);
  if (!current) {
    const error = new Error(`Recovery case '${caseId}' not found.`);
    error.status = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }

  const items = await storage.getApprovalRecordsByCaseId(caseId);
  return {
    caseId,
    items,
    count: items.length
  };
}

module.exports = {
  submitCaseDecision,
  applyApprovedCase,
  listCaseDecisions
};
