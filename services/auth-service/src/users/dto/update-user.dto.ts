import { IsEnum, IsIn, IsOptional } from 'class-validator';
import { Role, UserStatus } from '../user.entity.js';

export class UpdateUserDto {
  /** New role. Only the root user can assign or change "admin". @example "manager" */
  @IsOptional() @IsEnum(Role) role?: Role;

  /** "deactivated" also ends the user's sessions. @example "deactivated" */
  @IsOptional()
  @IsIn([UserStatus.Active, UserStatus.Deactivated])
  status?: UserStatus.Active | UserStatus.Deactivated;
}