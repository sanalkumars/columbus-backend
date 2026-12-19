import { IsString, Length, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  /** The password you use now. @example "correct-horse-battery" */
  @IsString() @Length(1, 128) currentPassword!: string;

  /** At least 10 characters, and different from the current one. @example "brand-new-password-1" */
  @IsString() @MinLength(10) @MaxLength(128) newPassword!: string;
}