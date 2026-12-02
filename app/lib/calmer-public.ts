/** Public presentation data for the CALMER feature branch. No intake or provider actions. */
export const CALMER_BRAND = {
  name: "NeedThisDone.com",
  serviceName: "CALMER Home Services",
  tagline: "Less stress. More done.",
  area: "Citrus County, Florida",
  invitation: "Need something done that isn't listed? Just ask.",
} as const;

export const CALMER_NAVIGATION = [
  { href: "/services", label: "Services" },
  { href: "/pricing", label: "Pricing" },
  { href: "/about", label: "About" },
  { href: "/philosophy", label: "Our Philosophy" },
] as const;

// Until intake is implemented, this leads only to the honest preview notice.
export const CALMER_VISIT_ACTION = { href: "/#request-visit", label: "Request a Visit" } as const;

export const CALMER_RATES = { firstHour: 100, includedMinutes: 60, additionalMinute: 1, maxHours: 8 } as const;

// The first hour is the minimum; only completed billable minutes count.
// This pure calculation is not payment authorization or a charge.
export function calculateCalmerLaborCents(elapsedSeconds: number): number | null {
  if (!Number.isSafeInteger(elapsedSeconds) || elapsedSeconds < 0 || elapsedSeconds > CALMER_RATES.maxHours * 3600) return null;
  const minutes = Math.floor(elapsedSeconds / 60);
  return CALMER_RATES.firstHour * 100 + Math.max(0, minutes - CALMER_RATES.includedMinutes) * CALMER_RATES.additionalMinute * 100;
}

export function estimateCalmerVisit(hours: number): number | null {
  if (!Number.isInteger(hours) || hours < 1 || hours > CALMER_RATES.maxHours) return null;
  const cents = calculateCalmerLaborCents(hours * 3600);
  return cents === null ? null : cents / 100;
}

export const CALMER_RATE_MESSAGE = `$${CALMER_RATES.firstHour} for the first hour. $${CALMER_RATES.additionalMinute} for every additional completed minute.`;

export const CALMER_SERVICE_GROUPS = [
  {"name":"Home maintenance & assembly","detail":"Furniture assembly, painting, minor repairs and everyday household projects.","examples":["Assemble flat-pack furniture","Install freestanding storage and eligible shelving","Touch up paint, caulk and weatherstripping","Handle small, nonstructural household repairs"]},
  {"name":"Computer & hardware help","detail":"Computers, printers, device setup, compatible upgrades and troubleshooting.","examples":["Set up a computer, printer or monitor","Diagnose common hardware issues","Install compatible memory or storage","Connect and configure peripherals"]},
  {"name":"Software & home technology","detail":"Wi-Fi, phones, TVs, apps, backups and help learning your devices.","examples":["Troubleshoot home Wi-Fi and connected devices","Set up phones, tablets, TVs and streaming devices","Install apps and help with software updates","Assist with backups and file organization"]},
  {"name":"Websites & software development","detail":"Website creation, maintenance, bug fixes and scoped software projects.","examples":["Build or update a website","Troubleshoot website errors","Improve usability and accessibility","Discuss custom software and small automation projects"]},
  {"name":"Cleaning & organization","detail":"Household cleaning, decluttering, closets, garages and storage.","examples":["General household cleaning","Organize closets, cabinets and storage","Sort and declutter with your permission","Help prepare rooms or garages for use"]},
  {"name":"Outdoor & routine pool care","detail":"Outdoor assistance, basic cleaning and routine pool care, subject to readiness.","examples":["Clean patios and outdoor areas","Help with basic yard upkeep","Skim and brush residential pools when service is ready","Discuss other routine, nonregulated outdoor tasks"]},
] as const;

export const CALMER_PRINCIPLES = [
  { letter: "C", name: "Cooperate First", spirit: "Work together.", example: "Listen to your needs, ask questions and agree on priorities instead of making assumptions." },
  { letter: "A", name: "Assert Boundaries", spirit: "Respect limits.", example: "Be clear about safety, legal scope, available time and everyone's right to decline." },
  { letter: "L", name: "Let It Go", spirit: "Forgive without ignoring patterns.", example: "Handle honest mistakes with patience. Address repeated problems rather than dismissing them." },
  { letter: "M", name: "Make It Clear", spirit: "Communicate clearly.", example: "Agree on priorities and price. Charge only completed minutes beyond the first-hour minimum, with agreed expenses separate." },
  { letter: "E", name: "Exit Respectfully", spirit: "Maintain respect.", example: "If work cannot continue safely or constructively, explain why and step away professionally." },
  { letter: "R", name: "Return & Repair", spirit: "Take accountability.", example: "When appropriate, reconnect, acknowledge concerns and agree on a reasonable next step." },
] as const;
