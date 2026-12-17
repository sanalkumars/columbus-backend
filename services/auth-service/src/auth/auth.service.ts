import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { hash, verify } from 'argon2';
import { DataSource } from 'typeorm';
import { MailService } from '../mail/mail.service.js';
import {
  Organization,
  OrganizationStatus,
} from '../organizations/organization.entity.js';
import { OrganizationsService } from '../organizations/organizations.service.js';
import { OtpService } from '../otp/otp.service.js';
import { normalizeEmail } from '../users/normalize.js';
import { Role, User, UserStatus } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';
import { RegisterOrganizationDto } from './dto/register-organization.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { VerifyOtpDto } from './dto/verify-otp.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { AccessTokenService } from '../tokens/access-token.service.js';
import { TokensService } from '../tokens/tokens.service.js';
import { ChangePasswordDto } from '../users/dto/change-password.dto.js';

const SENT_MESSAGE =
  'If this email can be used, a 6-digit verification code is on its way.';

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private dummyHash!: string;

  async onModuleInit() {
    // a valid hash to verify against when the account doesn't exist (see login)
    this.dummyHash = await hash('columbus-dummy-password');
  }

  constructor(
    private readonly dataSource: DataSource,
    private readonly users: UsersService,
    private readonly orgs: OrganizationsService,
    private readonly otp: OtpService,
    private readonly mail: MailService,
    private readonly accessTokens: AccessTokenService,
    private readonly refreshTokens: TokensService,
  ) {}

  async registerOrganization(
    dto: RegisterOrganizationDto,
  ): Promise<{ message: string }> {
    const email = normalizeEmail(dto.email);
    const passwordHash = await hash(dto.password); // argon2id; done first so timing is uniform

    const existing = await this.users.findByEmail(email);
    let userId: string;

    if (existing) {
      const unfinished =
        existing.isRoot &&
        existing.organization.status === OrganizationStatus.PendingVerification;
      if (!unfinished) {
        // already a real account: answer exactly as for a new sign-up, send nothing
        this.logger.warn(
          'Registration attempted with an email that is already in use',
        );
        return { message: SENT_MESSAGE };
      }
      // an unfinished sign-up: update it rather than creating a duplicate
      await this.dataSource.transaction(async (m) => {
        await m.update(
          Organization,
          { id: existing.organizationId },
          { name: dto.companyName },
        );
        await m.update(
          User,
          { id: existing.id },
          { fullName: dto.fullName, passwordHash, username: dto.username },
        );
      });
      userId = existing.id;
    } else {
      const created = await this.dataSource.transaction(async (m) => {
        const org = await this.orgs.create(dto.companyName, m);
        return this.users.create(
          {
            organizationId: org.id,
            email,
            fullName: dto.fullName,
            username: dto.username,
            role: Role.Admin,
            status: UserStatus.Invited, // cannot log in until the OTP is verified
            passwordHash,
            isRoot: true,
          },
          m,
        );
      });
      userId = created.id;
    }

    await this.issueAndSendOtp(userId, email, dto.fullName);
    return { message: SENT_MESSAGE };
  }

  async verifyOtp(dto: VerifyOtpDto) {
    const user = await this.users.findByEmail(dto.email);
    if (
      !this.isPendingRoot(user) ||
      !(await this.otp.verify(user.id, dto.code))
    ) {
      throw new BadRequestException('Invalid or expired code');
    }

    await this.dataSource.transaction(async (m) => {
      await this.users.activate(user.id, m);
      await this.orgs.setStatus(
        user.organizationId,
        OrganizationStatus.Active,
        m,
      );
    });

    const fresh = await this.users.findById(user.id); // reload with the new statuses
    if (!fresh) throw new BadRequestException('Invalid or expired code');
    return { verified: true as const, ...(await this.startSession(fresh)) };
  }

  async resendOtp(dto: ResendOtpDto): Promise<{ message: string }> {
    const user = await this.users.findByEmail(dto.email);
    if (this.isPendingRoot(user)) {
      await this.issueAndSendOtp(user.id, user.email, user.fullName);
    }
    return { message: SENT_MESSAGE };
  }

  private isPendingRoot(user: User | null): user is User {
    return (
      !!user &&
      user.isRoot &&
      user.organization.status === OrganizationStatus.PendingVerification
    );
  }

  private async issueAndSendOtp(
    userId: string,
    email: string,
    name: string,
  ): Promise<void> {
    const { code, ttlMinutes } = await this.otp.issue(userId); // 429 inside the cooldown
    try {
      await this.mail.sendOtp(email, name, code, ttlMinutes);
    } catch {
      // MailService already logged it; the user can ask for a new code
    }
  }

  async login(dto: LoginDto) {
    const user = await this.users.findByIdentifier(dto.identifier);

    // Always run one argon2 check, so an unknown account takes as long as a wrong password.
    const passwordOk = await verify(
      user?.passwordHash ?? this.dummyHash,
      dto.password,
    ).catch(() => false);
    if (!user || !user.passwordHash || !passwordOk) {
      throw new UnauthorizedException('Invalid credentials'); // same answer for both cases
    }

    // Only someone who proved the password learns the account's state.
    this.assertCanLogin(user);

    return this.startSession(user);
  }

  private assertCanLogin(user: User): void {
    const org = user.organization;
    if (org.status === OrganizationStatus.PendingVerification) {
      throw new ForbiddenException(
        'Email not verified. Enter the code we emailed you.',
      );
    }
    if (org.status === OrganizationStatus.Suspended) {
      throw new ForbiddenException('Your organization is suspended');
    }
    if (user.status === UserStatus.Deactivated) {
      throw new ForbiddenException('Your account has been deactivated');
    }
    if (user.status !== UserStatus.Active) {
      throw new ForbiddenException('Your account is not active yet');
    }
  }

  private async startSession(user: User, familyId?: string) {
    const { accessToken, expiresIn } = await this.accessTokens.sign(user);
    const refresh = await this.refreshTokens.create(user.id, familyId);
    return {
      accessToken,
      expiresIn,
      refreshToken: refresh.token,
      refreshExpiresAt: refresh.expiresAt,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        fullName: user.fullName,
        role: user.role,
        organizationId: user.organizationId,
      },
    };
  }

  async refresh(rawToken: string) {
    const { user, familyId } = await this.refreshTokens.consume(rawToken);
    try {
      this.assertCanLogin(user); // deactivated, suspended and so on
    } catch {
      await this.refreshTokens.revokeFamily(familyId);
      throw new UnauthorizedException('Session is no longer valid');
    }
    return this.startSession(user, familyId); // same family, new token
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (rawToken) await this.refreshTokens.revokeByToken(rawToken);
  }

  async me(userId: string) {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException('Invalid credentials');
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
      organization: { id: user.organization.id, name: user.organization.name },
    };
  }

    async changePassword(userId: string, dto: ChangePasswordDto) {
    const found = await this.users.findById(userId);
    if (!found) throw new UnauthorizedException('Invalid credentials');

    const user = await this.users.findByIdentifier(found.email); // this lookup loads the hash
    if (!user) throw new UnauthorizedException('Invalid credentials');
    this.assertCanLogin(user); // a deactivated user's old access token must not work here

    const ok = user.passwordHash
      ? await verify(user.passwordHash, dto.currentPassword).catch(() => false)
      : false;
    if (!ok) throw new BadRequestException('Current password is incorrect');
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('The new password must be different');
    }

    await this.users.setPasswordHash(user.id, await hash(dto.newPassword));
    await this.refreshTokens.revokeAllForUser(user.id); // signs out every other device
    return this.startSession(user); // this device gets a fresh session
  }
}
