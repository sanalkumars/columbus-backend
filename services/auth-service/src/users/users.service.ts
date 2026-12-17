import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, QueryFailedError, Repository } from 'typeorm';
import { normalizeEmail, normalizeUsername } from './normalize.js';
import { Role, User, UserStatus } from './user.entity.js';

export interface CreateUserInput {
  organizationId: string;
  email: string;
  fullName: string;
  role: Role;
  username?: string | null;
  status?: UserStatus;
  passwordHash?: string | null;
  isRoot?: boolean;
  invitedBy?: string | null;
  emailVerifiedAt?: Date | null;
}

@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private readonly repo: Repository<User>) {}

  private repoFor(manager?: EntityManager): Repository<User> {
    return manager ? manager.getRepository(User) : this.repo;
  }

  async create(input: CreateUserInput, manager?: EntityManager): Promise<User> {
    const repo = this.repoFor(manager);
    const user = repo.create({
      organizationId: input.organizationId,
      email: normalizeEmail(input.email),
      username: input.username ? normalizeUsername(input.username) : null,
      fullName: input.fullName.trim(),
      role: input.role,
      status: input.status ?? UserStatus.Invited,
      passwordHash: input.passwordHash ?? null,
      isRoot: input.isRoot ?? false,
      invitedBy: input.invitedBy ?? null,
      emailVerifiedAt: input.emailVerifiedAt ?? null,
    });
    try {
      return await repo.save(user);
    } catch (err) {
      // 23505 = Postgres unique violation (email or username already taken)
      if (err instanceof QueryFailedError) {
        const code = (err as { driverError?: { code?: string } }).driverError?.code;
        if (code === '23505') {
          throw new ConflictException('Email or username is already in use');
        }
      }
      throw err;
    }
  }

  /** Login lookup. Loads the password hash and the organization. Use only for login. */
  findByIdentifier(identifier: string): Promise<User | null> {
    const value = identifier.trim().toLowerCase();
    const field = value.includes('@') ? 'email' : 'username';
    return this.repo
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .leftJoinAndSelect('user.organization', 'organization')
      .where(`user.${field} = :value`, { value })
      .getOne();
  }

  findByEmail(email: string, manager?: EntityManager): Promise<User | null> {
    return this.repoFor(manager).findOne({
      where: { email: normalizeEmail(email) },
      relations: { organization: true },
    });
  }

  findById(id: string): Promise<User | null> {
    return this.repo.findOne({ where: { id }, relations: { organization: true } });
  }

  /** Always use this one for admin actions, so an admin can never reach another organization. */
  findByIdInOrg(id: string, organizationId: string): Promise<User | null> {
    return this.repo.findOneBy({ id, organizationId });
  }

  listByOrganization(organizationId: string): Promise<User[]> {
    return this.repo.find({ where: { organizationId }, order: { createdAt: 'ASC' } });
  }

  /** Marks the account active and the email verified (after OTP, or after set-password). */
  async activate(id: string, manager?: EntityManager): Promise<void> {
    await this.repoFor(manager).update(
      { id },
      { status: UserStatus.Active, emailVerifiedAt: new Date() },
    );
  }

  /** Role changes and (de)activation. Revoking refresh tokens happens in the controller layer. */
  async updateInOrg(
    organizationId: string,
    id: string,
    changes: { role?: Role; status?: UserStatus.Active | UserStatus.Deactivated },
  ): Promise<User> {
    const user = await this.findByIdInOrg(id, organizationId);
    if (!user) throw new NotFoundException('User not found');

    const demotes = changes.role !== undefined && changes.role !== Role.Admin;
    const deactivates = changes.status === UserStatus.Deactivated;
    if (user.isRoot && (demotes || deactivates)) {
      throw new ForbiddenException('The root user cannot be demoted or deactivated');
    }

    if (changes.role) user.role = changes.role;
    if (changes.status) {
      // someone who never verified their email goes back to "invited", not "active"
      user.status =
        changes.status === UserStatus.Active && !user.emailVerifiedAt
          ? UserStatus.Invited
          : changes.status;
    }
    return this.repo.save(user);
  }

    async setPasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.repo.update({ id }, { passwordHash });
  }
}