const {
  listUserNotifications,
  markNotificationRead,
  retryFailedNotification
} = require('../services/notifications');

function isAdminRequest(request) {
  const role = String(request.header('x-user-role') || '').trim().toLowerCase();
  return role === 'admin' || role === 'administrator';
}

async function handleListNotifications(request, response, next) {
  try {
    const isAdmin = isAdminRequest(request);
    const recipientId = isAdmin
      ? request.query.recipientId || null
      : request.header('x-user-id') || 'demo-reporter';

    const result = await listUserNotifications({
      recipientId,
      isAdmin,
      deliveryStatus: request.query.deliveryStatus,
      read: request.query.read,
      caseId: request.query.caseId
    });
    return response.status(200).json(result);
  } catch (error) {
    return next(error);
  }
}

async function handleMarkNotificationRead(request, response, next) {
  try {
    const { notificationId } = request.params;
    const isAdmin = isAdminRequest(request);
    const recipientId = request.header('x-user-id') || 'demo-reporter';

    const updated = await markNotificationRead(notificationId, { recipientId, isAdmin });
    return response.status(200).json(updated);
  } catch (error) {
    return next(error);
  }
}

async function handleRetryNotification(request, response, next) {
  try {
    const { notificationId } = request.params;
    const actorId = request.header('x-user-id') || 'demo-admin';
    const traceId = response.locals.traceId;

    const updated = await retryFailedNotification(notificationId, { actorId, traceId });
    return response.status(200).json(updated);
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  handleListNotifications,
  handleMarkNotificationRead,
  handleRetryNotification
};
