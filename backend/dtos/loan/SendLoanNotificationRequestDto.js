const Joi = require('joi');
const { MANUAL_EVENT_KEYS, MANUAL_CHANNELS } = require('../../services/notification/manualLoanNotificationService');

/** Body of POST /api/loans/:id/notifications (staff-triggered loan notification). */
class SendLoanNotificationRequestDto {
  static createSchema = Joi.object({
    eventKey: Joi.string().valid(...MANUAL_EVENT_KEYS).required()
      .messages({
        'any.only': 'This notification cannot be sent manually',
        'any.required': 'eventKey is required',
      }),
    channels: Joi.array().items(Joi.string().valid(...MANUAL_CHANNELS)).min(1).unique().required()
      .messages({
        'array.min': 'Select at least one channel',
        'any.only': `Channels must be one of: ${MANUAL_CHANNELS.join(', ')}`,
        'any.required': 'channels is required',
      }),
  });
}

module.exports = SendLoanNotificationRequestDto;
