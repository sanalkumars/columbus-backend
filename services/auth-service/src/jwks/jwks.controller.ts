import { Controller, Get, Header } from '@nestjs/common';
import { AccessTokenService } from '../tokens/access-token.service.js';
import { Public } from '../common/decorators.js';
import { SkipThrottle } from '@nestjs/throttler';


@Controller('auth/.well-known')
export class JwksController {
  constructor(private readonly tokens: AccessTokenService) {}

  @SkipThrottle()
  @Public()
  @Get('jwks.json')
  @Header('Cache-Control', 'public, max-age=300')
  jwks() {
    return this.tokens.jwks();
  }
}