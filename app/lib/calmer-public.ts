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

export const CALMER_RATES = { firstHour: 100, additionalHour: 50, maxHours: 4 } as const;

export function estimateCalmerVisit(hours: number): number | null {
  if (!Number.isFinite(hours) || hours < 1 || hours > CALMER_RATES.maxHours || !Number.isInteger(hours * 2)) return null;
  return CALMER_RATES.firstHour + (hours - 1) * CALMER_RATES.additionalHour;
}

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
  { letter: "M", name: "Make It Clear", spirit: "Communicate clearly.", example: "Agree on tasks, estimated prices and changes before starting additional work." },
  { letter: "E", name: "Exit Respectfully", spirit: "Maintain respect.", example: "If work cannot continue safely or constructively, explain why and step away professionally." },
  { letter: "R", name: "Return & Repair", spirit: "Take accountability.", example: "When appropriate, reconnect, acknowledge concerns and agree on a reasonable next step." },
] as const;
