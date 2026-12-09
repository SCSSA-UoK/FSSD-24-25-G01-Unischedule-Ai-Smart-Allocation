const express = require('express');
const { requireAdmin } = require('../middleware/require-admin');
const {
  handleSubmitDecision,
  handleApplyCase,
  handleListCaseDecisions
} = require('../controllers/decisions');

const decisionsRouter = express.Router();

decisionsRouter.post('/operations/cases/:caseId/decision', requireAdmin, handleSubmitDecision);
decisionsRouter.post('/operations/cases/:caseId/apply', requireAdmin, handleApplyCase);
decisionsRouter.get('/operations/cases/:caseId/decisions', handleListCaseDecisions);

module.exports = { decisionsRouter };
