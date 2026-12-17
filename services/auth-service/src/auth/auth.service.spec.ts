import { describe, expect, it, vi } from 'vitest';
import { AuthUser } from '../common/auth-user.js';
import { OrganizationStatus } from '../organizations/organization.entity.js';
import { makeOrg, makeUser } from '../testing/factories.js';
import { Role, User, UserStatus } from '../users/user.entity.js';
import { UsersAdminService } from '../users/users-admin.service.js';


function people() {
  const org = makeOrg();
  return {
    org,
    root: makeUser({ id: 'root', email: 'root@x.com', role: Role.Admin, isRoot: true, organization: org }),
    adminA: makeUser({ id: 'admin-a', email: 'a@x.com', role: Role.Admin, organization: org }),
    adminB: makeUser({ id: 'admin-b', email: 'b@x.com', role: Role.Admin, organization: org }),
    manager: makeUser({ id: 'mgr', email: 'm@x.com', role: Role.Manager, organization: org }),
    employee: makeUser({ id: 'emp', email: 'e@x.com', role: Role.Employee, organization: org }),
    outsider: makeUser({ id: 'outsider', email: 'o@y.com', organization: makeOrg({ id: 'org-2', name: 'Other Co' }) }),
  };
}

const asAuth = (u: User): AuthUser => ({ id: u.id, email: u.email, role: u.role, orgId: u.organizationId });

function setup(actor: User, others: User[] = []) {
  const everyone = [actor, ...others];
  const users = {
    findById: vi.fn(async (id: string) => everyone.find((u) => u.id === id) ?? null),
    findByIdInOrg: vi.fn(
      async (id: string, orgId: string) =>
        everyone.find((u) => u.id === id && u.organizationId === orgId) ?? null,
    ),
    create: vi.fn(async (input: Record<string, unknown>) =>
      makeUser({ id: 'new-user', ...(input as Partial<User>) }),
    ),
    listByOrganization: vi.fn(async (orgId: string) => everyone.filter((u) => u.organizationId === orgId)),
    updateInOrg: vi.fn(
      async (_org: string, id: string, changes: object) =>
        ({ ...everyone.find((u) => u.id === id), ...changes }) as User,
    ),
  };
  const invitations = {
    sendInvite: vi.fn().mockResolvedValue(undefined),
    resendInvite: vi.fn().mockResolvedValue(undefined),
  };
  const refreshTokens = { revokeAllForUser: vi.fn().mockResolvedValue(undefined) };
  const service = new UsersAdminService(users as never, invitations as never, refreshTokens as never);
  return { service, users, invitations, refreshTokens };
}

const newUser = { email: 'new@x.com', fullName: 'New Person', role: Role.Employee };

describe('UsersAdminService.invite', () => {
  it('creates an invited user in the actor\'s own organization', async () => {
    const p = people();
    const { service, users, invitations } = setup(p.root);
    const result = await service.invite(asAuth(p.root), newUser);
    expect(users.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: p.org.id,
        role: Role.Employee,
        status: UserStatus.Invited,
        invitedBy: 'root',
      }),
    );
    expect(invitations.sendInvite).toHaveBeenCalledWith(expect.anything(), p.org.name);
    expect(result.inviteEmailSent).toBe(true);
  });

  it('lets the root user create an admin', async () => {
    const p = people();
    const { service, users } = setup(p.root);
    await service.invite(asAuth(p.root), { ...newUser, role: Role.Admin });
    expect(users.create).toHaveBeenCalledWith(expect.objectContaining({ role: Role.Admin }));
  });

  it('stops a non-root admin from creating an admin', async () => {
    const p = people();
    const { service, users } = setup(p.adminA);
    await expect(service.invite(asAuth(p.adminA), { ...newUser, role: Role.Admin })).rejects.toThrow(
      'Only the root user can create admins',
    );
    expect(users.create).not.toHaveBeenCalled();
  });

  it('lets a non-root admin invite a manager', async () => {
    const p = people();
    const { service, users } = setup(p.adminA);
    await service.invite(asAuth(p.adminA), { ...newUser, role: Role.Manager });
    expect(users.create).toHaveBeenCalledWith(expect.objectContaining({ role: Role.Manager }));
  });

  it('still returns the user when the email cannot be sent', async () => {
    const p = people();
    const { service, invitations } = setup(p.root);
    invitations.sendInvite.mockRejectedValueOnce(new Error('SMTP down'));
    const result = await service.invite(asAuth(p.root), newUser);
    expect(result.inviteEmailSent).toBe(false);
    expect(result.user.email).toBe('new@x.com');
  });

  it('never exposes a password hash', async () => {
    const p = people();
    const { service } = setup(p.root);
    const result = await service.invite(asAuth(p.root), newUser);
    expect(Object.keys(result.user)).not.toContain('passwordHash');
  });
});

