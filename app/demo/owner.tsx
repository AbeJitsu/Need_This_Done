import React from 'react';
import { createRoot } from 'react-dom/client';
import DemoOwner from '@/components/demo/DemoOwner';
import '../app/globals.css';
import '../app/public-polish.css';
import '../app/portfolio.css';
import './walkthrough.css';

const root = document.getElementById('root');
if (root) createRoot(root).render(<React.StrictMode>
  <div className="public-shell demo-shell">
    <header className="demo-header">
      {/* eslint-disable-next-line @next/next/no-img-element -- standalone offline Vite prototype. */}
      <img src="/favicon.svg" alt="" width="42" height="42" />
      <div><strong>Need This Done</strong><span>CALMER Home Services · Owner view</span></div>
    </header>
    <main className="pf-page demo-main">
      <p className="demo-banner">Interactive prototype · Sample data only</p>
      <DemoOwner />
      <footer className="demo-footer">No database, email, payment or real booking is connected.</footer>
    </main>
  </div>
</React.StrictMode>);
