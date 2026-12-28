/** A phone-width window: where side panels become drawers (matches Tailwind's `md`). */
export function isPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
}
