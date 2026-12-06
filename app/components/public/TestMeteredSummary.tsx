import type { readTestMeteredCheckout } from '@/lib/visit-test-receipt';
import type { ReactNode } from 'react';

export type TestMeteredSummaryDetails = Pick<NonNullable<ReturnType<typeof readTestMeteredCheckout>>,
  'outcome' | 'travelMinutes' | 'onSiteMinutes' | 'travelCents' | 'onSiteCents' | 'totalCents'>;

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export default function TestMeteredSummary({ id, details, children }: {
  id: string; details: TestMeteredSummaryDetails; children?: ReactNode;
}) {
  const noAnswer = details.outcome === 'no_answer';
  return <section className="my-4" aria-labelledby={id}>
    <h3 id={id}>{noAnswer ? 'No-answer summary (test)' : 'Test checkout summary'}</h3>
    <p>No money was charged. The scheduling buffer and pauses are not included.</p>
    <dl>
      <div><dt>Travel</dt><dd>{details.travelMinutes} min · {usd.format(details.travelCents / 100)}</dd></div>
      <div><dt>{noAnswer ? 'Waiting at the door' : 'On site'}</dt><dd>{details.onSiteMinutes} min · {usd.format(details.onSiteCents / 100)}</dd></div>
      <div><dt>Test total</dt><dd>{usd.format(details.totalCents / 100)}</dd></div>
    </dl>
    {children}
  </section>;
}
