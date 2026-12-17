import { IsEnum, IsIn, IsOptional } from 'class-validator';
import { Role, UserStatus } from '../user.entity.js';

export class UpdateUserDto {
  @IsOptional() @IsEnum(Role) role?: Role;

  @IsOptional()
  @IsIn([UserStatus.Active, UserStatus.Deactivated])
  status?: UserStatus.Active | UserStatus.Deactivated;
}