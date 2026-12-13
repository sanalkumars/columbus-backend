import { Controller, Get, Header } from '@nestjs/common';
import { AccessTokenService } from '../tokens/access-token.service.js';

@Controller('auth/.well-known')
export class JwksController {
  constructor(private readonly tokens: AccessTokenService) {}

  @Get('jwks.json')
  @Header('Cache-Control', 'public, max-age=300')
  jwks() {
    return this.tokens.jwks();
  }
}