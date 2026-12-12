'use client';

import type { z } from 'zod';
import type { stripeIssuerVerificationResult } from '@/lib/visit-payment-review';

type StripeBrowser = { handleNextAction(options: { clientSecret: string }): Promise<unknown> };
type StripeFactory = (key: string, options: { stripeAccount: string }) => StripeBrowser;
let loading: Promise<StripeFactory> | undefined;

function loadStripe() {
  const stripe = () => (window as Window & { Stripe?: StripeFactory }).Stripe;
  const existing = stripe();
  if (existing) return Promise.resolve(existing);
  if (!loading) {
    loading = new Promise<StripeFactory>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://js.stripe.com/v3/';
      script.async = true;
      script.referrerPolicy = 'no-referrer';
      const failure = () => {
        window.clearTimeout(timer);
        script.remove();
        reject(new Error('Bank verification unavailable'));
      };
      const timer = window.setTimeout(failure, 15_000);
      script.onerror = failure;
      script.onload = () => {
        const factory = stripe();
        if (!factory) return failure();
        window.clearTimeout(timer);
        resolve(factory);
      };
      document.head.appendChild(script);
    }).catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
  }
  return loading;
}

export async function runVisitBankVerification(handoff: Pick<z.infer<typeof stripeIssuerVerificationResult>, 'publishableKey' | 'account' | 'clientSecret'>) {
  const factory = await loadStripe();
  // The caller always checks the exact saved payment on the server afterwards.
  // Neither a Stripe.js response nor a redirect query marks the visit paid.
  await factory(handoff.publishableKey, { stripeAccount: handoff.account })
    .handleNextAction({ clientSecret: handoff.clientSecret });
}
