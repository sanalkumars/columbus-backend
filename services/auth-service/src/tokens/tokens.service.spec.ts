import { UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { makeUser } from '../testing/factories.js';
import { TokensService } from './tokens.service.js';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

function setup() {
  const repo = {
    findOne: vi.fn(),
    findOneBy: vi.fn(),
    update: vi.fn(),
    create: vi.fn((v: unknown) => v),
    save: vi.fn(async (v: unknown) => v),
  };
  const config = { getOrThrow: () => 7 }; // REFRESH_TOKEN_TTL_DAYS
  return { repo, service: new TokensService(repo as never, config as never) };
}

const record = (over: object = {}) => ({
  id: 't1',
  familyId: 'fam-1',
  userId: 'u1',
  user: makeUser({ id: 'u1' }),
  expiresAt: new Date(Date.now() + 60_000),
  revokedAt: null,
  ...over,
});

const revokedFamily = (familyId: string) => [
  expect.objectContaining({ familyId }),
  expect.objectContaining({ revokedAt: expect.any(Date) }),
];

describe('TokensService.create', () => {
  it('stores only the hash of the token it returns', async () => {
    const { service, repo } = setup();
    const { token } = await service.create('u1');
    const saved = repo.save.mock.calls[0][0] as { tokenHash: string };
    expect(saved.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(saved)).not.toContain(token);
  });

  it('expires after the configured number of days', async () => {
    const { service } = setup();
    const { expiresAt } = await service.create('u1');
    const days = (expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);
  });

  it('starts a new family, or continues the one it is given', async () => {
    const { service, repo } = setup();
    await service.create('u1');
    await service.create('u1', 'fam-9');
    const [first, second] = repo.save.mock.calls.map((c) => c[0] as { familyId: string });
    expect(first.familyId).toMatch(/^[0-9a-f-]{36}$/);
    expect(second.familyId).toBe('fam-9');
  });

  it('never issues the same token twice', async () => {
    const { service } = setup();
    const a = await service.create('u1');
    const b = await service.create('u1');
    expect(a.token).not.toBe(b.token);
  });
});

describe('TokensService.consume', () => {
  it('looks the token up by its hash, never by the raw value', async () => {
    const { service, repo } = setup();
    repo.findOne.mockResolvedValueOnce(null);
    await expect(service.consume('raw-token')).rejects.toBeInstanceOf(UnauthorizedException);
    const query = repo.findOne.mock.calls[0][0] as { where: { tokenHash: string } };
    expect(query.where.tokenHash).toBe(sha256('raw-token'));
  });

  it('rejects an unknown token without revoking anything', async () => {
    const { service, repo } = setup();
    repo.findOne.mockResolvedValueOnce(null);
    await expect(service.consume('nope')).rejects.toThrow('Invalid refresh token');
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('treats an already used token as theft and revokes the whole family', async () => {
    const { service, repo } = setup();
    repo.findOne.mockResolvedValueOnce(record({ revokedAt: new Date() }));
    await expect(service.consume('used')).rejects.toThrow('Invalid refresh token');
    expect(repo.update).toHaveBeenCalledWith(...revokedFamily('fam-1'));
  });

  it('rejects an expired token', async () => {
    const { service, repo } = setup();
    repo.findOne.mockResolvedValueOnce(record({ expiresAt: new Date(Date.now() - 1000) }));
    await expect(service.consume('old')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('revokes the family when two requests race on the same token', async () => {
    const { service, repo } = setup();
    repo.findOne.mockResolvedValueOnce(record());
    repo.update.mockResolvedValueOnce({ affected: 0 }); // the other request won
    await expect(service.consume('raced')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(repo.update).toHaveBeenCalledTimes(2);
    expect(repo.update).toHaveBeenLastCalledWith(...revokedFamily('fam-1'));
  });

  it('marks the token used and returns its user and family', async () => {
    const { service, repo } = setup();
    const rec = record();
    repo.findOne.mockResolvedValueOnce(rec);
    repo.update.mockResolvedValueOnce({ affected: 1 });
    await expect(service.consume('good')).resolves.toEqual({ user: rec.user, familyId: 'fam-1' });
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't1' }),
      expect.objectContaining({ revokedAt: expect.any(Date) }),
    );
  });
});

describe('TokensService.revokeByToken', () => {
  it('does nothing for an unknown token', async () => {
    const { service, repo } = setup();
    repo.findOneBy.mockResolvedValueOnce(null);
    await service.revokeByToken('nope');
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('revokes the whole family of a known token', async () => {
    const { service, repo } = setup();
    repo.findOneBy.mockResolvedValueOnce(record());
    await service.revokeByToken('good');
    expect(repo.update).toHaveBeenCalledWith(...revokedFamily('fam-1'));
  });
});