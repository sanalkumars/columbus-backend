import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { hash } from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import {
  DataSource,
  EntityManager,
  IsNull,
  MoreThan,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { MailService } from '../mail/mail.service.js';
import { OrganizationStatus } from '../organizations/organization.entity.js';
import { TokensService } from '../tokens/tokens.service.js';
import { normalizeEmail, normalizeUsername } from '../users/normalize.js';
import { User, UserStatus } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';
import { TokenPurpose, UserToken } from './user-token.entity.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const INVALID_LINK = 'This link is invalid or has expired';
const RESET_TTL_HOURS = 1;
const FORGOT_MESSAGE = 'If an account exists for this email, we have sent instructions.';

@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);
  private readonly webUrl: string;
  private readonly inviteTtlHours: number;

  constructor(
    @InjectRepository(UserToken) private readonly repo: Repository<UserToken>,
    private readonly dataSource: DataSource,
    private readonly users: UsersService,
    private readonly mail: MailService,
    private readonly refreshTokens: TokensService,
    config: ConfigService,
  ) {
    this.webUrl = config.getOrThrow<string>('WEB_URL').replace(/\/+$/, '');
    this.inviteTtlHours = config.getOrThrow<number>('INVITE_TTL_HOURS');
  }

  /** Emails a set-password link. Used when an admin invites a user and when an invite is resent. */
  async sendInvite(user: User, orgName: string): Promise<void> {
    const token = await this.issue(user.id, TokenPurpose.SetPassword, this.inviteTtlHours);
    await this.mail.sendInvite(
      user.email,
      user.fullName,
      orgName,
      this.link('set-password', token),
      this.inviteTtlHours,
    );
  }

  /** Admin action. The organization check stops an admin from reaching another organization's users. */
  async resendInvite(userId: string, organizationId: string): Promise<void> {
    const user = await this.users.findById(userId);
    if (!user || user.organizationId !== organizationId) {
      throw new NotFoundException('User not found');
    }
    if (user.status !== UserStatus.Invited) {
      throw new ConflictException('This user has already set a password');
    }
    await this.sendInvite(user, user.organization.name);
  }

  async setPassword(
    rawToken: string,
    password: string,
    username?: string,
  ): Promise<{ message: string }> {
    const passwordHash = await hash(password);
    try {
      await this.dataSource.transaction(async (m) => {
        const userId = await this.consume(m, rawToken, TokenPurpose.SetPassword);
        const result = await m.update(
          User,
          { id: userId, status: UserStatus.Invited },
          {
            passwordHash,
            status: UserStatus.Active,
            emailVerifiedAt: new Date(), // they received the link, so the email is theirs
            ...(username ? { username: normalizeUsername(username) } : {}),
          },
        );
        if (result.affected !== 1) throw new BadRequestException(INVALID_LINK);
      });
    } catch (err) {
      throw this.mapUniqueViolation(err); // a taken username rolls back, so the link still works
    }
    return { message: 'Password set. You can now log in.' };
  }

  /** Always answers the same way, so it cannot be used to find out which emails are registered. */
  async forgotPassword(email: string): Promise<{ message: string }> {
    const user = await this.users.findByEmail(normalizeEmail(email));
    if (user && user.organization.status === OrganizationStatus.Active) {
      // not awaited: sending mail is slow, and waiting would reveal that the account exists
      this.sendForgotEmail(user).catch((err: Error) =>
        this.logger.error('Forgot-password email failed', err.stack),
      );
    }
    return { message: FORGOT_MESSAGE };
  }

  async resetPassword(rawToken: string, password: string): Promise<{ message: string }> {
    const passwordHash = await hash(password);
    const userId = await this.dataSource.transaction(async (m) => {
      const id = await this.consume(m, rawToken, TokenPurpose.ResetPassword);
      const result = await m.update(User, { id, status: UserStatus.Active }, { passwordHash });
      if (result.affected !== 1) throw new BadRequestException(INVALID_LINK);
      return id;
    });
    await this.refreshTokens.revokeAllForUser(userId); // sign the user out everywhere
    return { message: 'Password updated. Please log in.' };
  }

  private async sendForgotEmail(user: User): Promise<void> {
    const recent = await this.repo.findOne({
      where: { userId: user.id, createdAt: MoreThan(new Date(Date.now() - 60_000)) },
    });
    if (recent) return; // one email per minute per account, whoever asks

    if (user.status === UserStatus.Invited) {
      // never finished setting up: a fresh invite is the right "forgot" answer
      await this.sendInvite(user, user.organization.name);
    } else if (user.status === UserStatus.Active) {
      const token = await this.issue(user.id, TokenPurpose.ResetPassword, RESET_TTL_HOURS);
      await this.mail.sendPasswordReset(
        user.email,
        user.fullName,
        this.link('reset-password', token),
        RESET_TTL_HOURS,
      );
    } // deactivated users get nothing
  }

  /** Creates a token for the user. Earlier unused tokens of the same purpose stop working. */
  private async issue(userId: string, purpose: TokenPurpose, ttlHours: number): Promise<string> {
    await this.repo.update({ userId, purpose, usedAt: IsNull() }, { usedAt: new Date() });
    const raw = randomBytes(32).toString('base64url');
    await this.repo.save(
      this.repo.create({
        userId,
        purpose,
        tokenHash: sha256(raw),
        expiresAt: new Date(Date.now() + ttlHours * 3_600_000),
      }),
    );
    return raw;
  }

  /** Finds a valid token and marks it used inside the caller's transaction. Returns the user id. */
  private async consume(m: EntityManager, raw: string, purpose: TokenPurpose): Promise<string> {
    const repo = m.getRepository(UserToken);
    const rec = await repo.findOne({
      where: { tokenHash: sha256(raw), purpose, usedAt: IsNull(), expiresAt: MoreThan(new Date()) },
    });
    if (!rec) throw new BadRequestException(INVALID_LINK);

    const used = await repo.update({ id: rec.id, usedAt: IsNull() }, { usedAt: new Date() });
    if (used.affected !== 1) throw new BadRequestException(INVALID_LINK); // lost a race
    return rec.userId;
  }

  private link(path: string, token: string): string {
    return `${this.webUrl}/${path}?token=${encodeURIComponent(token)}`;
  }

  private mapUniqueViolation(err: unknown): unknown {
    if (err instanceof QueryFailedError) {
      const code = (err as { driverError?: { code?: string } }).driverError?.code;
      if (code === '23505') return new ConflictException('That username is already taken');
    }
    return err;
  }
}