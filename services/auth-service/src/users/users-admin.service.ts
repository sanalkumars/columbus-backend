import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuthUser } from '../common/auth-user.js';
import { InvitationsService } from '../invitations/invitations.service.js';
import { OrganizationStatus } from '../organizations/organization.entity.js';
import { TokensService } from '../tokens/tokens.service.js';
import { InviteUserDto } from './dto/invite-user.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { Role, User, UserStatus } from './user.entity.js';
import { UsersService } from './users.service.js';

export function toUserView(u: User) {
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    fullName: u.fullName,
    role: u.role,
    status: u.status,
    isRoot: u.isRoot,
    emailVerifiedAt: u.emailVerifiedAt,
    createdAt: u.createdAt,
  };
}

@Injectable()
export class UsersAdminService {
  private readonly logger = new Logger(UsersAdminService.name);

  constructor(
    private readonly users: UsersService,
    private readonly invitations: InvitationsService,
    private readonly refreshTokens: TokensService,
  ) {}

  async invite(auth: AuthUser, dto: InviteUserDto) {
    const actor = await this.loadActor(auth);
    this.assertCanAssignRole(actor, dto.role);

    const user = await this.users.create({
      organizationId: actor.organizationId,
      email: dto.email,
      fullName: dto.fullName,
      role: dto.role,
      status: UserStatus.Invited, // no password until they use the link
      invitedBy: actor.id,
    });

    let inviteEmailSent = true;
    try {
      await this.invitations.sendInvite(user, actor.organization.name);
    } catch {
      // MailService already logged it. The admin can use "resend invite".
      inviteEmailSent = false;
    }
    return { user: toUserView(user), inviteEmailSent };
  }

  async list(auth: AuthUser) {
    const actor = await this.loadActor(auth);
    const all = await this.users.listByOrganization(actor.organizationId);
    return all.map(toUserView);
  }

  async update(auth: AuthUser, id: string, dto: UpdateUserDto) {
    if (dto.role === undefined && dto.status === undefined) {
      throw new BadRequestException('Nothing to update: send a role or a status');
    }
    const actor = await this.loadActor(auth);
    const target = await this.users.findByIdInOrg(id, actor.organizationId);
    if (!target) throw new NotFoundException('User not found');

    this.assertCanManage(actor, target);
    if (dto.role !== undefined) this.assertCanAssignRole(actor, dto.role);

    const updated = await this.users.updateInOrg(actor.organizationId, id, {
      role: dto.role,
      status: dto.status,
    });
    if (dto.status === UserStatus.Deactivated) {
      await this.refreshTokens.revokeAllForUser(id); // ends their sessions at the next refresh
    }
    return toUserView(updated);
  }

  async resendInvite(auth: AuthUser, id: string) {
    const actor = await this.loadActor(auth);
    const target = await this.users.findByIdInOrg(id, actor.organizationId);
    if (!target) throw new NotFoundException('User not found');

    this.assertCanManage(actor, target);
    await this.invitations.resendInvite(id, actor.organizationId); // 409 if already active
    return { message: 'Invitation sent' };
  }

  /** The token is only a hint. The database decides whether this person may still act. */
  private async loadActor(auth: AuthUser): Promise<User> {
    const actor = await this.users.findById(auth.id);
    if (
      !actor ||
      actor.organizationId !== auth.orgId ||
      actor.status !== UserStatus.Active ||
      actor.role !== Role.Admin ||
      actor.organization.status !== OrganizationStatus.Active
    ) {
      this.logger.warn(`Admin action refused for user ${auth.id}`);
      throw new ForbiddenException('You do not have permission to do this');
    }
    return actor;
  }

  private assertCanAssignRole(actor: User, role: Role): void {
    if (role === Role.Admin && !actor.isRoot) {
      throw new ForbiddenException('Only the root user can create admins');
    }
  }

  private assertCanManage(actor: User, target: User): void {
    if (target.id === actor.id) {
      throw new ForbiddenException('You cannot change your own role or status');
    }
    if (target.isRoot) {
      throw new ForbiddenException('The root user cannot be changed');
    }
    if (target.role === Role.Admin && !actor.isRoot) {
      throw new ForbiddenException('Only the root user can manage admins');
    }
  }
}