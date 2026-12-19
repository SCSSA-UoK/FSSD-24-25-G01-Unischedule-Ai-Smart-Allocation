const crypto = require('node:crypto');
const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema(
  {
    notificationId: { type: String, required: true, unique: true, index: true },
    caseId: { type: String, required: true, index: true },
    applicationId: { type: String, required: true, index: true },
    recipientId: { type: String, required: true, index: true },
    channel: { type: String, default: 'in_app' },
    template: { type: String, required: true },
    deduplicationKey: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    deliveryStatus: { type: String, default: 'delivered', enum: ['pending', 'delivered', 'failed'] },
    read: { type: Boolean, default: false },
    readAt: { type: String, default: null },
    attempts: { type: Number, default: 1 },
    lastError: { type: String, default: null },
    createdAt: { type: String, required: true }
  },
  {
    collection: 'notifications',
    versionKey: false
  }
);

const NotificationModel =
  mongoose.models.Notification || mongoose.model('Notification', notificationSchema);

function createNotificationModel({
  caseId,
  applicationId,
  recipientId,
  channel = 'in_app',
  template = 'SIMULATED_RECOVERY_APPLIED',
  title,
  message,
  deliveryStatus = 'delivered',
  lastError = null
}) {
  return {
    notificationId: `notif-${crypto.randomUUID().slice(0, 8)}`,
    caseId,
    applicationId,
    recipientId,
    channel,
    template,
    deduplicationKey: `${applicationId}:${recipientId}:${channel}:${template}`,
    title,
    message,
    deliveryStatus,
    read: false,
    readAt: null,
    attempts: 1,
    lastError,
    createdAt: new Date().toISOString()
  };
}

module.exports = { createNotificationModel, NotificationModel };
