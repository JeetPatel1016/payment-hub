import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { isProviderName, type WebhookHeaders } from '@payment-hub/providers';
import { IngestionService, type IngestResult } from './ingestion.service.js';

@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly ingestion: IngestionService) {}

  /**
   * 200 for accepted and duplicate deliveries (the provider must stop retrying),
   * 400 for an invalid signature or an unusable body. Every delivery to a known
   * provider is recorded in raw_events either way.
   */
  @Post(':provider')
  @HttpCode(HttpStatus.OK)
  async receive(
    @Param('provider') provider: string,
    @Body() body: unknown,
    @Headers() headers: WebhookHeaders,
  ): Promise<IngestResult> {
    if (!isProviderName(provider)) {
      throw new NotFoundException(`Unknown provider: ${provider}`);
    }
    // configureApp() gives webhook routes a Buffer; an empty request leaves `{}`.
    const rawBody = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
    const result = await this.ingestion.ingest(provider, rawBody, headers);
    if (result.outcome === 'invalid_signature' || result.outcome === 'malformed') {
      // The reason is stored, not returned: no hints for whoever sent a forgery.
      throw new BadRequestException({ outcome: result.outcome });
    }
    return result;
  }
}
