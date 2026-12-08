export * from './events.js';
export * from './health.js';

/** Backend services; used as the `service` field on every log line. */
export type ServiceName = 'api' | 'worker' | 'simulator';
