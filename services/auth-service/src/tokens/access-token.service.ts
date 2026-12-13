import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFile } from 'node:fs/promises';
import {
  calculateJwkThumbprint,
  exportJWK,
  importPKCS8,
  importSPKI,
  JWK,
  SignJWT,
} from 'jose';
import { User } from '../users/user.entity.js';

type SigningKey = Awaited<ReturnType<typeof importPKCS8>>;

@Injectable()
export class AccessTokenService implements OnModuleInit {
  private privateKey!: SigningKey;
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
    const privatePem = await readFile(this.config.getOrThrow<string>('JWT_PRIVATE_KEY_PATH'), 'utf8');
    const publicPem = await readFile(this.config.getOrThrow<string>('JWT_PUBLIC_KEY_PATH'), 'utf8');

    this.privateKey = await importPKCS8(privatePem, 'RS256');
    const publicKey = await importSPKI(publicPem, 'RS256', { extractable: true });

    const jwk = await exportJWK(publicKey);
    this.kid = await calculateJwkThumbprint(jwk);
    this.publicJwk = { ...jwk, kid: this.kid, alg: 'RS256', use: 'sig' };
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

  /** The public half only. Safe to publish. */
  jwks() {
    return { keys: [this.publicJwk] };
  }
}