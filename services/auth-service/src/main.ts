import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import cookieParser from 'cookie-parser';


async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(cookieParser());
    
  const port = process.env.PORT ?? 3000;

  await app.listen(port ?? 3000);
  console.log(`Auth service running on port ${port}`);

}
await bootstrap();
