import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import DemoBooking from '@/components/demo/DemoBooking';
import DemoOwner from '@/components/demo/DemoOwner';
import type {DemoRequest,DemoQuote,DemoReply,DemoVisitSnapshot} from '@/components/demo/demoJourney';
import {readVisitMeter} from '@/lib/visit-meter';
import {calculateMeteredVisit} from '@/lib/visit-pricing';
import DemoMeter from '@/components/demo/DemoMeter';
import DemoReceipt from '@/components/demo/DemoReceipt';
import '../app/globals.css';
import '../app/public-polish.css';
import '../app/portfolio.css';
import './walkthrough.css';

const phases = ['Booking', 'Visit status', 'Checkout'];
function Walkthrough() {
  const [phase, setPhase] = useState(0);
  const [view,setView] = useState<'customer'|'owner'>('customer');
  const [request,setRequest] = useState<DemoRequest>();
  const [quote,setQuote] = useState<DemoQuote>();
  const [reply,setReply] = useState<DemoReply>();
  const [snapshot,setSnapshot] = useState<DemoVisitSnapshot>();
  const visit = snapshot && readVisitMeter(snapshot.events,snapshot.now);
  const cost = snapshot && visit && calculateMeteredVisit(snapshot.rates,snapshot.limits,{travelSeconds:visit.travelSeconds,workSeconds:visit.onSiteSeconds});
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
      {phase === 0 && <>
        <div hidden={view !== 'customer'}><DemoBooking quote={quote} onRequest={value => {setRequest(value);setQuote(undefined);setReply(undefined);setView('owner');}} onReply={value => {setReply(value); if(value !== 'accepted') setQuote(undefined);setView('owner');}} onNext={() => setPhase(1)} /></div>
        
        {reply === 'accepted' && <button type="button" className="pf-button" onClick={() => {setView('owner');setPhase(1);}}>Continue to shared visit</button>}
        {reply === 'declined' && <button type="button" className="pf-button" onClick={() => {setRequest(undefined);setQuote(undefined);setReply(undefined);setView('customer');}}>Return to customer request</button>}
        </>}
      {request && phase < 2 && <div hidden={view !== 'owner'}><DemoOwner request={request} onQuote={value => {setQuote(value);setReply(undefined);setView('customer');}} customerReply={reply} onSnapshot={setSnapshot} /></div>}
      {phase === 1 && <><div className="pf-actions"><button type="button" className="pf-button" onClick={() => setView('owner')}>Owner view</button><button type="button" className="pf-button" onClick={() => setView('customer')}>Customer status</button></div>{view === 'customer' && <DemoMeter shared snapshot={snapshot} onNext={() => setPhase(2)} />}</>}
      {phase === 2 && <DemoReceipt cost={cost ?? undefined} onRestart={() => {setRequest(undefined);setQuote(undefined);setReply(undefined);setSnapshot(undefined);setView('customer');setPhase(0);}} />}
      <footer className="demo-footer">No database, email, payment or real booking is connected.</footer>
    </main>
  </div>;
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<React.StrictMode><Walkthrough /></React.StrictMode>);
