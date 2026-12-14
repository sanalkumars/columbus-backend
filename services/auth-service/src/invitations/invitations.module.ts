import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MailModule } from '../mail/mail.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { UsersModule } from '../users/users.module.js';
import { UserToken } from './user-token.entity.js';
import { InvitationsService } from './invitations.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([UserToken]), UsersModule, MailModule, TokensModule],
  providers: [InvitationsService],
  exports: [InvitationsService],
})
export class InvitationsModule {}