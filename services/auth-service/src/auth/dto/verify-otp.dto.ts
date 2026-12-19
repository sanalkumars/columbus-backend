import { Transform } from 'class-transformer';
import { IsEmail, Matches } from 'class-validator';

export class VerifyOtpDto {
  /** Email the code was sent to. @example "asha@acme.com" */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail()
  email!: string;

  /** The 6-digit code from the email. @example "123456" */
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}