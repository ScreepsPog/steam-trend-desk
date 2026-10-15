import type { LiveCharts, LiveGame } from "./types";

/**
 * Live concurrent-player data comes straight from Valve's public charts API —
 * the same Steam data SteamDB displays. Every game links to its SteamDB page
 * for history and verification. (SteamDB asks people not to scrape it,
 * so the app reads Steam's API and links to SteamDB instead.)
 */

export const steamdbApp = (appid: number) => `https://steamdb.info/app/${appid}/`;
export const steamdbCharts = (appid: number) => `https://steamdb.info/app/${appid}/charts/`;
export const steamdbSearch = (name: string) =>
  `https://steamdb.info/search/?a=app&q=${encodeURIComponent(name)}`;
export const steamStore = (appid: number) => `https://store.steampowered.com/app/${appid}/`;
export const steamCapsule = (appid: number) =>
  `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/capsule_sm_120.jpg`;

const API = "https://api.steampowered.com";

function withInput(url: string, input: unknown) {
  const u = new URL(url);
  u.searchParams.set("input_json", JSON.stringify(input));
  if (process.env.STEAM_WEB_API_KEY) u.searchParams.set("key", process.env.STEAM_WEB_API_KEY);
  return u.toString();
}

type RankRow = {
  rank?: number;
  appid?: number;
  concurrent_in_game?: number;
  peak_in_game?: number;
  item?: { name?: string };
};

async function fetchNames(appids: number[]): Promise<Record<number, string>> {
  const url = withInput(`${API}/IStoreBrowseService/GetItems/v1/`, {
    ids: appids.map((appid) => ({ appid })),
    context: { language: "english", country_code: "US" },
    data_request: { include_basic_info: true },
  });
  const res = await fetch(url, { next: { revalidate: 86400 } });
  if (!res.ok) return {};
  const json = (await res.json()) as {
    response?: { store_items?: { appid?: number; id?: number; name?: string }[] };
  };
  const names: Record<number, string> = {};
  for (const item of json.response?.store_items ?? []) {
    const id = item.appid ?? item.id;
    if (id && item.name) names[id] = item.name;
  }
  return names;
}

/** Top games by current concurrent players. Cached for 10 minutes. */
export async function getLiveCharts(limit = 25): Promise<LiveCharts> {
  const fetchedAt = new Date().toISOString();
  try {
    const url = withInput(`${API}/ISteamChartsService/GetGamesByConcurrentPlayers/v1/`, {
      context: { language: "english", country_code: "US" },
      data_request: { include_basic_info: true },
    });
    const res = await fetch(url, { next: { revalidate: 600 } });
    if (!res.ok) throw new Error(`Steam API ${res.status}`);
    const json = (await res.json()) as { response?: { ranks?: RankRow[] } };
    const rows = (json.response?.ranks ?? []).filter((r) => r.appid).slice(0, limit);
    if (!rows.length) throw new Error("Steam API returned no ranks");

    const missing = rows.filter((r) => !r.item?.name).map((r) => r.appid!);
    const names = missing.length ? await fetchNames(missing).catch(() => ({})) : {};

    const games: LiveGame[] = rows.map((r, i) => ({
      rank: r.rank ?? i + 1,
      appid: r.appid!,
      name: r.item?.name ?? (names as Record<number, string>)[r.appid!] ?? `App ${r.appid}`,
      current: r.concurrent_in_game,
      peakToday: r.peak_in_game,
    }));
    return { fetchedAt, ok: true, games };
  } catch (err) {
    return {
      fetchedAt,
      ok: false,
      games: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const ART_CDN = "https://shared.fastly.steamstatic.com/store_item_assets/";

type AssetItem = { appid?: number; id?: number; assets?: { asset_url_format?: string; small_capsule?: string; header?: string } };

/**
 * Store art for a set of games: { appid: { capsule (231x87), header (460x215) } }.
 * Newer games keep art under hashed paths, so the paths come from Valve's store API
 * rather than being guessed. Cached for a day; returns {} if the API is unreachable.
 */
export async function getArt(appids: number[]): Promise<Record<number, { capsule?: string; header?: string }>> {
  const ids = [...new Set(appids.filter((id) => Number.isInteger(id) && id > 0))];
  const out: Record<number, { capsule?: string; header?: string }> = {};
  for (let i = 0; i < ids.length; i += 50) {
    try {
      const url = withInput(`${API}/IStoreBrowseService/GetItems/v1/`, {
        ids: ids.slice(i, i + 50).map((appid) => ({ appid })),
        context: { language: "english", country_code: "US" },
        data_request: { include_assets: true },
      });
      const res = await fetch(url, { next: { revalidate: 86400 }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const json = (await res.json()) as { response?: { store_items?: AssetItem[] } };
      for (const it of json.response?.store_items ?? []) {
        const id = it.appid ?? it.id;
        const fmt = it.assets?.asset_url_format;
        if (!id || !fmt) continue;
        const file = (name?: string) => (name ? ART_CDN + fmt.replace("${FILENAME}", name) : undefined);
        out[id] = { capsule: file(it.assets?.small_capsule), header: file(it.assets?.header) };
      }
    } catch {}
  }
  return out;
}
