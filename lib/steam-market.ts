import "server-only";
import { addAi } from "./ai";
import type { MarketApp, SteamMarket } from "./types";

/**
 * Steam store data handed to the researcher at the start of each run: weekly top sellers,
 * popular new indie releases and the most-wishlisted upcoming indie games, each with price,
 * reviews, tags and release date. All of it comes from Valve's public store APIs, so a run
 * still has solid Steam numbers when SteamDB blocks automated fetches.
 * For the China page (lib/china.ts) each game also gets Simplified Chinese support, its price on
 * the Chinese store and how many of its reviews are written in Simplified Chinese.
 */

const API = "https://api.steampowered.com";
const STORE = "https://store.steampowered.com";
const INDIE_TAG = 492;
const CONTEXT = { language: "english", country_code: "US" };
/** New releases older than this are dropped from the "popular new" list. */
const NEW_RELEASE_DAYS = 90;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${new URL(url).pathname} returned ${res.status}`);
  return (await res.json()) as T;
}

const withInput = (url: string, input: unknown) => {
  const u = new URL(url);
  u.searchParams.set("input_json", JSON.stringify(input));
  if (process.env.STEAM_WEB_API_KEY) u.searchParams.set("key", process.env.STEAM_WEB_API_KEY);
  return u.toString();
};

/** Store search lists (the JSON behind store.steampowered.com/search). Appids are read from the capsule URLs. */
async function storeSearch(filter: string, count: number, tag?: number): Promise<number[]> {
  const u = new URL(`${STORE}/search/results/`);
  u.searchParams.set("json", "1");
  u.searchParams.set("filter", filter);
  u.searchParams.set("count", String(count));
  u.searchParams.set("cc", "US");
  u.searchParams.set("l", "english");
  if (tag) u.searchParams.set("tags", String(tag));
  const json = await getJson<{ items?: { logo?: string }[] }>(u.toString());
  const ids = (json.items ?? []).map((i) => Number(/\/apps\/(\d+)\//.exec(i.logo ?? "")?.[1])).filter((id) => id > 0);
  return [...new Set(ids)];
}

async function weeklyTopSellers(count: number): Promise<number[]> {
  const json = await getJson<{ response?: { ranks?: { appid?: number }[] } }>(
    withInput(`${API}/IStoreTopSellersService/GetWeeklyTopSellers/v1/`, { country_code: "US", context: CONTEXT, page_count: count }),
  );
  return (json.response?.ranks ?? []).map((r) => r.appid ?? 0).filter((id) => id > 0).slice(0, count);
}

async function tagNames(): Promise<Map<number, string>> {
  const rows = await getJson<{ tagid: number; name: string }[]>(`${STORE}/tagdata/populartags/english`);
  return new Map(rows.map((r) => [r.tagid, r.name]));
}

type StoreItem = {
  appid?: number;
  id?: number;
  name?: string;
  /** 0 = game; DLC, soundtracks and so on have other values. */
  type?: number;
  is_early_access?: boolean;
  is_coming_soon?: boolean;
  tagids?: number[];
  basic_info?: { developers?: { name?: string }[] };
  reviews?: { summary_filtered?: { review_count?: number; percent_positive?: number; review_score_label?: string } };
  release?: { steam_release_date?: number; is_coming_soon?: boolean; coming_soon_display?: string };
  best_purchase_option?: { formatted_final_price?: string };
  is_free?: boolean;
  /** elanguage 6 = Simplified Chinese (Steam's ELanguage). */
  supported_languages?: { elanguage?: number; supported?: boolean; subtitles?: boolean; full_audio?: boolean }[];
};
const SCHINESE = 6;

/** Price, reviews, tags and release date for a set of apps, in batches. */
async function appDetails(appids: number[], tags: Map<number, string>): Promise<Map<number, MarketApp>> {
  const out = new Map<number, MarketApp>();
  for (let i = 0; i < appids.length; i += 50) {
    const json = await getJson<{ response?: { store_items?: StoreItem[] } }>(
      withInput(`${API}/IStoreBrowseService/GetItems/v1/`, {
        ids: appids.slice(i, i + 50).map((appid) => ({ appid })),
        context: CONTEXT,
        data_request: { include_basic_info: true, include_tag_count: 8, include_release: true, include_reviews: true, include_supported_languages: true },
      }),
    );
    for (const it of json.response?.store_items ?? []) {
      const appid = it.appid ?? it.id;
      if (!appid || !it.name || (it.type ?? 0) !== 0) continue;
      const review = it.reviews?.summary_filtered;
      const released = it.release?.steam_release_date;
      const comingSoon = Boolean(it.is_coming_soon || it.release?.is_coming_soon);
      out.set(appid, {
        appid,
        name: it.name,
        price: it.is_free ? "Free" : it.best_purchase_option?.formatted_final_price,
        // For upcoming games Steam's date is often a placeholder ("2027"), so only keep real release dates.
        released: released && !comingSoon ? new Date(released * 1000).toISOString().slice(0, 10) : undefined,
        comingSoon: comingSoon || undefined,
        earlyAccess: it.is_early_access || undefined,
        reviews: review?.review_count || undefined,
        positivePct: review?.review_count ? review.percent_positive : undefined,
        reviewLabel: review?.review_count ? review.review_score_label : undefined,
        tags: (it.tagids ?? []).map((t) => tags.get(t)).filter((t): t is string => Boolean(t)),
        developers: (it.basic_info?.developers ?? []).map((d) => d.name ?? "").filter(Boolean),
        ...(it.supported_languages?.length ? { zh: { supported: it.supported_languages.some((l) => l.elanguage === SCHINESE && (l.supported || l.subtitles || l.full_audio)) } } : {}),
      });
    }
  }
  return out;
}

/** Prices on the Chinese store (same API, Chinese store context). */
async function chinaPrices(appids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (let i = 0; i < appids.length; i += 50) {
    const json = await getJson<{ response?: { store_items?: StoreItem[] } }>(
      withInput(`${API}/IStoreBrowseService/GetItems/v1/`, {
        ids: appids.slice(i, i + 50).map((appid) => ({ appid })),
        context: { language: "schinese", country_code: "CN" },
        data_request: {},
      }),
    );
    for (const it of json.response?.store_items ?? []) {
      const appid = it.appid ?? it.id;
      const price = it.is_free ? "Free" : it.best_purchase_option?.formatted_final_price;
      if (appid && price) out.set(appid, price);
    }
  }
  return out;
}

/** Review counts for one game, in one language or all (same filters): total and positive. */
async function reviewCount(appid: number, language: "schinese" | "all"): Promise<{ total: number; positive?: number } | undefined> {
  const json = await getJson<{ success?: number; query_summary?: { total_reviews?: number; total_positive?: number } }>(
    `${STORE}/appreviews/${appid}?json=1&language=${language}&purchase_type=all&review_type=all&filter=recent&num_per_page=0`,
  );
  const n = json.query_summary?.total_reviews;
  const p = json.query_summary?.total_positive;
  return json.success === 1 && typeof n === "number" ? { total: n, positive: typeof p === "number" ? p : undefined } : undefined;
}

/** Fills in each game's Chinese data. A few requests at a time; a game Steam doesn't answer for is skipped. */
async function addChina(apps: MarketApp[], errors: string[]) {
  const prices = await settled(chinaPrices(apps.map((a) => a.appid)), new Map<number, string>(), errors, "Chinese store prices");
  const reviewed = apps.filter((a) => (a.reviews ?? 0) >= 20);
  let failed = 0;
  for (let i = 0; i < reviewed.length; i += 6) {
    await Promise.all(
      reviewed.slice(i, i + 6).map(async (a) => {
        const [zh, all] = await Promise.all([reviewCount(a.appid, "schinese"), reviewCount(a.appid, "all")]).catch(() => [undefined, undefined]);
        if (zh === undefined || !all?.total) return void failed++;
        a.zh = { ...a.zh, reviews: zh.total, total: all.total, ...(zh.positive !== undefined ? { positive: zh.positive } : {}) };
      }),
    );
  }
  for (const a of apps) {
    const p = prices.get(a.appid);
    if (p) a.zh = { ...a.zh, priceCN: p };
  }
  if (failed) errors.push(`Chinese review counts: ${failed} of ${reviewed.length} games didn't answer`);
}

