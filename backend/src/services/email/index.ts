import nodemailer from 'nodemailer';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailProvider {
  readonly name: string;
  readonly configured: boolean;
  send(msg: EmailMessage): Promise<{ id: string }>;
}

/** Development provider: logs the message (including links) instead of sending. */
class ConsoleEmailProvider implements EmailProvider {
  readonly name = 'console';
  readonly configured = true;
  async send(msg: EmailMessage) {
    logger.info({ to: msg.to, subject: msg.subject }, `📧 [console email]\n${msg.text}`);
    return { id: `console-${Date.now()}` };
  }
}

class SmtpEmailProvider implements EmailProvider {
  readonly name = 'smtp';
  private transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
  });
  get configured() {
    return Boolean(env.SMTP_HOST);
  }
  async send(msg: EmailMessage) {
    const info = await this.transport.sendMail({ from: env.EMAIL_FROM, ...msg });
    return { id: info.messageId };
  }
}

export const emailProvider: EmailProvider =
  env.EMAIL_PROVIDER === 'smtp' ? new SmtpEmailProvider() : new ConsoleEmailProvider();

/** Fire-and-log: transactional emails must never break the request that triggered them. */
export async function sendEmailSafe(msg: EmailMessage) {
  try {
    await emailProvider.send(msg);
  } catch (err) {
    logger.error({ err, to: msg.to, subject: msg.subject }, 'Email delivery failed');
  }
}

export const appLink = (path: string) => `${env.APP_URL.replace(/\/$/, '')}${path}`;
