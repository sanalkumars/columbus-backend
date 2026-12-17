import { Role } from '../users/user.entity.js';

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  orgId: string;
}