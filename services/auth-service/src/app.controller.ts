import { Controller, Get } from '@nestjs/common';
import { MailService } from './mail/mail.service.js';

@Controller('health')
export class AppController {
  constructor(private readonly mail: MailService) {}

  @Get()
  check() {
    return { status: 'ok' };
  }

  // @Get('mail-test') // TEMPORARY: delete after testing
  // async mailTest() {
  //   await this.mail.sendOtp('test@example.com', 'Sanal', '123456', 10);
  //   await this.mail.sendInvite(
  //     'invitee@example.com', 'Asha', 'Acme <Corp>',
  //     'http://localhost:3000/set-password?token=demo', 48,
  //   );
  //   await this.mail.sendPasswordReset(
  //     'test@example.com', 'Sanal', 'http://localhost:3000/reset-password?token=demo', 1,
  //   );
  //   return { sent: 3 };
  // }
}