'use client';

import { useState, type FormEvent } from 'react';
import { easternVisitDate } from '@/lib/visit-scheduling';
import { formatVisitPrice } from '@/lib/visit-pricing';

const demoJobs = ['DEMO-1001', 'DEMO-1002'] as const;
const categories = ['Materials', 'Supplies', 'Other'] as const;
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const maxBytes = 5 * 1024 * 1024;
type Entry = { key: number; job: string; date: string; category: string; description: string; amount: number | null; file: string };
const amountPattern = /^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/;

export default function OwnerExpensePreview({ linkedJob }: { linkedJob?: string }) {
  const jobs = linkedJob ? [linkedJob, ...demoJobs] : demoJobs;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [searchJob, setSearchJob] = useState('');
  const [filterDate, setFilterDate] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const today = easternVisitDate(new Date().toISOString()) ?? '';
  const visible = entries.filter(entry => (!searchJob || (entry.job || 'overhead').toLowerCase().includes(searchJob.trim().toLowerCase()))
    && (!filterDate || entry.date === filterDate) && (!filterCategory || entry.category === filterCategory));

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const get = (name: string) => String(values.get(name) ?? '').trim();
    const file = values.get('receipt');
    const date = get('date'), category = get('category'), job = get('job'), amount = get('amount'), description = get('description');
    setMessage('');
    if (!(file instanceof File) || !file.size || file.size > maxBytes || !imageTypes.includes(file.type)) {
      setError('Choose a receipt photo in a supported image format, up to 5 MB.');
      return;
    }
    if (!date || date > today || !categories.some(value => value === category) || (job && !jobs.some(value => value === job))
      || description.length > 160 || (amount && !amountPattern.test(amount))) {
      setError('Enter a valid receipt date, category and optional amount.');
      return;
    }
    const namesafe = file.name.slice(0, 120);
    const [dollars, cents = ''] = amount.split('.');
    const amountCents = amount ? Number(dollars) * 100 + Number(cents.padEnd(2, '0')) : null;
    setEntries(current => [{ key: current.length + 1, job, date, category, description, amount: amountCents, file: namesafe }, ...current]);
    setError('');
    setMessage('Fictional receipt added. No image was uploaded.');
    form.reset();
  }

  return <>
    <h1>Expense receipts preview</h1>
    <p>Use fictional receipts only. This preview keeps file names and form values in this tab until you leave or reload. It does not upload an image, ask a customer to reimburse you, or charge a card.</p>
    <form className="space-y-3 rounded border p-4" onSubmit={save}>
      <h2>Add a fictional receipt</h2>
      <label className="block">Receipt photo
        <input className="block" type="file" name="receipt" accept={imageTypes.join(',')} capture="environment" required />
      </label>
      <label className="block">Job
        <select className="block max-w-full" name="job" defaultValue={linkedJob ?? ''}>
          <option value="">General overhead (no job)</option>
          {jobs.map(job => <option key={job} value={job}>{job}</option>)}
        </select>
      </label>
      <label className="block">Receipt date
        <input className="block" type="date" name="date" defaultValue={today} max={today} required />
      </label>
      <label className="block">Category
        <select className="block" name="category" required defaultValue="Materials">
          {categories.map(category => <option key={category}>{category}</option>)}
        </select>
      </label>
      <label className="block">Description (optional)
        <input className="block" name="description" maxLength={160} />
      </label>
      <label className="block">Amount in dollars (optional)
        <input className="block" name="amount" inputMode="decimal" maxLength={9} placeholder="12.34" />
      </label>
      <button className="pf-button" type="submit">Add fictional receipt</button>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </form>
    <section className="space-y-3" aria-label="Fictional receipt list">
      <h2>Fictional receipts</h2>
      <label className="block">Search by job number
        <input className="block" value={searchJob} onChange={event => setSearchJob(event.target.value)} />
      </label>
      <label className="block">Filter by date
        <input className="block" type="date" value={filterDate} onChange={event => setFilterDate(event.target.value)} />
      </label>
      <label className="block">Filter by category
        <select className="block" value={filterCategory} onChange={event => setFilterCategory(event.target.value)}>
          <option value="">All categories</option>
          {categories.map(category => <option key={category}>{category}</option>)}
        </select>
      </label>
      {visible.length === 0 ? <p>No matching receipts.</p> : <ul className="space-y-2">
        {visible.map(entry => <li className="rounded border p-3 break-words" key={entry.key}>
          <p>{entry.job || 'General overhead'} · {entry.date} · {entry.category}</p>
          {entry.description && <p>{entry.description}</p>}
          <p>{entry.file}{entry.amount === null ? '' : ' · ' + formatVisitPrice(entry.amount)}</p>
        </li>)}
      </ul>}
    </section>
  </>;
}
