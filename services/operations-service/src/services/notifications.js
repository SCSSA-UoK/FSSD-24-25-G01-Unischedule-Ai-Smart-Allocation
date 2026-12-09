const { storage } = require('./storage');
const { createNotificationModel } = require('../models/notification');
const { createAuditLogModel } = require('../models/audit-log');

function buildRecipients(disruption) {
  const recipients = new Set();
  if (disruption?.lecturerId) {
    recipients.add(disruption.lecturerId);
  }
  if (disruption?.reporterId) {
    recipients.add(disruption.reporterId);
  }
  recipients.add('G1-demo');
  return Array.from(recipients);
}

async function queueAppliedNotifications({
  recoveryCase,
  disruption,
  applicationId,
  moves = [],
  actorId = 'system',
  traceId = null
}) {
  const recipients = buildRecipients(disruption);
  const moveSummary = moves
    .map((m) => `${m.sessionId}: ${m.fromRoomId} -> ${m.toRoomId} (${m.startAt})`)
    .join('; ');

  const results = [];

  for (const recipientId of recipients) {
    const channel = 'in_app';
    const template = 'SIMULATED_RECOVERY_APPLIED';
    const deduplicationKey = `${applicationId}:${recipientId}:${channel}:${template}`;

    const existing = await storage.getNotificationByDeduplicationKey(deduplicationKey);
    if (existing) {
      results.push(existing);
      continue;
    }

    const simulatedFail = recipientId === 'SIMULATE_NOTIFY_FAIL';
    const notification = createNotificationModel({
      caseId: recoveryCase.caseId,
      applicationId,
      recipientId,
      channel,
      template,
      title: `Simulated timetable updated (${recoveryCase.caseId})`,
      message: `A simulated timetable recovery change was applied for scenario ${recoveryCase.scenarioId} (revision ${recoveryCase.scenarioRevision}). Moves: ${moveSummary || 'See case details'}.`,
      deliveryStatus: simulatedFail ? 'failed' : 'delivered',
      lastError: simulatedFail ? 'Simulated in-app delivery failure.' : null
    });

    await storage.saveNotification(notification);
    await storage.saveAuditLog(
      createAuditLogModel({
        caseId: recoveryCase.caseId,
        disruptionId: recoveryCase.disruptionId,
        eventType: simulatedFail ? 'NOTIFICATION_FAILED' : 'NOTIFICATION_SENT',
        actorId,
        traceId,
        oldStatus: recoveryCase.status,
        newStatus: recoveryCase.status,
        details: {
          notificationId: notification.notificationId,
          recipientId,
          deliveryStatus: notification.deliveryStatus
        }
      })
    );
    results.push(notification);
  }

  return results;
}

async function listUserNotifications({
  recipientId = null,
  isAdmin = false,
  deliveryStatus = undefined,
  read = undefined,
  caseId = undefined
} = {}) {
  const filter = {
    deliveryStatus,
    caseId
  };

  if (read === 'true' || read === true) filter.read = true;
  if (read === 'false' || read === false) filter.read = false;

  if (!isAdmin) {
    filter.recipientId = recipientId || 'demo-reporter';
  } else if (recipientId) {
    filter.recipientId = recipientId;
  }

  const items = await storage.listNotifications(filter);
  return {
    items,
    count: items.length
  };
}

async function markNotificationRead(notificationId, { recipientId = 'demo-reporter', isAdmin = false } = {}) {
  const notification = await storage.getNotificationById(notificationId);
  if (!notification) {
    const error = new Error(`Notification '${notificationId}' not found.`);
    error.status = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }

  if (!isAdmin && notification.recipientId !== recipientId) {
    const error = new Error('You can only mark your own notifications as read.');
    error.status = 403;
    error.code = 'FORBIDDEN';
    throw error;
  }

  if (notification.read) {
    return notification;
  }

  const updated = {
    ...notification,
    read: true,
    readAt: new Date().toISOString()
  };
  return storage.saveNotification(updated);
}

async function retryFailedNotification(notificationId, { actorId = 'demo-admin', traceId = null } = {}) {
  const notification = await storage.getNotificationById(notificationId);
  if (!notification) {
    const error = new Error(`Notification '${notificationId}' not found.`);
    error.status = 404;
    error.code = 'NOT_FOUND';
    throw error;
  }

  if (notification.deliveryStatus === 'delivered') {
    return notification;
  }

  const updated = {
    ...notification,
    deliveryStatus: 'delivered',
    attempts: (notification.attempts || 1) + 1,
    lastError: null
  };
  await storage.saveNotification(updated);

  await storage.saveAuditLog(
    createAuditLogModel({
      caseId: notification.caseId,
      eventType: 'NOTIFICATION_RETRIED',
      actorId,
      traceId,
      details: {
        notificationId: updated.notificationId,
        recipientId: updated.recipientId,
        attempts: updated.attempts
      }
    })
  );

  return updated;
}

module.exports = {
  queueAppliedNotifications,
  listUserNotifications,
  markNotificationRead,
  retryFailedNotification
};
