import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { IsNull, Repository } from 'typeorm';
import { User } from '../users/user.entity.js';
import { RefreshToken } from './refresh-token.entity.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

@Injectable()
export class TokensService {
  private readonly ttlMs: number;

  constructor(
    @InjectRepository(RefreshToken) private readonly repo: Repository<RefreshToken>,
    config: ConfigService,
  ) {
    this.ttlMs = config.getOrThrow<number>('REFRESH_TOKEN_TTL_DAYS') * 24 * 60 * 60 * 1000;
  }

  /** Starts a new token. Pass an existing familyId when rotating. Only the hash is stored. */
  async create(
    userId: string,
    familyId: string = randomUUID(),
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.ttlMs);
    await this.repo.save(
      this.repo.create({ userId, tokenHash: sha256(token), familyId, expiresAt }),
    );
    return { token, expiresAt };
  }

  /**
   * Validates a presented token and marks it used. The caller then issues its replacement.
   * A token that was already used means theft or a replay: the whole family is revoked.
   */
  async consume(raw: string): Promise<{ user: User; familyId: string }> {
    const rec = await this.repo.findOne({
      where: { tokenHash: sha256(raw) },
      relations: { user: { organization: true } },
    });
    if (!rec) throw new UnauthorizedException('Invalid refresh token');

    if (rec.revokedAt) {
      await this.revokeFamily(rec.familyId); // reuse detected
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (rec.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // atomic: when two requests present the same token, only one can win this update
    const used = await this.repo.update(
      { id: rec.id, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    if (used.affected !== 1) {
      await this.revokeFamily(rec.familyId);
      throw new UnauthorizedException('Invalid refresh token');
    }
    return { user: rec.user, familyId: rec.familyId };
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.repo.update({ familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  /** Logout. Silently does nothing for an unknown token. */
  async revokeByToken(raw: string): Promise<void> {
    const rec = await this.repo.findOneBy({ tokenHash: sha256(raw) });
    if (rec) await this.revokeFamily(rec.familyId);
  }

  /** Used when a user is deactivated or their password changes (item 13). */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.repo.update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }
}