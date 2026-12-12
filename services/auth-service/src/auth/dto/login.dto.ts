import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class LoginDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(3, 254)
  identifier!: string; // email or username

  @IsString() @Length(1, 128) password!: string; // never trimmed
}