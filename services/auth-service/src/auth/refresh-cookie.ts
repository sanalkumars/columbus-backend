import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';

const NAME = 'refresh_token';

@Injectable()
export class RefreshCookie {
  private readonly secure: boolean;
  private readonly path: string;

  constructor(config: ConfigService) {
    this.secure = config.getOrThrow<boolean>('COOKIE_SECURE');
    this.path = config.getOrThrow<string>('COOKIE_PATH');
  }

  set(res: Response, token: string, expires: Date): void {
    res.cookie(NAME, token, {
      httpOnly: true, // JavaScript in the page can never read it
      secure: this.secure,
      sameSite: 'lax',
      path: this.path,
      expires,
    });
  }

  clear(res: Response): void {
    res.clearCookie(NAME, { httpOnly: true, secure: this.secure, sameSite: 'lax', path: this.path });
  }

  read(req: Request): string | undefined {
    const value = req.cookies?.[NAME];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }
}