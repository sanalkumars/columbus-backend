import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFile } from 'node:fs/promises';
import {
  calculateJwkThumbprint,
  exportJWK,
  importPKCS8,
  importSPKI,
  JWK,
  JWTPayload,
  jwtVerify,
  SignJWT,
} from 'jose';
import { AuthUser } from '../common/auth-user.js';
import { Role, User } from '../users/user.entity.js';

type SigningKey = Awaited<ReturnType<typeof importPKCS8>>;
type VerifyKey = Awaited<ReturnType<typeof importSPKI>>;

@Injectable()
export class AccessTokenService implements OnModuleInit {
  private privateKey!: SigningKey;
  private verifyKey!: VerifyKey;
  private publicJwk!: JWK;
  private kid!: string;

  private readonly issuer: string;
  private readonly audience: string;
  private readonly ttlSeconds: number;

  constructor(private readonly config: ConfigService) {
    this.issuer = config.getOrThrow<string>('JWT_ISSUER');
    this.audience = config.getOrThrow<string>('JWT_AUDIENCE');
    this.ttlSeconds = config.getOrThrow<number>('ACCESS_TOKEN_TTL');
  }

    async onModuleInit() {
    const privatePem = await this.loadPem('JWT_PRIVATE_KEY');
    const publicPem = await this.loadPem('JWT_PUBLIC_KEY');

    this.privateKey = await importPKCS8(privatePem, 'RS256');
    const publicKey = await importSPKI(publicPem, 'RS256', { extractable: true });
    this.verifyKey = publicKey;

    const jwk = await exportJWK(publicKey);
    this.kid = await calculateJwkThumbprint(jwk);
    this.publicJwk = { ...jwk, kid: this.kid, alg: 'RS256', use: 'sig' };
  }

  /** The key comes from an environment variable (AWS) or from a file (local). The variable wins. */
  private async loadPem(name: 'JWT_PRIVATE_KEY' | 'JWT_PUBLIC_KEY'): Promise<string> {
    const inline = this.config.get<string>(name);
    if (inline) return inline.replace(/\\n/g, '\n'); // secret stores often flatten newlines to \n
    const path = this.config.get<string>(`${name}_PATH`);
    if (path) return readFile(path, 'utf8');
    throw new Error(`Set ${name} or ${name}_PATH`);
  }

  async sign(user: User): Promise<{ accessToken: string; expiresIn: number }> {
    const accessToken = await new SignJWT({
      email: user.email,
      role: user.role,
      org_id: user.organizationId,
    })
      .setProtectedHeader({ alg: 'RS256', kid: this.kid, typ: 'JWT' })
      .setSubject(user.id)
      .setIssuer(this.issuer)
      .setAudience(this.audience)
      .setIssuedAt()
      .setExpirationTime(`${this.ttlSeconds}s`)
      .sign(this.privateKey);
    return { accessToken, expiresIn: this.ttlSeconds };
  }

    /** Checks signature, issuer, audience and expiry. Throws on anything wrong. */
  async verify(token: string): Promise<AuthUser> {
    const { payload } = await jwtVerify(token, this.verifyKey, {
      issuer: this.issuer,
      audience: this.audience,
      algorithms: ['RS256'], // refuses "none" and any other algorithm
    });

    const claims = payload as JWTPayload & { email?: unknown; role?: unknown; org_id?: unknown };
    if (
      typeof claims.sub !== 'string' ||
      typeof claims.email !== 'string' ||
      typeof claims.org_id !== 'string' ||
      !Object.values(Role).includes(claims.role as Role)
    ) {
      throw new Error('Malformed token claims');
    }
    return {
      id: claims.sub,
      email: claims.email,
      role: claims.role as Role,
      orgId: claims.org_id,
    };
  }

  /** The public half only. Safe to publish. */
  jwks() {
    return { keys: [this.publicJwk] };
  }
}
