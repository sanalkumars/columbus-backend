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
  Param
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


@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookie: RefreshCookie,
    private readonly invitations: InvitationsService,
    private readonly users: UsersService
  ) {}

  @Post('register-organization')
  @HttpCode(HttpStatus.ACCEPTED)
  register(@Body() dto: RegisterOrganizationDto) {
    return this.auth.registerOrganization(dto);
  }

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

  @Post('resend-otp')
  @HttpCode(HttpStatus.ACCEPTED)
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.auth.resendOtp(dto);
  }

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

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(this.cookie.read(req));
    this.cookie.clear(res);
  }

  @Post('set-password')
  @HttpCode(HttpStatus.OK)
  setPassword(@Body() dto: SetPasswordDto) {
    return this.invitations.setPassword(dto.token, dto.password, dto.username);
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.invitations.forgotPassword(dto.email);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.invitations.resetPassword(dto.token, dto.password);
  }

  
}
