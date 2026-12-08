import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  RAZORPAY_EVENT_ID_HEADER,
  RAZORPAY_SIGNATURE_HEADER,
  signRazorpay,
} from '@payment-hub/providers';
import type { Env } from '../config/env.js';

/** Razorpay ids are a prefix plus 14 alphanumeric characters. */
const razorpayId = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 14)}`;

export interface SendRazorpayInput {
  /** Reuse an id to deliver the same event again (a duplicate). */
  eventId?: string;
  event?: string;
}

/**
 * Builds a test-mode Razorpay webhook (shape from Razorpay's docs), signs it
 * with the shared test secret, and posts it to the API like Razorpay would.
 */
@Injectable()
export class RazorpaySender {
  constructor(private readonly config: ConfigService<Env, true>) {}

  async send({ eventId = razorpayId('evt'), event = 'payment.captured' }: SendRazorpayInput) {
    const now = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      entity: 'event',
      account_id: 'acc_simulator',
      event,
      contains: ['payment'],
      payload: {
        payment: {
          entity: {
            id: razorpayId('pay'),
            entity: 'payment',
            amount: 50000, // paise: INR 500.00
            currency: 'INR',
            customer_id: 'cust_simulator01',
            status: 'captured',
            method: 'upi',
            captured: true,
            created_at: now,
          },
        },
      },
      created_at: now,
    });

    const res = await fetch(`${this.config.get('API_URL', { infer: true })}/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [RAZORPAY_SIGNATURE_HEADER]: signRazorpay(
          body,
          this.config.get('RAZORPAY_WEBHOOK_SECRET', { infer: true }),
        ),
        [RAZORPAY_EVENT_ID_HEADER]: eventId,
      },
      body,
    });

    return {
      sent: { eventId, event },
      response: { status: res.status, body: (await res.json().catch(() => null)) as unknown },
    };
  }
}
