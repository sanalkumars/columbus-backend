import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';
import { inviteEmail, MailContent, otpEmail, passwordResetEmail } from './templates.js';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: ReturnType<typeof nodemailer.createTransport>;
  private readonly from: string;

  constructor(config: ConfigService) {
    const port = config.getOrThrow<number>('SMTP_PORT');
    const user = config.get<string>('SMTP_USER');
    const pass = config.get<string>('SMTP_PASS');

    this.from = config.getOrThrow<string>('MAIL_FROM');
    this.transporter = nodemailer.createTransport({
      host: config.getOrThrow<string>('SMTP_HOST'),
      port,
      secure: port === 465, // 587 uses STARTTLS automatically
      ...(user ? { auth: { user, pass } } : {}), // Mailpit needs no login
    });
  }

  private async send(to: string, content: MailContent): Promise<void> {
    try {
      await this.transporter.sendMail({
        from: this.from,
        to,
        subject: content.subject,
        html: content.html,
        text: content.text,
      });
    } catch (err) {
      // never log the message body: it holds OTPs and links
      this.logger.error(`Failed to send "${content.subject}" to ${to}`, err as Error);
      throw err;
    }
  }

  sendOtp(to: string, name: string, code: string, ttlMinutes: number) {
    return this.send(to, otpEmail(name, code, ttlMinutes));
  }

  sendInvite(to: string, name: string, orgName: string, link: string, ttlHours: number) {
    return this.send(to, inviteEmail(name, orgName, link, ttlHours));
  }

  sendPasswordReset(to: string, name: string, link: string, ttlHours: number) {
    return this.send(to, passwordResetEmail(name, link, ttlHours));
  }
}