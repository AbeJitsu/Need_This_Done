import type { CALMER_OUTCOMES } from "@/lib/calmer-public";

export default function CalmerServiceArt({ category }: { category: typeof CALMER_OUTCOMES[number]["id"] }) {
  // The title and examples convey the content. This is decorative.
  return <span className="calmer-service-art" data-category={category} aria-hidden="true" />;
}
