import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, LessThan } from 'typeorm';
import { UserToken } from '../invitations/user-token.entity.js';
import { Organization, OrganizationStatus } from '../organizations/organization.entity.js';
import { EmailOtp } from '../otp/email-otp.entity.js';
import { RefreshToken } from '../tokens/refresh-token.entity.js';

const HOUR = 3_600_000;
const UNVERIFIED_ORG_AFTER_MS = 24 * HOUR;
const EXPIRED_GRACE_MS = 24 * HOUR;
const LOCK_KEY = 482_016; // any fixed number; all instances use the same one

export interface CleanupResult {
  organizations: number;
  emailOtps: number;
  userTokens: number;
  refreshTokens: number;
}

const ago = (ms: number) => new Date(Date.now() - ms);

@Injectable()
export class CleanupService {
  private readonly logger = new Logger(CleanupService.name);

  constructor(private readonly dataSource: DataSource) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'auth-cleanup' })
  async scheduled(): Promise<void> {
    try {
      await this.run();
    } catch (err) {
      this.logger.error('Cleanup failed', (err as Error).stack); // never crash the app over this
    }
  }

  /** Returns null when another instance is already running the cleanup. */
  async run(): Promise<CleanupResult | null> {
    const result = await this.dataSource.transaction(async (m) => {
      // Several containers may run this job. Only one gets the lock; the lock
      // is released automatically when the transaction ends.
      const rows: { locked: boolean }[] = await m.query(
        'SELECT pg_try_advisory_xact_lock($1) AS locked',
        [LOCK_KEY],
      );
      if (!rows[0]?.locked) return null;

      // organizations first: their users, OTPs and tokens go with them (ON DELETE CASCADE)
      const orgs = await m.delete(Organization, {
        status: OrganizationStatus.PendingVerification,
        createdAt: LessThan(ago(UNVERIFIED_ORG_AFTER_MS)),
      });
      const otps = await m.delete(EmailOtp, { expiresAt: LessThan(ago(EXPIRED_GRACE_MS)) });
      const userTokens = await m.delete(UserToken, { expiresAt: LessThan(ago(EXPIRED_GRACE_MS)) });
      const refresh = await m.delete(RefreshToken, { expiresAt: LessThan(ago(EXPIRED_GRACE_MS)) });

      return {
        organizations: orgs.affected ?? 0,
        emailOtps: otps.affected ?? 0,
        userTokens: userTokens.affected ?? 0,
        refreshTokens: refresh.affected ?? 0,
      };
    });

    if (result) {
      this.logger.log(`Cleanup finished: ${JSON.stringify(result)}`);
    } else {
      this.logger.log('Cleanup skipped: another instance holds the lock');
    }
    return result;
  }
}