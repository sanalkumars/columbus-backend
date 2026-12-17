import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  Get,
  Param,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterOrganizationDto } from './dto/register-organization.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { VerifyOtpDto } from './dto/verify-otp.dto.js';
import { RefreshCookie } from './refresh-cookie.js';
import { InvitationsService } from '../invitations/invitations.service.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { SetPasswordDto } from './dto/set-password.dto.js';
import { UsersService } from '../users/users.service.js';
import type { AuthUser } from '../common/auth-user.js';
import { CurrentUser, Public, Roles } from '../common/decorators.js';
import { Role } from '../users/user.entity.js';
import { ChangePasswordDto } from '../users/dto/change-password.dto.js';
import { Throttle } from '@nestjs/throttler';
import { limits } from '../common/throttle-limits.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookie: RefreshCookie,
    private readonly invitations: InvitationsService,
    private readonly users: UsersService,
  ) {}

  @Public()
  @Throttle(limits.register)
  @Post('register-organization')
  @HttpCode(HttpStatus.ACCEPTED)
  register(@Body() dto: RegisterOrganizationDto) {
    return this.auth.registerOrganization(dto);
  }

  @Public()
  @Throttle(limits.verifyOtp)
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(
    @Body() dto: VerifyOtpDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { refreshToken, refreshExpiresAt, ...body } =
      await this.auth.verifyOtp(dto);
    this.cookie.set(res, refreshToken, refreshExpiresAt);
    return body;
  }

  @Public()
  @Throttle(limits.resendOtp)
  @Post('resend-otp')
  @HttpCode(HttpStatus.ACCEPTED)
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.auth.resendOtp(dto);
  }

  @Public()
  @Throttle(limits.login)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { refreshToken, refreshExpiresAt, ...body } =
      await this.auth.login(dto);
    this.cookie.set(res, refreshToken, refreshExpiresAt);
    return body;
  }

  @Public()
  @Throttle(limits.refresh)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const raw = this.cookie.read(req);
    if (!raw) throw new UnauthorizedException('Invalid refresh token');
    try {
      const { refreshToken, refreshExpiresAt, ...body } =
        await this.auth.refresh(raw);
      this.cookie.set(res, refreshToken, refreshExpiresAt);
      return body;
    } catch (err) {
      this.cookie.clear(res); // a dead cookie should not be sent again
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(this.cookie.read(req));
    this.cookie.clear(res);
  }

  @Public()
  @Throttle(limits.linkPassword)
  @Post('set-password')
  @HttpCode(HttpStatus.OK)
  setPassword(@Body() dto: SetPasswordDto) {
    return this.invitations.setPassword(dto.token, dto.password, dto.username);
  }

  @Public()
  @Throttle(limits.forgotPassword)
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.invitations.forgotPassword(dto.email);
  }

  @Public()
  @Throttle(limits.linkPassword)
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.invitations.resetPassword(dto.token, dto.password);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Get('admin-check') // TEMPORARY
  @Roles(Role.Admin)
  adminCheck(@CurrentUser() user: AuthUser) {
    return { ok: true, you: user };
  }

  @Throttle(limits.changePassword)
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { refreshToken, refreshExpiresAt, ...body } =
      await this.auth.changePassword(user.id, dto);
    this.cookie.set(res, refreshToken, refreshExpiresAt);
    return body;
  }
}
