import type { estimateMeteredVisit } from '@/lib/visit-pricing';
export type DemoRequest = {category:string;task:string;preference:string;workMinutes:number;zip:string;name:string;email:string;address:string;phone:string;provider:string;textOkay:boolean;marketingOkay:boolean};
export type DemoQuote = {appointment:string;helper:string;travel:number; work:number;travelCap:number;workCap:number;estimate:NonNullable<ReturnType<typeof estimateMeteredVisit>>;limit:NonNullable<ReturnType<typeof estimateMeteredVisit>>};
export type DemoReply = 'accepted' | 'change' | 'declined';
import type { VisitMeterAction } from '@/lib/visit-meter';
import type { calculateMeteredVisit } from '@/lib/visit-pricing';
export type DemoVisitSnapshot = {events: {action: VisitMeterAction; atMs:number}[]; now:number; rates:Parameters<typeof calculateMeteredVisit>[0]; limits:{travel:number;work:number}};
export type DemoVisitCost = NonNullable<ReturnType<typeof calculateMeteredVisit>>;
