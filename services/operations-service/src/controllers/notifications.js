const {
  listUserNotifications,
  markNotificationRead,
  retryFailedNotification
} = require('../services/notifications');

function isVerifiedAdmin(request) {
  const role = request.auth?.role;
  return role === 'admin' || role === 'administrator';
}

async function handleListNotifications(request, response, next) {
  try {
    const isAdmin = isVerifiedAdmin(request);
    const recipientId = isAdmin ? request.query.recipientId || null : request.auth.userId;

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
    const isAdmin = isVerifiedAdmin(request);
    const recipientId = request.auth.userId;

    const updated = await markNotificationRead(notificationId, { recipientId, isAdmin });
    return response.status(200).json(updated);
  } catch (error) {
    return next(error);
  }
}

async function handleRetryNotification(request, response, next) {
  try {
    const { notificationId } = request.params;
    const actorId = request.auth.userId;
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
