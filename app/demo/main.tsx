import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import DemoBooking from '@/components/demo/DemoBooking';
import DemoMeter from '@/components/demo/DemoMeter';
import DemoReceipt from '@/components/demo/DemoReceipt';
import '../app/globals.css';
import '../app/public-polish.css';
import '../app/portfolio.css';
import './walkthrough.css';

const phases = ['Booking', 'Visit status', 'Checkout'];
function Walkthrough() {
  const [phase, setPhase] = useState(0);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [phase]);
  return <div className="public-shell demo-shell">
    <header className="demo-header">
      {/* eslint-disable-next-line @next/next/no-img-element -- standalone offline Vite prototype. */}
      <img src="/favicon.svg" alt="" width="42" height="42" />
      <div><strong>Need This Done</strong><span>CALMER Home Services</span></div>
    </header>
    <main className="pf-page demo-main">
      <p className="demo-banner">Interactive prototype · Sample data only</p>
      <nav aria-label="Walkthrough progress" className="demo-progress">
        {phases.map((label, i) => <span key={label} aria-current={phase === i ? 'step' : undefined}>{i + 1}. {label}</span>)}
      </nav>
      {phase === 0 && <DemoBooking onNext={() => setPhase(1)} />}
      {phase === 1 && <DemoMeter onNext={() => setPhase(2)} />}
      {phase === 2 && <DemoReceipt onRestart={() => setPhase(0)} />}
      <footer className="demo-footer">No database, email, payment or real booking is connected.</footer>
    </main>
  </div>;
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<React.StrictMode><Walkthrough /></React.StrictMode>);
