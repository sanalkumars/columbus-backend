import { IsString, Length, MaxLength, MinLength } from 'class-validator';

export class ResetPasswordDto {
  /** The token from the reset link (the "token" query parameter). */
  @IsString() @Length(20, 200) token!: string;

  /** At least 10 characters. @example "a-new-password-123" */
  @IsString() @MinLength(10) @MaxLength(128) password!: string;
}