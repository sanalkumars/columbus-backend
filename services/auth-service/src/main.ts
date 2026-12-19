import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  const isProduction = config.get<string>('NODE_ENV') === 'production';

  app.set('trust proxy', config.getOrThrow<number>('TRUST_PROXY_HOPS'));

  // Swagger UI needs inline scripts, so the CSP is relaxed outside production only.
  app.use(helmet({ contentSecurityPolicy: isProduction ? undefined : false }));
  app.use(cookieParser());
  app.enableCors({ origin: config.getOrThrow<string>('CORS_ORIGIN'), credentials: true });

  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );

  if (!isProduction) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Columbus Auth API')
        .setDescription(
          'Organization registration, login, invitations and user management for Columbus.\n\n' +
            '**Authorize:** log in, copy the accessToken, click Authorize and paste it. ' +
            'The refresh_token cookie is set by the server and sent by the browser automatically.',
        )
        .setVersion('1.0')
        .addBearerAuth()
        .addCookieAuth('refresh_token')
        .build(),
    );
    SwaggerModule.setup('docs', app, doc, { swaggerOptions: { persistAuthorization: true } });
  }

  const port = config.getOrThrow<number>('PORT');
  await app.listen(port);
  console.log(`Auth service running on port ${port}`);
}

await bootstrap();