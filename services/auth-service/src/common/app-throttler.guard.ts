import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

// Here only the IP counts. Otherwise an attacker could dodge the limit by changing the email.
const IP_ONLY_PATHS = ['/auth/register-organization'];

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> {
    const ip: string = req.ip ?? 'unknown';
    const path: string = req.path ?? '';
    if (IP_ONLY_PATHS.some((p) => path.endsWith(p))) return ip;

    const body = req.body as { identifier?: unknown; email?: unknown } | undefined;
    const raw = body?.identifier ?? body?.email;
    if (typeof raw === 'string' && raw.trim() !== '') {
      return `${ip}|${raw.trim().toLowerCase().slice(0, 254)}`;
    }
    return ip;
  }
}