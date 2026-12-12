import { Controller, Get ,Param } from '@nestjs/common';
import { MailService } from './mail/mail.service.js';
import { OtpService } from './otp/otp.service.js';
import { UsersService } from './users/users.service.js';
import { OrganizationsService } from './organizations/organizations.service.js';
import { Role } from './users/user.entity.js';

@Controller('health')
export class AppController {
  constructor(
    private readonly mail: MailService,
    private readonly otp : OtpService,
    private readonly users : UsersService,
    private readonly orgs : OrganizationsService
  ) {}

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

  // @Get('otp-issue/:userId') // TEMPORARY
  // async issue(@Param('userId') userId: string) {
  //   const { code, ttlMinutes } = await this.otp.issue(userId);
  //   await this.mail.sendOtp('otp-test@example.com', 'Tester', code, ttlMinutes);
  //   return { sent: true };
  // }

  // @Get('otp-verify/:userId/:code') // TEMPORARY
  // async verify(@Param('userId') userId: string, @Param('code') code: string) {
  //   return { ok: await this.otp.verify(userId, code) };
  // }

}