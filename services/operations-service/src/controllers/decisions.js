const { validateDecisionPayload } = require('../validation/decision');
const {
  submitCaseDecision,
  applyApprovedCase,
  listCaseDecisions
} = require('../services/decisions');

async function handleSubmitDecision(request, response, next) {
  try {
    const validation = validateDecisionPayload(request.body);
    if (!validation.valid) {
      const error = new Error('Invalid administrator decision payload.');
      error.status = 400;
      error.code = 'VALIDATION_ERROR';
      error.details = validation.errors;
      throw error;
    }

    const { caseId } = request.params;
    const idempotencyKey = request.header('idempotency-key') || null;
    const actorId = request.header('x-user-id') || 'demo-admin';
    const traceId = response.locals.traceId;

    const result = await submitCaseDecision(caseId, request.body, {
      idempotencyKey,
      actorId,
      traceId
    });
    return response.status(result.httpStatus).json(result.body);
  } catch (error) {
    return next(error);
  }
}

async function handleApplyCase(request, response, next) {
  try {
    const { caseId } = request.params;
    const actorId = request.header('x-user-id') || 'demo-admin';
    const traceId = response.locals.traceId;

    const result = await applyApprovedCase(caseId, { actorId, traceId });
    return response.status(200).json(result);
  } catch (error) {
    return next(error);
  }
}

async function handleListCaseDecisions(request, response, next) {
  try {
    const { caseId } = request.params;
    const result = await listCaseDecisions(caseId);
    return response.status(200).json(result);
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  handleSubmitDecision,
  handleApplyCase,
  handleListCaseDecisions
};
