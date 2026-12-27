const { storage } = require('./storage');

const OPEN_STATUSES = new Set([
  'reported',
  'investigating',
  'awaiting_approval',
  'approved',
  'applying',
  'stale',
  'application_failed'
]);

function median(values) {
  if (!values.length) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }
  return Math.round(sorted[mid]);
}

function inWindow(isoString, fromTime, toTime) {
  const t = Date.parse(isoString);
  if (Number.isNaN(t)) return false;
  if (fromTime !== null && t < fromTime) return false;
  if (toTime !== null && t > toTime) return false;
  return true;
}

async function getCaseHistory(caseId) {
  const recoveryCase = await storage.getRecoveryRequestById(caseId);
  if (!recoveryCase) {
    const error = new Error(`Recovery case '${caseId}' not found.`);
    error.status = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }

  const items = await storage.getAuditLogsByCaseId(caseId);
  return {
    caseId,
    status: recoveryCase.status,
    items,
    count: items.length
  };
}

async function generateOperationalReport({ from = null, to = null } = {}) {
  const fromTime = from ? Date.parse(from) : null;
  const toTime = to ? Date.parse(to) : null;

  const allDisruptions = (await storage.listDisruptions()).filter((d) =>
    inWindow(d.createdAt, fromTime, toTime)
  );
  const { items: allCases } = await storage.listRecoveryRequests({
    from: from || undefined,
    to: to || undefined,
    limit: 10000,
    offset: 0
  });
  const allNotifications = (await storage.listNotifications()).filter((n) =>
    inWindow(n.createdAt, fromTime, toTime)
  );
  const allAudits = await storage.listAllAuditLogs();

  const disruptionsByType = {};
  const disruptionsByPriority = {};
  for (const d of allDisruptions) {
    disruptionsByType[d.type] = (disruptionsByType[d.type] || 0) + 1;
    disruptionsByPriority[d.priority] = (disruptionsByPriority[d.priority] || 0) + 1;
  }

  const casesByStatus = {};
  let openBacklogCount = 0;
  for (const c of allCases) {
    casesByStatus[c.status] = (casesByStatus[c.status] || 0) + 1;
    if (OPEN_STATUSES.has(c.status)) {
      openBacklogCount += 1;
    }
  }

  const totalCases = allCases.length;
  const appliedCases = casesByStatus.applied || 0;
  const rejectedCases = casesByStatus.rejected || 0;
  const noSolutionCases = casesByStatus.no_solution || 0;
  const failedCases = (casesByStatus.investigation_failed || 0) + (casesByStatus.application_failed || 0);

  const caseIdSet = new Set(allCases.map((c) => c.caseId));
  const auditsByCase = new Map();
  for (const log of allAudits) {
    if (!caseIdSet.has(log.caseId)) continue;
    if (!auditsByCase.has(log.caseId)) auditsByCase.set(log.caseId, []);
    auditsByCase.get(log.caseId).push(log);
  }

  const reportToRecMs = [];
  const reportToApplyMs = [];
  const approvalWaitMs = [];
  const attemptedApplyCases = new Set();

  for (const [caseId, logs] of auditsByCase.entries()) {
    const reported = logs.find((l) => l.eventType === 'DISRUPTION_REPORTED');
    const recReady = logs.find((l) => l.eventType === 'RECOMMENDATIONS_READY');
    const decided = logs.find((l) => l.eventType === 'CASE_APPROVED' || l.eventType === 'CASE_REJECTED');
    const applied = logs.find((l) => l.eventType === 'CASE_APPLIED');
    if (logs.some((l) => l.eventType === 'APPLICATION_REQUESTED')) {
      attemptedApplyCases.add(caseId);
    }

    if (reported && recReady) {
      reportToRecMs.push(Math.max(0, Date.parse(recReady.createdAt) - Date.parse(reported.createdAt)));
    }
    if (reported && applied) {
      reportToApplyMs.push(Math.max(0, Date.parse(applied.createdAt) - Date.parse(reported.createdAt)));
    }
    if (recReady && decided) {
      approvalWaitMs.push(Math.max(0, Date.parse(decided.createdAt) - Date.parse(recReady.createdAt)));
    }
  }

  const deliveredNotifications = allNotifications.filter((n) => n.deliveryStatus === 'delivered').length;
  const failedNotifications = allNotifications.filter((n) => n.deliveryStatus === 'failed').length;

  return {
    window: { from, to },
    summary: {
      totalDisruptions: allDisruptions.length,
      totalCases,
      openBacklogCount,
      appliedCases,
      rejectedCases,
      noSolutionCases,
      failedCases,
      appliedRecoveryRate: totalCases > 0 ? Number((appliedCases / totalCases).toFixed(4)) : null,
      applicationSuccessRate:
        attemptedApplyCases.size > 0
          ? Number((appliedCases / attemptedApplyCases.size).toFixed(4))
          : null
    },
    disruptionsByType,
    disruptionsByPriority,
    casesByStatus,
    timingMs: {
      medianReportToRecommendationMs: median(reportToRecMs),
      medianReportToApplicationMs: median(reportToApplyMs),
      medianApprovalWaitMs: median(approvalWaitMs)
    },
    notifications: {
      total: allNotifications.length,
      delivered: deliveredNotifications,
      failed: failedNotifications,
      deliveryRate:
        allNotifications.length > 0
          ? Number((deliveredNotifications / allNotifications.length).toFixed(4))
          : null
    }
  };
}

module.exports = {
  getCaseHistory,
  generateOperationalReport
};
