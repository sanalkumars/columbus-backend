import { Controller, Get ,Param } from '@nestjs/common';
import { MailService } from './mail/mail.service.js';
import { OtpService } from './otp/otp.service.js';
import { UsersService } from './users/users.service.js';
import { OrganizationsService } from './organizations/organizations.service.js';
import { InvitationsService } from './invitations/invitations.service.js';
import { Public } from './common/decorators.js';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('health')
@SkipThrottle()
@Controller('health')
export class AppController {
  constructor(
    private readonly mail: MailService,
    private readonly otp : OtpService,
    private readonly users : UsersService,
    private readonly orgs : OrganizationsService,
    private readonly invitations: InvitationsService,
  ) {}

  @Public()
  @Get()
  check() {
    return { status: 'ok' };
  }

}