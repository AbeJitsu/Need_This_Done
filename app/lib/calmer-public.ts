/** Public presentation data for the CALMER feature branch. No intake or provider actions. */
import { visitTravelRateLabel, visitWorkRateLabel } from "@/lib/visit-pricing";
import { completedVisitMinutes } from "@/lib/visit-pricing";
import { VISIT_BREAK_MINUTES } from "@/lib/visit-scheduling";
import { PUBLIC_TAGLINE } from "@/lib/public-copy";

// Keep the visible mark and tab icon on the same source, and refresh old tab caches.
export const CALMER_ICON_REVISION = 'calmer-house-1';
export const CALMER_MARK_URL = '/favicon.svg?v=' + CALMER_ICON_REVISION;
export const CALMER_BRAND = {
  name: "NeedThisDone.com",
  serviceName: "CALMER Home Services",
  tagline: PUBLIC_TAGLINE,
  area: "Citrus County, Florida",
  invitation: "Need something done that isn't listed? Just ask.",
} as const;

export const CALMER_NAVIGATION = [
  { href: "/services", label: "Services" },
  { href: "/pricing", label: "Pricing" },
  { href: "/how-it-works", label: "How It Works" },
  { href: "/about", label: "About" },
  { href: "/faq", label: "FAQ" },
] as const;

// Public planning links use neutral copy whether request intake is open or still in preview.
export const CALMER_VISIT_ACTION = { href: "/#request-visit", label: "Plan a visit" } as const;
export const CALMER_HELP_ACTION = { href: "/contact", label: "Find help" } as const;
export const CALMER_VISIT_IDEAS = { href: "/work", label: "Visit Ideas" } as const;
export const CALMER_CHECK_VISIT = { href: "/visit", label: "Check your visit" } as const;
export const CALMER_STATUS_HELP = { href: "/visit", label: "Visit status help" } as const;
export const CALMER_OWNER_ACCESS = { href: "/login?next=/admin/operations", label: "Owner sign-in" } as const;
export const CALMER_REQUEST_MESSAGE = "A request is not a confirmed appointment.";
export const CALMER_VISIT_SPACING_MESSAGE = `After each appointment, we set aside time to drive plus a separate ${VISIT_BREAK_MINUTES}-minute break before the next visit. You never pay for the break.`;
export const CALMER_BOOKING_COMING_SOON = "Bookings are not open yet. Opening soon.";
export const CALMER_PREVIEW_MESSAGE = "This preview doesn’t send requests or take payments.";
export const CALMER_EXTRA_TIME_MESSAGE = "We can keep going only if we both agree and the schedule allows.";
export const CALMER_SCOPE_MESSAGE = "We only accept work that is safe, within our abilities and does not require specialized licensing, permits or provider registration.";
export const CALMER_OUTCOMES = [
  { id: "everyday", name: "Everyday Help", detail: "Get a hand with the everyday tasks that are taking up your time.", examples: ["Clean and tidy a room", "Catch up on laundry", "Tackle everyday chores"] },
  { id: "home", name: "Home & Organization", detail: "Make your space work better for you.", examples: ["Organize a closet", "Assemble furniture", "Sort and set up storage"] },
  { id: "technology", name: "Tech Help", detail: "Get practical help with your devices, software and websites.", examples: ["Set up a printer", "Troubleshoot Wi-Fi", "Get a new device working"] },
  { id: "enjoy", name: "Fun & Recreation", detail: "Make time for a hobby or activity you’d enjoy, with a hand getting started.", examples: ["Set up a hobby space", "Start a creative project", "Get ready for a game night"] },
] as const;

export const CALMER_STEPS = [
  { title: "Tell us what you need", detail: "Use your own words. Pick how much time you’d like to start with. A rough estimate is fine." },
  { title: "Agree on a time", detail: `Agree with us on the work, time and cost before you have an appointment. ${CALMER_VISIT_SPACING_MESSAGE}` },
  { title: "Follow your visit", detail: "Check your status from a private email link. At arrival, a separate email link lets you follow the visit timer. No sign-in needed for either." },
  { title: "Review and pay", detail: "See travel and work separately. The plan is one itemized payment at checkout, not a charge when we arrive." },
] as const;

export const CALMER_RATES = { firstHour: 100, includedMinutes: 60, additionalMinute: 1, maxHours: 8 } as const;
export const LEGACY_CALMER_RATE_MESSAGE = `$${CALMER_RATES.firstHour} for the first hour. $${CALMER_RATES.additionalMinute} for every additional completed minute.`;

