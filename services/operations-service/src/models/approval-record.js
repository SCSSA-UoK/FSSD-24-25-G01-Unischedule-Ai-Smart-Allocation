const crypto = require('node:crypto');
const mongoose = require('mongoose');

const approvalRecordSchema = new mongoose.Schema(
  {
    decisionId: { type: String, required: true, unique: true, index: true },
    caseId: { type: String, required: true, index: true },
    recoveryPlanId: { type: String, default: null },
    candidateId: { type: String, default: null },
    scenarioRevision: { type: Number, required: true },
    planHash: { type: String, default: null },
    decision: { type: String, required: true, enum: ['approve', 'reject'] },
    reason: { type: String, required: true },
    actorId: { type: String, required: true },
    decidedAt: { type: String, required: true }
  },
  {
    collection: 'approval_records',
    versionKey: false
  }
);

const ApprovalRecordModel =
  mongoose.models.ApprovalRecord || mongoose.model('ApprovalRecord', approvalRecordSchema);

function createApprovalRecordModel({
  caseId,
  recoveryPlanId = null,
  candidateId = null,
  scenarioRevision,
  planHash = null,
  decision,
  reason,
  actorId
}) {
  return {
    decisionId: `decision-${crypto.randomUUID().slice(0, 8)}`,
    caseId,
    recoveryPlanId,
    candidateId,
    scenarioRevision,
    planHash,
    decision,
    reason: reason.trim(),
    actorId,
    decidedAt: new Date().toISOString()
  };
}

module.exports = { createApprovalRecordModel, ApprovalRecordModel };
