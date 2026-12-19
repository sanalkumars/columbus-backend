import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class LoginDto {
  /** Email address or username. @example "asha@acme.com" */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(3, 254)
  identifier!: string;

  /** The account password. @example "correct-horse-battery" */
  @IsString() @Length(1, 128) password!: string;
}