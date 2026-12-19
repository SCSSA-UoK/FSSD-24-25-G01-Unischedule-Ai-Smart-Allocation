const VALID_DECISIONS = ['approve', 'reject'];

function validateDecisionPayload(body) {
  const errors = [];

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { valid: false, errors: ['Request body must be a JSON object.'] };
  }

  if (!VALID_DECISIONS.includes(body.decision)) {
    errors.push(`decision must be one of: ${VALID_DECISIONS.join(', ')}.`);
  }

  if (body.decision === 'approve') {
    if (typeof body.recoveryPlanId !== 'string' || body.recoveryPlanId.trim() === '') {
      errors.push('recoveryPlanId is required when approving a recovery case.');
    }
  }

  if (
    typeof body.scenarioRevision !== 'number' ||
    !Number.isInteger(body.scenarioRevision) ||
    body.scenarioRevision < 0
  ) {
    errors.push('scenarioRevision must be a non-negative integer.');
  }

  if (typeof body.reason !== 'string' || body.reason.trim().length < 5 || body.reason.trim().length > 500) {
    errors.push('reason must be a string between 5 and 500 characters.');
  }

  if (body.version !== undefined) {
    if (typeof body.version !== 'number' || !Number.isInteger(body.version) || body.version < 1) {
      errors.push('version must be a positive integer.');
    }
  }

  if (body.planHash !== undefined && (typeof body.planHash !== 'string' || body.planHash.trim() === '')) {
    errors.push('planHash must be a non-empty string when provided.');
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

module.exports = { VALID_DECISIONS, validateDecisionPayload };
