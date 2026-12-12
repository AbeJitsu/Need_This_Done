import { fireEvent, render, screen } from '@testing-library/react';
import DemoReceipt from '@/components/demo/DemoReceipt';

it('walks through the updated tip choices without collecting a payment', () => {
  render(<DemoReceipt onRestart={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Continue to feedback' }));
  fireEvent.click(screen.getByRole('button', { name: 'Happy' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue to optional tip' }));
  expect(screen.getByRole('button', { name: '7% · $2.1' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: '25% · $7.5' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'No tip' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '15% · $4.5' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm sample tip' }));
  expect(screen.getByText('Thank you for choosing a $4.5 sample tip. Nothing was charged.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Not for now' })).toBeVisible();
});
