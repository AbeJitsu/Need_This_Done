import type { estimateMeteredVisit } from '@/lib/visit-pricing';
export type DemoRequest = {name:string;email:string;address:string;phone:string;provider:string;textOkay:boolean;marketingOkay:boolean};
export type DemoQuote = {appointment:string;helper:string;travel:number; work:number;travelCap:number;workCap:number;estimate:NonNullable<ReturnType<typeof estimateMeteredVisit>>;limit:NonNullable<ReturnType<typeof estimateMeteredVisit>>};
export type DemoReply = 'accepted' | 'change' | 'declined';
