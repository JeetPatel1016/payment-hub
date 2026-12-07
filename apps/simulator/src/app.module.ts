import { Module } from '@nestjs/common';
import { HealthModule, createConfigModule, createLoggerModule } from '@payment-hub/server-kit';
import { envSchema } from './config/env.js';

@Module({
  imports: [
    createConfigModule(envSchema),
    createLoggerModule('simulator'),
    HealthModule.forRoot({ checks: [] }),
  ],
})
export class AppModule {}