export const CALMER_RATE_MESSAGE = visitTravelRateLabel + " and " + visitWorkRateLabel + ". Count only completed minutes, with no minimum.";
export const CALMER_FAQ = [
  { question: "Can I combine different tasks?", answer: "Yes. Bring a list of eligible tasks and we will agree on priorities and what fits the visit." },
  { question: "What does a visit cost?", answer: `${CALMER_RATE_MESSAGE} Agreed expenses are separate.`, link: { href: "/pricing", label: "See the labor estimate" } },
  { question: "What if I need to cancel?", answer: `Plans change, and that’s okay. Before Abe starts driving, there is no travel charge. Once Abe is on the way, ${visitTravelRateLabel.toLowerCase()} applies to completed travel minutes, even if you cancel. You’ll see the accrued amount before confirming cancellation, and you’re always welcome to book again.` },
  { question: "What if I want more time during the visit?", answer: CALMER_EXTRA_TIME_MESSAGE, link: { href: "/pricing", label: "See how extra time is priced" } },
  { question: "Can I request a full day?", answer: `You can estimate up to ${CALMER_RATES.maxHours} hours. Your work and travel estimates are separate. We still need to agree on the tasks and confirm availability.` },
  { question: "Can we work together?", answer: "Yes. We can discuss working alongside you or completing an agreed task independently." },
  { question: "What if my request is not listed?", answer: "Just ask. We review requests individually and exclude work requiring specialized licensing, permits or provider registration." },
  { question: "Is my request a confirmed booking?", answer: `No. ${CALMER_REQUEST_MESSAGE} We agree on the work, time and price first. ${CALMER_PREVIEW_MESSAGE}`, link: { href: "/how-it-works", label: "See how a visit is confirmed" } },
  { question: "Do I need an account to check a visit?", answer: "When booking opens, a private link in your email will show your visit status without a sign-in. Full visit details will require a verified account. Sample quotes don’t create a link.", link: CALMER_STATUS_HELP },
] as const;

// The first hour is the minimum; only completed billable minutes count.
// This pure calculation is not payment authorization or a charge.
export function calculateCalmerLaborCents(elapsedSeconds: number): number | null {
  const minutes = completedVisitMinutes(elapsedSeconds);
  if (minutes === null || elapsedSeconds > CALMER_RATES.maxHours * 3600) return null;
  return CALMER_RATES.firstHour * 100 + Math.max(0, minutes - CALMER_RATES.includedMinutes) * CALMER_RATES.additionalMinute * 100;
}

export function estimateCalmerVisit(hours: number): number | null {
  if (!Number.isInteger(hours) || hours < 1 || hours > CALMER_RATES.maxHours) return null;
  const cents = calculateCalmerLaborCents(hours * 3600);
  return cents === null ? null : cents / 100;
}

// Retain technical service group names for detailed discovery. Examples are candidates only.
export const CALMER_SERVICE_GROUPS = [
  { name: "Home maintenance & assembly", detail: "Discuss eligible minor household projects.", examples: ["Assemble furniture", "Organize freestanding storage", "Discuss nonregulated improvements"] },
  { name: "Computer & hardware help", detail: "Computers, printers and device support.", examples: ["Computer setup", "Printer troubleshooting", "Compatible upgrades"] },
  { name: "Software & home technology", detail: "Help with everyday technology.", examples: ["Home Wi-Fi", "Apps and updates", "File organization and backups"] },
  { name: "Websites & software development", detail: "Discuss your website or software project.", examples: ["Website updates", "Troubleshooting", "Usability improvements"] },
  { name: "Everyday assistance & organization", detail: "Make everyday spaces easier to use.", examples: ["Sort household items", "Organize closets", "Discuss ordinary household tasks"] },
  { name: "Personal projects", detail: "Make progress on something meaningful.", examples: ["Organize hobby supplies", "Plan a project", "Discuss a shared activity"] },
] as const;

export const CALMER_PRINCIPLES = [
  { letter: "C", name: "Cooperate First", spirit: "Work together.", example: "Listen to your needs, ask questions and agree on priorities instead of making assumptions." },
  { letter: "A", name: "Assert Boundaries", spirit: "Respect limits.", example: "Be clear about safety, legal scope, available time and everyone's right to decline." },
  { letter: "L", name: "Let It Go", spirit: "Forgive without ignoring patterns.", example: "Handle honest mistakes with patience. Address repeated problems rather than dismissing them." },
  { letter: "M", name: "Make It Clear", spirit: "Communicate clearly.", example: "Agree on priorities and price. Show travel and work separately, with the travel cap and agreed expenses up front." },
  { letter: "E", name: "Exit Respectfully", spirit: "Maintain respect.", example: "If work cannot continue safely or constructively, explain why and step away professionally." },
  { letter: "R", name: "Return & Repair", spirit: "Take accountability.", example: "When appropriate, reconnect, acknowledge concerns and agree on a reasonable next step." },
] as const;
