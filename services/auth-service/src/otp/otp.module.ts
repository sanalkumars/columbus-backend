import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailOtp } from './email-otp.entity.js';
import { OtpService } from './otp.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([EmailOtp])],
  providers: [OtpService],
  exports: [OtpService],
})
export class OtpModule {}