import { Organization, OrganizationStatus } from '../organizations/organization.entity.js';
import { Role, User, UserStatus } from '../users/user.entity.js';

export function makeOrg(overrides: Partial<Organization> = {}): Organization {
  return Object.assign(
    new Organization(),
    {
      id: 'org-1',
      name: 'Acme',
      slug: 'acme-abc123',
      status: OrganizationStatus.Active,
      createdAt: new Date(),
    },
    overrides,
  );
}

export function makeUser(overrides: Partial<User> = {}): User {
  const organization = overrides.organization ?? makeOrg();
  return Object.assign(
    new User(),
    {
      id: 'user-1',
      organizationId: organization.id,
      organization,
      email: 'user@example.com',
      username: 'TestRootUser',
      fullName: 'Test User',
      passwordHash: null,
      role: Role.Employee,
      status: UserStatus.Active,
      isRoot: false,
      emailVerifiedAt: new Date(),
      invitedBy: null,
      createdAt: new Date(),
    },
    overrides,
  );
}