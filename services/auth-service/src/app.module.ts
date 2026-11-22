import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { UsersModule } from './users/users.module.js';
import { AuthModule } from './auth/auth.module.js';
import { TokensModule } from './tokens/tokens.module.js';
import { JwksModule } from './jwks/jwks.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    UsersModule,
    AuthModule,
    TokensModule,
    JwksModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}