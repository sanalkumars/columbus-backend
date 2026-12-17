import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OtpService } from './otp.service.js';

const CONFIG: Record<string, unknown> = {
  OTP_HMAC_SECRET: 'x'.repeat(32),
  OTP_TTL_MINUTES: 10,
  OTP_MAX_ATTEMPTS: 5,
};

function setup() {
  const repo = {
    findOne: vi.fn(),
    update: vi.fn(),
    create: vi.fn((v: unknown) => v),
    save: vi.fn(async (v: unknown) => v),
  };
  const config = { getOrThrow: (key: string) => CONFIG[key] };
  const service = new OtpService(repo as never, config as never);
  return { service, repo };
}

/** Issues a code and returns it together with the record the service stored. */
async function issueOne(userId = 'user-1') {
  const ctx = setup();
  ctx.repo.findOne.mockResolvedValueOnce(null); // no recent code, so no cooldown
  ctx.repo.update.mockResolvedValue({ affected: 0 });
  const { code } = await ctx.service.issue(userId);
  const saved = ctx.repo.save.mock.calls[0][0] as {
    userId: string;
    codeHash: string;
    expiresAt: Date;
  };
  ctx.repo.update.mockReset();
  return { ...ctx, code, saved };
}

const stored = (saved: object, over: object = {}) => ({
  id: 'otp-1',
  attempts: 0,
  consumedAt: null,
  ...saved,
  ...over,
});

describe('OtpService.issue', () => {
  it('returns a six digit code and stores only its hash', async () => {
    const { code, saved } = await issueOne();
    expect(code).toMatch(/^\d{6}$/);
    expect(saved.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(saved.codeHash).not.toBe(code);
    expect(saved.userId).toBe('user-1');
  });

  it('sets the expiry from the configured time to live', async () => {
    const { saved } = await issueOne();
    const minutes = (saved.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9.9);
    expect(minutes).toBeLessThanOrEqual(10);
  });

  it('retires earlier unused codes for the user', async () => {
    const ctx = setup();
    ctx.repo.findOne.mockResolvedValueOnce(null);
    ctx.repo.update.mockResolvedValue({ affected: 1 });
    await ctx.service.issue('user-1');
    expect(ctx.repo.update).toHaveBeenCalledWith(
      { userId: 'user-1', consumedAt: expect.anything() },
      { consumedAt: expect.any(Date) },
    );
  });

  it('refuses a second code inside the cooldown', async () => {
    const ctx = setup();
    ctx.repo.findOne.mockResolvedValueOnce({ createdAt: new Date() });
    const attempt = ctx.service.issue('user-1');
    await expect(attempt).rejects.toBeInstanceOf(HttpException);
    await expect(attempt).rejects.toMatchObject({ status: 429 });
    expect(ctx.repo.save).not.toHaveBeenCalled();
  });

  it('allows a new code once the cooldown has passed', async () => {
    const ctx = setup();
    ctx.repo.findOne.mockResolvedValueOnce({ createdAt: new Date(Date.now() - 61_000) });
    ctx.repo.update.mockResolvedValue({ affected: 0 });
    await expect(ctx.service.issue('user-1')).resolves.toMatchObject({ ttlMinutes: 10 });
  });
});

describe('OtpService.verify', () => {
  it('accepts the correct code once', async () => {
    const ctx = await issueOne();
    ctx.repo.findOne.mockResolvedValueOnce(stored(ctx.saved));
    ctx.repo.update.mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 1 });
    await expect(ctx.service.verify('user-1', ctx.code)).resolves.toBe(true);
    expect(ctx.repo.update).toHaveBeenCalledTimes(2); // count the attempt, then consume the code
  });

  it('only looks at codes that are unused and unexpired', async () => {
    const ctx = await issueOne();
    ctx.repo.findOne.mockResolvedValueOnce(null);
    await ctx.service.verify('user-1', ctx.code);
    const query = ctx.repo.findOne.mock.calls.at(-1)?.[0] as { where: object };
    expect(Object.keys(query.where).sort()).toEqual(['consumedAt', 'expiresAt', 'userId']);
  });

  it('rejects a wrong code', async () => {
    const ctx = await issueOne();
    const wrong = ctx.code === '000000' ? '111111' : '000000';
    ctx.repo.findOne.mockResolvedValueOnce(stored(ctx.saved));
    ctx.repo.update.mockResolvedValueOnce({ affected: 1 });
    await expect(ctx.service.verify('user-1', wrong)).resolves.toBe(false);
    expect(ctx.repo.update).toHaveBeenCalledTimes(1); // the attempt counted, the code was not consumed
  });

  it('rejects when there is no active code', async () => {
    const ctx = setup();
    ctx.repo.findOne.mockResolvedValueOnce(null);
    await expect(ctx.service.verify('user-1', '123456')).resolves.toBe(false);
    expect(ctx.repo.update).not.toHaveBeenCalled();
  });

  it('rejects once the attempt limit is used up, even with the right code', async () => {
    const ctx = await issueOne();
    ctx.repo.findOne.mockResolvedValueOnce(stored(ctx.saved, { attempts: 5 }));
    ctx.repo.update.mockResolvedValueOnce({ affected: 0 }); // the guarded counter update matches nothing
    await expect(ctx.service.verify('user-1', ctx.code)).resolves.toBe(false);
  });

  it('lets only one of two parallel requests consume the code', async () => {
    const ctx = await issueOne();
    ctx.repo.findOne.mockResolvedValueOnce(stored(ctx.saved));
    ctx.repo.update.mockResolvedValueOnce({ affected: 1 }).mockResolvedValueOnce({ affected: 0 });
    await expect(ctx.service.verify('user-1', ctx.code)).resolves.toBe(false);
  });

  it('does not accept one user\'s code for another user', async () => {
    const ctx = await issueOne('user-1');
    ctx.repo.findOne.mockResolvedValueOnce(stored(ctx.saved));
    ctx.repo.update.mockResolvedValueOnce({ affected: 1 });
    await expect(ctx.service.verify('user-2', ctx.code)).resolves.toBe(false);
  });
});