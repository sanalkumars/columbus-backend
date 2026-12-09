import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { IsNull, LessThan, MoreThan, Repository } from 'typeorm';
import { EmailOtp } from './email-otp.entity.js';

const RESEND_COOLDOWN_SECONDS = 60;

@Injectable()
export class OtpService {
  private readonly secret: string;
  private readonly ttlMinutes: number;
  private readonly maxAttempts: number;

  constructor(
    @InjectRepository(EmailOtp) private readonly repo: Repository<EmailOtp>,
    config: ConfigService,
  ) {
    this.secret = config.getOrThrow<string>('OTP_HMAC_SECRET');
    this.ttlMinutes = config.getOrThrow<number>('OTP_TTL_MINUTES');
    this.maxAttempts = config.getOrThrow<number>('OTP_MAX_ATTEMPTS');
  }

  /** Creates a new code for the user and returns it so the caller can email it. Never log it. */
  async issue(userId: string): Promise<{ code: string; ttlMinutes: number }> {
    const last = await this.repo.findOne({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
    if (last && Date.now() - last.createdAt.getTime() < RESEND_COOLDOWN_SECONDS * 1000) {
      throw new HttpException(
        'Please wait a minute before requesting another code',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // only one active code per user: retire any earlier ones
    await this.repo.update({ userId, consumedAt: IsNull() }, { consumedAt: new Date() });

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.repo.save(
      this.repo.create({
        userId,
        codeHash: this.hash(userId, code),
        expiresAt: new Date(Date.now() + this.ttlMinutes * 60_000),
      }),
    );
    return { code, ttlMinutes: this.ttlMinutes };
  }

  /** True only for a correct, unexpired, unused code within the attempt limit. */
  async verify(userId: string, code: string): Promise<boolean> {
    const otp = await this.repo.findOne({
      where: { userId, consumedAt: IsNull(), expiresAt: MoreThan(new Date()) },
      order: { createdAt: 'DESC' },
    });
    if (!otp) return false;

    // atomic counter: at most maxAttempts guesses, even with parallel requests
    const bump = await this.repo.update(
      { id: otp.id, consumedAt: IsNull(), attempts: LessThan(this.maxAttempts) },
      { attempts: () => 'attempts + 1' },
    );
    if (bump.affected !== 1) return false;

    if (!this.matches(otp.codeHash, this.hash(userId, code))) return false;

    // single use: only one request can win this update
    const used = await this.repo.update(
      { id: otp.id, consumedAt: IsNull() },
      { consumedAt: new Date() },
    );
    return used.affected === 1;
  }

  private hash(userId: string, code: string): string {
    return createHmac('sha256', this.secret).update(`${userId}:${code}`).digest('hex');
  }

  private matches(a: string, b: string): boolean {
    return timingSafeEqual(Buffer.from(a), Buffer.from(b)); // both are 64 hex characters
  }
}