const settled = <T>(p: Promise<T>, fallback: T, errors: string[], what: string) =>
  p.catch((err) => {
    errors.push(`${what}: ${err instanceof Error ? err.message : String(err)}`);
    return fallback;
  });

/** Never throws: whatever fails is listed in `errors` and the rest is still returned. */
export async function getSteamMarket(): Promise<SteamMarket> {
  const fetchedAt = new Date().toISOString();
  const errors: string[] = [];
  const [top, fresh, wished, tags] = await Promise.all([
    settled(weeklyTopSellers(25), [], errors, "Weekly top sellers"),
    settled(storeSearch("popularnew", 60, INDIE_TAG), [], errors, "Popular new indie releases"),
    settled(storeSearch("popularwishlist", 25, INDIE_TAG), [], errors, "Most-wishlisted indie games"),
    settled(tagNames(), new Map<number, string>(), errors, "Tag names"),
  ]);
  const all = [...new Set([...top, ...fresh, ...wished])];
  const details = all.length ? await settled(appDetails(all, tags), new Map<number, MarketApp>(), errors, "Game details") : new Map<number, MarketApp>();
  const pick = (ids: number[]) => ids.map((id) => details.get(id)).filter((a): a is MarketApp => Boolean(a));

  const cutoff = Date.now() - NEW_RELEASE_DAYS * 86_400_000;
  const market = {
    fetchedAt,
    topSellers: pick(top),
    newIndie: pick(fresh).filter((a) => a.released && new Date(a.released).getTime() >= cutoff).slice(0, 20),
    upcomingIndie: pick(wished).filter((a) => a.comingSoon).slice(0, 20),
    errors,
  };
  const shown = [...new Map([...market.topSellers, ...market.newIndie, ...market.upcomingIndie].map((a) => [a.appid, a])).values()];
  // Problems here only go to the server log: the research prompt lists `errors`, and the China numbers are extra.
  const zhErrors: string[] = [];
  if (shown.length) await addChina(shown, zhErrors).catch((err) => zhErrors.push(err instanceof Error ? err.message : String(err)));
  if (zhErrors.length) console.warn("[steam] Chinese data:", zhErrors.join("; "));
  // Each game's AI disclosure from its store page (cached; also log-only).
  const aiLog: string[] = [];
  if (shown.length) await addAi(shown, aiLog).catch((err) => aiLog.push(err instanceof Error ? err.message : String(err)));
  if (aiLog.length) console.warn("[steam]", aiLog.join("; "));
  return market;
}
