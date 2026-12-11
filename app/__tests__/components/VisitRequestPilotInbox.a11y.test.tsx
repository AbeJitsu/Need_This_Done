import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import VisitRequestPilotInbox from '@/components/dashboard/VisitRequestPilotInbox';

const requested = {
  reference: '00000000-0000-4000-8000-000000000001', name: 'Sample Customer',
  replyEmail: 'sample@example.org', goals: 'Organize a shelf', preferredDate: '2026-12-11',
  preferredBlock: 'Flexible', serviceZip: '34442', manualFollowUpAt: null,
  accountLink: 'linked', alternateTimeRequested: true,
  alternateDate: '2026-12-13', alternateTime: '14:43',
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows the alternate-request indicator only for a linked operational request without disclosing the requested time', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    visits: [requested, { ...requested, reference: '00000000-0000-4000-8000-000000000002',
      name: 'Unlinked Customer', accountLink: 'review' }], nextCursor: null,
  })));
  render(<VisitRequestPilotInbox lane="operational" proposalsEnabled />);
  const heading = await screen.findByRole('heading', { name: requested.name });
  const request = within(heading.closest('article')!);
  expect(request.getByText('Customer requested another time')).toBeInTheDocument();
  expect(request.getByRole('link', { name: 'Review and propose a time' })).toHaveAttribute(
    'href', `/admin/operations/visit-requests/${requested.reference}`);
  expect(screen.getAllByText('Customer requested another time')).toHaveLength(1);
  expect(screen.queryByText(/2026-12-13|14:43/)).not.toBeInTheDocument();
});

it('does not change the pilot queue when an alternate flag is present', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ visits: [requested], nextCursor: null })));
  render(<VisitRequestPilotInbox />);
  await screen.findByRole('heading', { name: requested.name });
  expect(screen.queryByText('Customer requested another time')).not.toBeInTheDocument();
});


it('links directly to request details even while proposals are off', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ visits: [requested], nextCursor: null })));
  render(<VisitRequestPilotInbox lane="operational" />);
  expect(await screen.findByRole('link', { name: 'Review request' })).toHaveAttribute(
    'href', `/admin/operations/visit-requests/${requested.reference}`);
  expect(screen.queryByRole('link', { name: 'Review and propose a time' })).not.toBeInTheDocument();
});
