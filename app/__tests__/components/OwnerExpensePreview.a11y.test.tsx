import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OwnerExpensePreview from '@/components/dashboard/OwnerExpensePreview';

afterEach(() => { cleanup(); window.sessionStorage.clear(); vi.unstubAllGlobals(); });

it('records fictional job receipts and overhead, then filters without any upload', () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  render(<OwnerExpensePreview />);
  const photo = screen.getByLabelText('Receipt photo');
  // jsdom's FormData does not carry FileList changes from fireEvent.
  const NativeFormData = FormData;
  let selected = new File(['receipt'], 'materials.png', { type: 'image/png' });
  vi.stubGlobal('FormData', class extends NativeFormData {
    constructor(form: HTMLFormElement) { super(form); this.set('receipt', selected); }
  });
  fireEvent.change(screen.getByLabelText('Job'), { target: { value: 'DEMO-1001' } });
  fireEvent.change(screen.getByLabelText('Amount in dollars (optional)'), { target: { value: '12.34' } });
  fireEvent.submit(photo.closest('form')!);
  expect(screen.getByRole('status')).toHaveTextContent('No image was uploaded');
  expect(screen.getByText('materials.png · $12.34')).toBeVisible();

  selected = new File(['receipt'], 'overhead.webp', { type: 'image/webp' });
  fireEvent.change(screen.getByLabelText('Category', { exact: true }), { target: { value: 'Supplies' } });
  fireEvent.submit(photo.closest('form')!);
  expect(screen.getByText(/General overhead · .* Supplies/)).toBeVisible();

  const list = within(screen.getByRole('region', { name: 'Fictional receipt list' }));
  fireEvent.change(list.getByLabelText('Search by job number'), { target: { value: '1001' } });
  expect(list.getByText('materials.png · $12.34')).toBeVisible();
  expect(list.queryByText('overhead.webp')).toBeNull();
  fireEvent.change(list.getByLabelText('Filter by category'), { target: { value: 'Supplies' } });
  expect(list.getByText('No matching receipts.')).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('rejects a non-image without adding an entry', () => {
  render(<OwnerExpensePreview />);
  const NativeFormData = FormData;
  vi.stubGlobal('FormData', class extends NativeFormData {
    constructor(form: HTMLFormElement) {
      super(form);
      this.set('receipt', new File(['file'], 'bad.html', { type: 'text/html' }));
    }
  });
  fireEvent.submit(screen.getByLabelText('Receipt photo').closest('form')!);
  expect(screen.getByRole('alert')).toHaveTextContent('supported image format');
  expect(screen.getByText('No matching receipts.')).toBeVisible();
});

it('defaults to the scoped visit reference while keeping the overhead option', () => {
  const job = 'b0f1f4e6-8c54-4137-b46e-6d9b2bf8c811';
  render(<OwnerExpensePreview linkedJob={job} />);
  const select = screen.getByLabelText('Job');
  expect(select).toHaveValue(job);
  fireEvent.change(select, { target: { value: '' } });
  expect(select).toHaveValue('');
});


it('restores only mock metadata across reload in the same preview scope', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const previewScope = 'a'.repeat(64);
  const job = 'b0f1f4e6-8c54-4137-b46e-6d9b2bf8c811';
  const NativeFormData = FormData;
  vi.stubGlobal('FormData', class extends NativeFormData {
    constructor(form: HTMLFormElement) {
      super(form);
      this.set('receipt', new File(['private-data-never-store'], 'private-file.png', { type: 'image/png' }));
    }
  });
  const first = render(<OwnerExpensePreview linkedJob={job} previewScope={previewScope} />);
  const button = screen.getByRole('button', { name: 'Add fictional receipt' });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.change(screen.getByLabelText('Description (optional)'), { target: { value: 'private description' } });
  fireEvent.change(screen.getByLabelText('Amount in dollars (optional)'), { target: { value: '15.75' } });
  fireEvent.submit(screen.getByLabelText('Receipt photo').closest('form')!);
  expect(screen.getByText('private-file.png · $15.75')).toBeVisible();
  const raw = window.sessionStorage.getItem('calmer.expense-preview.v1:' + previewScope);
  expect(raw).toContain('"job":"linked"');
  expect(raw).not.toMatch(/private|b0f1f4e6/i);
  first.unmount();

  const reopened = render(<OwnerExpensePreview linkedJob={job} previewScope={previewScope} />);
  expect(await screen.findByText('Fictional receipt photo selected · $15.75')).toBeVisible();
  expect(screen.getByText(new RegExp(job + ' ·'))).toBeVisible();
  expect(screen.queryByText('private description')).toBeNull();
  reopened.unmount();

  render(<OwnerExpensePreview previewScope={'b'.repeat(64)} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add fictional receipt' })).not.toBeDisabled());
  expect(screen.getByText('No matching receipts.')).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});
