/**
 * Category-name matching shared by the research side (lib/weekly.ts, lib/track-record.ts): two names are the
 * same category when they match after normalising, or share most of their meaningful words. The desktop
 * app's pages use the same rule (desktop/src/web/text.rs `similar`).
 */

const STOP = new Set(["and", "or", "the", "a", "of", "for", "with", "games", "game", "sims", "sim", "like", "s"]);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const words = (s: string) => new Set(norm(s).split(" ").filter((w) => w && !STOP.has(w)));

export function similar(a: string, b: string) {
  if (norm(a) === norm(b)) return true;
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return false;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / (wa.size + wb.size - shared) >= 0.6;
}
