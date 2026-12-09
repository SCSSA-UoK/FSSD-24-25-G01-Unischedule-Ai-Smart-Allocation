const express = require('express');
const { requireAdmin } = require('../middleware/require-admin');
const {
  handleListNotifications,
  handleMarkNotificationRead,
  handleRetryNotification
} = require('../controllers/notifications');

const notificationsRouter = express.Router();

notificationsRouter.get('/operations/notifications', handleListNotifications);
notificationsRouter.patch('/operations/notifications/:notificationId', handleMarkNotificationRead);
notificationsRouter.post('/operations/notifications/:notificationId/retry', requireAdmin, handleRetryNotification);

module.exports = { notificationsRouter };