describe('UsersAdminService actor checks (the token is only a hint)', () => {
  const cases: [string, (p: ReturnType<typeof people>) => { actor: User; auth: AuthUser }][] = [
    ['an admin who was deactivated since the token was issued', (p) => ({
      actor: makeUser({ ...p.adminA, status: UserStatus.Deactivated }), auth: asAuth(p.adminA) })],
    ['an admin who was demoted since the token was issued', (p) => ({
      actor: makeUser({ ...p.adminA, role: Role.Employee }), auth: asAuth(p.adminA) })],
    ['an admin whose organization is suspended', (p) => ({
      actor: makeUser({ ...p.adminA, organization: makeOrg({ status: OrganizationStatus.Suspended }) }),
      auth: asAuth(p.adminA) })],
    ['a user who no longer exists', (p) => ({ actor: p.adminA, auth: { ...asAuth(p.adminA), id: 'ghost' } })],
    ['a token whose organization does not match the database', (p) => ({
      actor: p.adminA, auth: { ...asAuth(p.adminA), orgId: 'org-2' } })],
  ];

  it.each(cases)('refuses %s', async (_name, build) => {
    const { actor, auth } = build(people());
    const { service, users } = setup(actor);
    await expect(service.invite(auth, newUser)).rejects.toThrow('You do not have permission to do this');
    expect(users.create).not.toHaveBeenCalled();
  });

  it('refuses a signed-in non-admin even if the guard let them through', async () => {
    const p = people();
    const { service } = setup(p.employee);
    await expect(service.list(asAuth(p.employee))).rejects.toThrow('You do not have permission');
  });
});

describe('UsersAdminService.list', () => {
  it('returns only the actor\'s organization and never a password hash', async () => {
    const p = people();
    const { service, users } = setup(p.root, [p.employee, p.outsider]);
    const list = await service.list(asAuth(p.root));
    expect(users.listByOrganization).toHaveBeenCalledWith('org-1');
    expect(list.map((u) => u.id).sort()).toEqual(['emp', 'root']);
    list.forEach((u) => expect(Object.keys(u)).not.toContain('passwordHash'));
  });
});

