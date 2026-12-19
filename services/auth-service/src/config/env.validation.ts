import { plainToInstance, Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsString,
  IsUrl,
  Max,
  Min,
  validateSync,
  IsOptional,
  MinLength,
  IsBoolean,
} from 'class-validator';

enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

class EnvVars {
  @IsEnum(NodeEnv) NODE_ENV!: NodeEnv;
  @IsInt() @Min(1) @Max(65535) PORT!: number;
  @IsString() DATABASE_URL!: string;
  @IsUrl({ require_tld: false }) CORS_ORIGIN!: string;
  @IsUrl({ require_tld: false }) WEB_URL!: string;
  @IsString() SMTP_HOST!: string;
  @IsInt() @Min(1) @Max(65535) SMTP_PORT!: number;
  @IsOptional() @IsString() SMTP_USER?: string;
  @IsOptional() @IsString() SMTP_PASS?: string;
  @IsString() MAIL_FROM!: string;
  @IsString() @MinLength(32) OTP_HMAC_SECRET!: string;
  @IsInt() @Min(1) OTP_TTL_MINUTES!: number;
  @IsInt() @Min(1) OTP_MAX_ATTEMPTS!: number;

  @IsOptional() @IsString() JWT_PRIVATE_KEY?: string;
  @IsOptional() @IsString() JWT_PUBLIC_KEY?: string;
  @IsOptional() @IsString() JWT_PRIVATE_KEY_PATH?: string;
  @IsOptional() @IsString() JWT_PUBLIC_KEY_PATH?: string;

  @IsString() JWT_ISSUER!: string;
  @IsString() JWT_AUDIENCE!: string;

  @IsInt() @Min(60) ACCESS_TOKEN_TTL!: number; // seconds
  @IsInt() @Min(1) REFRESH_TOKEN_TTL_DAYS!: number; // used in item 10
  @Transform(({ obj }) => obj.COOKIE_SECURE === 'true') // reads the raw string; implicit conversion would turn "false" into true
  @IsBoolean()
  COOKIE_SECURE!: boolean;
  @IsInt() @Min(1) INVITE_TTL_HOURS!: number;
  @IsInt() @Min(0) TRUST_PROXY_HOPS!: number;
  @IsString() COOKIE_PATH!: string;
}

export function validateEnv(raw: Record<string, unknown>) {
  const env = plainToInstance(EnvVars, raw, { enableImplicitConversion: true });
  const errors = validateSync(env);
  if (errors.length > 0) {
    const details = errors
      .map((e) => Object.values(e.constraints ?? {}).join(', '))
      .join('\n');
    throw new Error(`Invalid environment:\n${details}`);
  }
  return env;
}
