import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../common/decorators.js';
import { AccessTokenService } from '../tokens/access-token.service.js';

@ApiTags('jwks')
@Controller('auth/.well-known')
export class JwksController {
  constructor(private readonly tokens: AccessTokenService) {}

  @Public()
  @SkipThrottle()
  @ApiOperation({
    summary: 'Public signing keys',
    description: 'Other services use this to verify access tokens. It contains public keys only.',
  })
  @ApiOkResponse({ description: 'A JSON Web Key Set.' })
  @Get('jwks.json')
  @Header('Cache-Control', 'public, max-age=300')
  jwks() {
    return this.tokens.jwks();
  }
}