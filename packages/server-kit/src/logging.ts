import { ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import type { ServiceName } from '@payment-hub/shared';
import type { BaseEnv } from './config.js';

/**
 * Structured JSON logs (pino) with a `service` field on every line.
 * Development pipes through pino-pretty; everything else stays raw JSON.
 * Health probes are not logged: Docker calls them every few seconds.
 */
export function createLoggerModule(service: ServiceName) {
  return LoggerModule.forRootAsync({
    inject: [ConfigService],
    useFactory: (config: ConfigService<BaseEnv, true>) => {
      const isDev = config.get('NODE_ENV', { infer: true }) === 'development';
      return {
        pinoHttp: {
          level: config.get('LOG_LEVEL', { infer: true }),
          base: { service },
          autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
          redact: ['req.headers.authorization', 'req.headers.cookie'],
          ...(isDev ? { transport: { target: 'pino-pretty', options: { singleLine: true } } } : {}),
        },
      };
    },
  });
}
