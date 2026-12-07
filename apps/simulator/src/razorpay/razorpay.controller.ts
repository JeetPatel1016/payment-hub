import { BadRequestException, Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { z } from 'zod';
import { RazorpaySender } from './razorpay-sender.js';

const sendSchema = z.object({
  eventId: z.string().min(1).optional(),
  event: z.string().min(1).optional(),
});

@Controller('send')
export class RazorpayController {
  constructor(private readonly sender: RazorpaySender) {}

  /** POST /send/razorpay  {"eventId"?: "...", "event"?: "payment.captured"} */
  @Post('razorpay')
  @HttpCode(HttpStatus.OK)
  send(@Body() body: unknown) {
    const input = sendSchema.safeParse(body ?? {});
    if (!input.success) throw new BadRequestException(z.prettifyError(input.error));
    return this.sender.send(input.data);
  }
}
