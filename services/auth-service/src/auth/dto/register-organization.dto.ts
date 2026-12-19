import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  Length,
  MaxLength,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class RegisterOrganizationDto {
  /** Name of the company. @example "Acme Corp" */
  @Transform(trim) @IsString() @Length(2, 100) companyName!: string;

  /** Full name of the person registering. They become the root admin. @example "Asha Nair" */
  @Transform(trim) @IsString() @Length(2, 100) fullName!: string;

  /** Username of the root person/admin , helpful for signin */
  @Transform(trim) @IsString() @Length(2, 100) username!: string;

  /** Login email of the root admin. A verification code is sent here. @example "asha@acme.com" */
  @Transform(trim) @IsEmail() @MaxLength(254) email!: string;

  /** At least 10 characters. @example "correct-horse-battery" */
  @IsString() @MinLength(10) @MaxLength(128) password!: string;
}
