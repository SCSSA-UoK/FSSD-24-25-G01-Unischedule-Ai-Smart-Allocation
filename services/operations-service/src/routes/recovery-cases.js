const express = require('express');
const { requireRecoveryRole } = require('../middleware/auth');
const {
  handleListRecoveryCases,
  handleGetRecoveryCase,
  handleUpdateCasePriority,
  handleSyncCaseConstraints
} = require('../controllers/recovery-cases');

const recoveryCasesRouter = express.Router();

recoveryCasesRouter.get('/operations/recovery-cases', handleListRecoveryCases);
recoveryCasesRouter.get('/operations/cases/:caseId', handleGetRecoveryCase);
recoveryCasesRouter.patch('/operations/cases/:caseId/priority', requireRecoveryRole, handleUpdateCasePriority);
recoveryCasesRouter.post('/operations/cases/:caseId/sync-constraints', requireRecoveryRole, handleSyncCaseConstraints);

module.exports = { recoveryCasesRouter };
