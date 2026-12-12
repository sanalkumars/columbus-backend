import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class RegisterOrganizationDto {
  @Transform(trim) @IsString() @Length(2, 100) companyName!: string;
  @Transform(trim) @IsString() @Length(2, 100) fullName!: string;
  @Transform(trim) @IsString() @Length(2, 100) username!: string;
  @Transform(trim) @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MinLength(10) @MaxLength(128) password!: string; // never trimmed
}