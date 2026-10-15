import type { Source } from "@/lib/types";
import { isSteamDB } from "@/lib/format";

/** Superscript source links like [3][12]; SteamDB sources are highlighted. */
export default function Cite({ ids, sources }: { ids?: number[]; sources: Source[] }) {
  if (!ids?.length) return null;
  return (
    <span className="cites">
      {ids.map((i) => {
        const s = sources[i];
        if (!s) return null;
        return (
          <a key={i} href={s.url} target="_blank" rel="noreferrer" title={s.title} className={isSteamDB(s.url) ? "cite sdb" : "cite"}>
            {i + 1}
          </a>
        );
      })}
    </span>
  );
}
