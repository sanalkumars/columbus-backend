import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { OrganizationsModule } from '../organizations/organizations.module.js';
import { OtpModule } from '../otp/otp.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { RefreshCookie } from './refresh-cookie.js';
import { InvitationsModule } from '../invitations/invitations.module.js';
import { UsersService } from '../users/users.service.js';


@Module({
  imports: [UsersModule, OrganizationsModule, OtpModule, MailModule , TokensModule ,InvitationsModule ],
  controllers: [AuthController],
  providers: [AuthService, RefreshCookie],
})
export class AuthModule {}