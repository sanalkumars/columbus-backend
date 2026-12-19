import { Transform } from 'class-transformer';
import { IsEmail, IsEnum, IsString, Length, MaxLength } from 'class-validator';
import { Role } from '../user.entity.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class InviteUserDto {
  /** Email of the person to invite. @example "ravi@acme.com" */
  @Transform(trim) @IsEmail() @MaxLength(254) email!: string;

  /** Their full name. @example "Ravi Kumar" */
  @Transform(trim) @IsString() @Length(2, 100) fullName!: string;

  /** Role to assign. Only the root user can assign "admin". @example "employee" */
  @IsEnum(Role) role!: Role;
}