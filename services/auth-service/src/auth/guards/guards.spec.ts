import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { Role } from '../../users/user.entity.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { RolesGuard } from './roles.guard.js';

function ctx(req: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

const authUser = { id: 'u1', email: 'a@example.com', role: Role.Admin, orgId: 'o1' };

describe('JwtAuthGuard', () => {
  function setup(isPublic?: boolean) {
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue(isPublic) };
    const tokens = { verify: vi.fn() };
    const guard = new JwtAuthGuard(reflector as never, tokens as never);
    return { guard, tokens };
  }

  it('lets public routes through without looking at a token', async () => {
    const { guard, tokens } = setup(true);
    await expect(guard.canActivate(ctx({ headers: {} }))).resolves.toBe(true);
    expect(tokens.verify).not.toHaveBeenCalled();
  });

  it('rejects a request with no Authorization header', async () => {
    const { guard } = setup();
    await expect(guard.canActivate(ctx({ headers: {} }))).rejects.toThrow('Missing access token');
  });

  it('rejects any scheme other than Bearer', async () => {
    const { guard, tokens } = setup();
    const req = { headers: { authorization: 'Basic abc' } };
    await expect(guard.canActivate(ctx(req))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tokens.verify).not.toHaveBeenCalled();
  });

  it('gives one generic message for expired, tampered and malformed tokens', async () => {
    const { guard, tokens } = setup();
    tokens.verify.mockRejectedValue(new Error('JWTExpired'));
    const req = { headers: { authorization: 'Bearer abc' } };
    await expect(guard.canActivate(ctx(req))).rejects.toThrow('Invalid or expired access token');
  });

  it('attaches the verified user to the request', async () => {
    const { guard, tokens } = setup();
    tokens.verify.mockResolvedValue(authUser);
    const req: Record<string, unknown> = { headers: { authorization: 'Bearer abc' } };
    await expect(guard.canActivate(ctx(req))).resolves.toBe(true);
    expect(tokens.verify).toHaveBeenCalledWith('abc');
    expect(req.user).toEqual(authUser);
  });
});

describe('RolesGuard', () => {
  function setup(required?: Role[]) {
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue(required) };
    return new RolesGuard(reflector as never);
  }

  it.each([[undefined], [[]]])('allows any signed-in user when no roles are required (%j)', (required) => {
    expect(setup(required as Role[] | undefined).canActivate(ctx({ user: authUser }))).toBe(true);
  });

  it('allows a user whose role is listed', () => {
    expect(setup([Role.Admin]).canActivate(ctx({ user: authUser }))).toBe(true);
  });

  it('forbids a user whose role is not listed', () => {
    const employee = { ...authUser, role: Role.Employee };
    expect(() => setup([Role.Admin]).canActivate(ctx({ user: employee }))).toThrow(ForbiddenException);
  });

  it('forbids a request that has no user at all', () => {
    expect(() => setup([Role.Admin]).canActivate(ctx({}))).toThrow(ForbiddenException);
  });
});