describe('UsersAdminService.update', () => {
  it('lets an admin change an employee\'s role', async () => {
    const p = people();
    const { service, users } = setup(p.adminA, [p.employee]);
    await service.update(asAuth(p.adminA), 'emp', { role: Role.Manager });
    expect(users.updateInOrg).toHaveBeenCalledWith('org-1', 'emp', { role: Role.Manager, status: undefined });
  });

  it('treats a user from another organization as not found', async () => {
    const p = people();
    const { service, users } = setup(p.root, [p.outsider]);
    await expect(service.update(asAuth(p.root), 'outsider', { role: Role.Manager })).rejects.toThrow('User not found');
    expect(users.findByIdInOrg).toHaveBeenCalledWith('outsider', 'org-1');
    expect(users.updateInOrg).not.toHaveBeenCalled();
  });

  it('stops a non-root admin from changing another admin', async () => {
    const p = people();
    const { service, users } = setup(p.adminA, [p.adminB]);
    await expect(service.update(asAuth(p.adminA), 'admin-b', { role: Role.Employee })).rejects.toThrow(
      'Only the root user can manage admins',
    );
    expect(users.updateInOrg).not.toHaveBeenCalled();
  });

  it('lets the root user change an admin', async () => {
    const p = people();
    const { service, users } = setup(p.root, [p.adminB]);
    await service.update(asAuth(p.root), 'admin-b', { role: Role.Manager });
    expect(users.updateInOrg).toHaveBeenCalled();
  });

  it('lets nobody change the root user', async () => {
    const p = people();
    const { service, users } = setup(p.adminA, [p.root]);
    await expect(service.update(asAuth(p.adminA), 'root', { status: UserStatus.Deactivated })).rejects.toThrow(
      'The root user cannot be changed',
    );
    expect(users.updateInOrg).not.toHaveBeenCalled();
  });

  it.each([['root'], ['adminA']] as const)('stops %s from changing their own role or status', async (who) => {
    const p = people();
    const actor = p[who];
    const { service } = setup(actor);
    await expect(service.update(asAuth(actor), actor.id, { role: Role.Employee })).rejects.toThrow(
      'You cannot change your own role or status',
    );
  });

  it('stops a non-root admin from promoting someone to admin', async () => {
    const p = people();
    const { service, users } = setup(p.adminA, [p.employee]);
    await expect(service.update(asAuth(p.adminA), 'emp', { role: Role.Admin })).rejects.toThrow(
      'Only the root user can create admins',
    );
    expect(users.updateInOrg).not.toHaveBeenCalled();
  });

  it('lets the root user promote someone to admin', async () => {
    const p = people();
    const { service, users } = setup(p.root, [p.employee]);
    await service.update(asAuth(p.root), 'emp', { role: Role.Admin });
    expect(users.updateInOrg).toHaveBeenCalledWith('org-1', 'emp', expect.objectContaining({ role: Role.Admin }));
  });

  it('rejects an empty update before touching anything', async () => {
    const p = people();
    const { service, users } = setup(p.root);
    await expect(service.update(asAuth(p.root), 'emp', {})).rejects.toThrow('Nothing to update');
    expect(users.findById).not.toHaveBeenCalled();
  });

  it('ends the user\'s sessions when they are deactivated', async () => {
    const p = people();
    const { service, refreshTokens } = setup(p.adminA, [p.employee]);
    await service.update(asAuth(p.adminA), 'emp', { status: UserStatus.Deactivated });
    expect(refreshTokens.revokeAllForUser).toHaveBeenCalledWith('emp');
  });

  it('does not touch sessions for a role change or a reactivation', async () => {
    const p = people();
    const { service, refreshTokens } = setup(p.adminA, [p.employee]);
    await service.update(asAuth(p.adminA), 'emp', { role: Role.Manager });
    await service.update(asAuth(p.adminA), 'emp', { status: UserStatus.Active });
    expect(refreshTokens.revokeAllForUser).not.toHaveBeenCalled();
  });
});

describe('UsersAdminService.resendInvite', () => {
  it('lets an admin resend an invite to a non-admin', async () => {
    const p = people();
    const { service, invitations } = setup(p.adminA, [p.manager]);
    await service.resendInvite(asAuth(p.adminA), 'mgr');
    expect(invitations.resendInvite).toHaveBeenCalledWith('mgr', 'org-1');
  });

  it('keeps invites to admins for the root user only', async () => {
    const p = people();
    const nonRoot = setup(p.adminA, [p.adminB]);
    await expect(nonRoot.service.resendInvite(asAuth(p.adminA), 'admin-b')).rejects.toThrow('Only the root user');
    expect(nonRoot.invitations.resendInvite).not.toHaveBeenCalled();

    const asRoot = setup(p.root, [p.adminB]);
    await asRoot.service.resendInvite(asAuth(p.root), 'admin-b');
    expect(asRoot.invitations.resendInvite).toHaveBeenCalledWith('admin-b', 'org-1');
  });

  it('treats a user from another organization as not found', async () => {
    const p = people();
    const { service } = setup(p.root, [p.outsider]);
    await expect(service.resendInvite(asAuth(p.root), 'outsider')).rejects.toThrow('User not found');
  });
});