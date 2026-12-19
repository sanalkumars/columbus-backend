import {
  Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res, UnauthorizedException,
} from '@nestjs/common';
import {
  ApiAcceptedResponse, ApiBearerAuth, ApiCookieAuth, ApiNoContentResponse, ApiOkResponse,
  ApiOperation, ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { AuthUser } from '../common/auth-user.js';
import { CurrentUser, Public } from '../common/decorators.js';
import {
  MeResponse, MessageResponse, SessionResponse, VerifiedSessionResponse,
} from '../common/dto/responses.dto.js';
import { limits } from '../common/throttle-limits.js';
import { InvitationsService } from '../invitations/invitations.service.js';
import { AuthService } from './auth.service.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterOrganizationDto } from './dto/register-organization.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { SetPasswordDto } from './dto/set-password.dto.js';
import { VerifyOtpDto } from './dto/verify-otp.dto.js';
import { RefreshCookie } from './refresh-cookie.js';
import { ChangePasswordDto } from '../users/dto/change-password.dto.js';

@ApiTags('auth')
@ApiTooManyRequestsResponse({
  description: 'Rate limit exceeded. Wait for the number of seconds in the Retry-After header.',
})
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookie: RefreshCookie,
    private readonly invitations: InvitationsService,
  ) {}

  @Public()
  @Throttle(limits.register)
  @ApiOperation({
    summary: 'Register an organization',
    description:
      'Creates the organization and its root admin, then emails a 6-digit code. The answer is identical whether or not the email is already registered.',
  })
  @ApiAcceptedResponse({ type: MessageResponse })
  @Post('register-organization')
  @HttpCode(HttpStatus.ACCEPTED)
  register(@Body() dto: RegisterOrganizationDto) {
    return this.auth.registerOrganization(dto);
  }

  @Public()
  @Throttle(limits.verifyOtp)
  @ApiOperation({
    summary: 'Verify the email code',
    description:
      'Activates the organization and signs the root admin in. Sets the refresh_token cookie. Every failure returns the same generic 400.',
  })
  @ApiOkResponse({ type: VerifiedSessionResponse })
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(@Body() dto: VerifyOtpDto, @Res({ passthrough: true }) res: Response) {
    const { refreshToken, refreshExpiresAt, ...body } = await this.auth.verifyOtp(dto);
    this.cookie.set(res, refreshToken, refreshExpiresAt);
    return body;
  }

  @Public()
  @Throttle(limits.resendOtp)
  @ApiOperation({ summary: 'Send a new verification code', description: 'One code per minute per account.' })
  @ApiAcceptedResponse({ type: MessageResponse })
  @Post('resend-otp')
  @HttpCode(HttpStatus.ACCEPTED)
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.auth.resendOtp(dto);
  }

  @Public()
  @Throttle(limits.login)
  @ApiOperation({
    summary: 'Log in',
    description:
      'Accepts an email or a username. Returns an access token and sets the refresh_token cookie (httpOnly).',
  })
  @ApiOkResponse({ type: SessionResponse })
  @ApiUnauthorizedResponse({ description: 'Wrong identifier or password (the same answer for both).' })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const { refreshToken, refreshExpiresAt, ...body } = await this.auth.login(dto);
    this.cookie.set(res, refreshToken, refreshExpiresAt);
    return body;
  }

  @Public()
  @Throttle(limits.refresh)
  @ApiCookieAuth('refresh_token')
  @ApiOperation({
    summary: 'Get a new access token',
    description:
      'Uses the refresh_token cookie and rotates it. Reusing an old cookie revokes the whole session family.',
  })
  @ApiOkResponse({ type: SessionResponse })
  @ApiUnauthorizedResponse({ description: 'Missing, expired, revoked or reused refresh token.' })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const raw = this.cookie.read(req);
    if (!raw) throw new UnauthorizedException('Invalid refresh token');
    try {
      const { refreshToken, refreshExpiresAt, ...body } = await this.auth.refresh(raw);
      this.cookie.set(res, refreshToken, refreshExpiresAt);
      return body;
    } catch (err) {
      this.cookie.clear(res); // a dead cookie should not be sent again
      throw err;
    }
  }

  @Public()
  @ApiCookieAuth('refresh_token')
  @ApiOperation({ summary: 'Log out', description: 'Revokes the session and clears the cookie.' })
  @ApiNoContentResponse({ description: 'Logged out. Also returned when there was no session.' })
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(this.cookie.read(req));
    this.cookie.clear(res);
  }

  @Public()
  @Throttle(limits.linkPassword)
  @ApiOperation({
    summary: 'Set a password from an invitation link',
    description: 'Activates an invited account. The link works once.',
  })
  @ApiOkResponse({ type: MessageResponse })
  @Post('set-password')
  @HttpCode(HttpStatus.OK)
  setPassword(@Body() dto: SetPasswordDto) {
    return this.invitations.setPassword(dto.token, dto.password, dto.username);
  }

  @Public()
  @Throttle(limits.forgotPassword)
  @ApiOperation({
    summary: 'Request a password reset email',
    description: 'Always answers 200 with the same message, so it cannot reveal which emails exist.',
  })
  @ApiOkResponse({ type: MessageResponse })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.invitations.forgotPassword(dto.email);
  }

  @Public()
  @Throttle(limits.linkPassword)
  @ApiOperation({
    summary: 'Reset a password from an email link',
    description: 'The link works once. Signs the user out on every device.',
  })
  @ApiOkResponse({ type: MessageResponse })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.invitations.resetPassword(dto.token, dto.password);
  }

  @ApiBearerAuth()
  @Throttle(limits.changePassword)
  @ApiOperation({
    summary: 'Change your password',
    description: 'Signs out every other device and returns a fresh session for this one.',
  })
  @ApiOkResponse({ type: SessionResponse })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token.' })
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { refreshToken, refreshExpiresAt, ...body } = await this.auth.changePassword(user.id, dto);
    this.cookie.set(res, refreshToken, refreshExpiresAt);
    return body;
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get the signed-in user' })
  @ApiOkResponse({ type: MeResponse })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid access token.' })
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }
}