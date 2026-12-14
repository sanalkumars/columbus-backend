import { Transform } from 'class-transformer';
import { IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';

export class SetPasswordDto {
  @IsString() @Length(20, 200) token!: string;

  @IsString() @MinLength(10) @MaxLength(128) password!: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() !== '' ? value.trim().toLowerCase() : undefined,
  )
  @Matches(/^[a-z0-9_]{3,30}$/, {
    message: 'username must be 3 to 30 characters: lowercase letters, digits and underscore',
  })
  username?: string;
}