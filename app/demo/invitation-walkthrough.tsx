// Test harness only. Neither this entry point nor its mailbox is a Next route.
import { createRoot } from 'react-dom/client';
import OperationalRequestStatusRehearsal from '@/components/dashboard/OperationalRequestStatusRehearsal';
import VisitClaim from '@/components/public/VisitClaim';

createRoot(document.getElementById('root')!).render(
  location.pathname === '/visit/claim' ? <VisitClaim testMode /> : <OperationalRequestStatusRehearsal />,
);
