import Link from "next/link";
import type { Level } from "@/lib/china-shared";

/** Strong / good / weak, as a verdict-coloured pill (China page, game ideas, idea checks). */
export const LEVEL: Record<Level, { label: string; cls: string }> = { strong: { label: "Strong", cls: "v-build" }, good: { label: "Good", cls: "v-consider" }, weak: { label: "Weak", cls: "v-careful" } };

export const LevelPill = ({ level, suffix = "" }: { level: Level; suffix?: string }) => <span className={`vpill ${LEVEL[level].cls}`}>{LEVEL[level].label}{suffix}</span>;

/** The "China angle" box on a game idea or an idea check. */
export default function ChinaFit({ fit, cls, children }: { fit: Level; cls: string; children: React.ReactNode }) {
  return (
    <section className={cls}>
      <h3 className="glance-h">
        China <LevelPill level={fit} suffix=" fit" />
        <Link href="/china" className="small-note">
          China page →
        </Link>
      </h3>
      {children}
    </section>
  );
}
