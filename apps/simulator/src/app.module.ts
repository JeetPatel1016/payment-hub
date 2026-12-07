import { Module } from '@nestjs/common';
import { HealthModule, createConfigModule, createLoggerModule } from '@payment-hub/server-kit';
import { envSchema } from './config/env.js';
import { RazorpayController } from './razorpay/razorpay.controller.js';
import { RazorpaySender } from './razorpay/razorpay-sender.js';

@Module({
  imports: [
    createConfigModule(envSchema),
    createLoggerModule('simulator'),
    HealthModule.forRoot({ checks: [] }),
  ],
  controllers: [RazorpayController],
  providers: [RazorpaySender],
})
export class AppModule {}
