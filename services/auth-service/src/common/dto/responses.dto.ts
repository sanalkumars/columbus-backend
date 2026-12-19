import { ApiProperty } from '@nestjs/swagger';
import { Role, UserStatus } from '../../users/user.entity.js';

export class MessageResponse {
  message!: string;
}

export class UserSummary {
  id!: string;
  email!: string;
  @ApiProperty({ type: String, nullable: true }) username!: string | null;
  fullName!: string;
  @ApiProperty({ enum: Role, enumName: 'Role' }) role!: Role;
  organizationId!: string;
}

export class SessionResponse {
  /** Short-lived JWT. Send it as "Authorization: Bearer <token>". */
  accessToken!: string;
  /** Lifetime of the access token in seconds. */
  expiresIn!: number;
  user!: UserSummary;
}

export class VerifiedSessionResponse extends SessionResponse {
  verified!: boolean;
}

export class OrganizationSummary {
  id!: string;
  name!: string;
}

export class MeResponse {
  id!: string;
  email!: string;
  @ApiProperty({ type: String, nullable: true }) username!: string | null;
  fullName!: string;
  @ApiProperty({ enum: Role, enumName: 'Role' }) role!: Role;
  @ApiProperty({ enum: UserStatus, enumName: 'UserStatus' }) status!: UserStatus;
  organization!: OrganizationSummary;
}

export class UserView {
  id!: string;
  email!: string;
  @ApiProperty({ type: String, nullable: true }) username!: string | null;
  fullName!: string;
  @ApiProperty({ enum: Role, enumName: 'Role' }) role!: Role;
  @ApiProperty({ enum: UserStatus, enumName: 'UserStatus' }) status!: UserStatus;
  isRoot!: boolean;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) emailVerifiedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
}

export class InviteUserResponse {
  user!: UserView;
  /** False when the user was created but the email failed. Use "resend invite". */
  inviteEmailSent!: boolean;
}