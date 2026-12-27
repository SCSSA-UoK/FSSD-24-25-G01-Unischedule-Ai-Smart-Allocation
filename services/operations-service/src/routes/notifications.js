const express = require('express');
const { requireAuthenticated, requireAdmin } = require('../middleware/auth');
const {
  handleListNotifications,
  handleMarkNotificationRead,
  handleRetryNotification
} = require('../controllers/notifications');

const notificationsRouter = express.Router();

notificationsRouter.get('/operations/notifications', requireAuthenticated, handleListNotifications);
notificationsRouter.patch(
  '/operations/notifications/:notificationId',
  requireAuthenticated,
  handleMarkNotificationRead
);
notificationsRouter.post(
  '/operations/notifications/:notificationId/retry',
  requireAdmin,
  handleRetryNotification
);

module.exports = { notificationsRouter };
