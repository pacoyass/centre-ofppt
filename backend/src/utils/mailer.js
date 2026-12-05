import nodemailer from 'nodemailer';
import { logger } from '../core/utils/logger.js';

/**
 * Creates a configured Nodemailer transporter instance.
 * Automatically falls back to Ethereal email (testing) if no proper SMTP settings are given.
 */
let transporter = null;

async function getTransporter() {
  if (transporter) return transporter;

  if (process.env.SMTP_HOST && process.env.SMTP_USER) {
    // Production / Configured SMTP
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: process.env.SMTP_PORT || 587,
      secure: process.env.SMTP_SECURE === 'true', // true for 465, false for other ports
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  } else {
    // Mock / Testing Email (Ethereal)
    const testAccount = await nodemailer.createTestAccount();
    logger.info(
      `No SMTP config found. Created Ethereal test account: ${testAccount.user}`,
    );

    transporter = nodemailer.createTransport({
      host: testAccount.smtp.host,
      port: testAccount.smtp.port,
      secure: testAccount.smtp.secure,
      auth: {
        user: testAccount.user,
        pass: testAccount.pass,
      },
    });
  }

  return transporter;
}

/**
 * Sends a standard email.
 * @param {Object} options - { to, subject, text, html }
 */
export async function sendEmail({ to, subject, text, html }) {
  try {
    const t = await getTransporter();

    const info = await t.sendMail({
      from: process.env.EMAIL_FROM || '"Nexus CMS" <no-reply@nexus.io>',
      to,
      subject,
      text,
      html,
    });

    logger.info(`Message sent to ${to}: ${info.messageId}`);

    // Log preview URL if using Ethereal
    if (!process.env.SMTP_HOST) {
      logger.info(`Preview URL: ${nodemailer.getTestMessageUrl(info)}`);
    }

    return { success: true, messageId: info.messageId };
  } catch (error) {
    logger.error('Error sending email', { error });
    return { success: false, error };
  }
}
