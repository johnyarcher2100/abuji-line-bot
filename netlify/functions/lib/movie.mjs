// 阿布吉電影情報站：TFAI 全國票房 TOP10 + Nominatim 附近電影院
// 票房資料源：國家電影及視聽文化中心 OpenData（免金鑰，週更新）
//   https://boxofficetw.tfai.org.tw/OpenData/statistic/since2016
//   注意：此端點是 2016 以來累計（Amounts 與 TotalAmounts 相同），不是當週票房，
//   卡片標示「累計票房」避免誤導。原檔約 2.5MB / 7000+ 筆，只快取 TOP10 在記憶體。
// 場次/座位：無可靠免費合法來源，不爬影城網站；品牌官網標官方、搜尋連結明示非官方。
// TMDB（選配）：Netlify env TMDB_API_KEY 有設定才顯示海報/評分，無 key 直接跳過。
import { dist } from "./parking.mjs";
import { nominatimSearch } from "./food.mjs";

const TFAI_URL = "https://boxofficetw.tfai.org.tw/OpenData/statistic/since2016";
const CACHE_TTL = 12 * 60 * 60 * 1000; // 週更新資料，快取 12 小時
let boxCache = { at: 0, data: null };
let boxPromise = null;

const fmtMoney = (n) => "NT$ " + (Number(n) || 0).toLocaleString("zh-TW");
const fmtNum = (n) => (Number(n) || 0).toLocaleString("zh-TW");
const fmtDate = (s) => String(s || "").slice(0, 10) || "—";

// TMDB 海報/評分（有 key 才查，失敗或查無就跳過，不影響票房卡）
async function tmdbInfo(name) {
  const key = (process.env.TMDB_API_KEY || "").trim();
  if (!key) return null;
  try {
    const isBearer = key.startsWith("eyJ"); // v4 Read Access Token 是 JWT，v3 是 api_key
    const url = "https://api.themoviedb.org/3/search/movie?language=zh-TW&query=" +
      encodeURIComponent(name) + (isBearer ? "" : "&api_key=" + encodeURIComponent(key));
    const r = await fetch(url, {
      headers: isBearer ? { Authorization: "Bearer " + key } : {},
      signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const hit = (j.results || []).find((m) => m.poster_path) || (j.results || [])[0];
    if (!hit) return null;
    return {
      poster: hit.poster_path ? "https://image.tmdb.org/t/p/w500" + hit.poster_path : "",
      rating: hit.vote_average ? Number(hit.vote_average).toFixed(1) : "",
    };
  } catch { return null; }
}

export async function fetchBoxOfficeTop10() {
  if (boxCache.data && Date.now() - boxCache.at < CACHE_TTL) return boxCache.data;
  if (boxPromise) return boxPromise;
  boxPromise = (async () => {
    const r = await fetch(TFAI_URL, {
      headers: { "User-Agent": "abuji-line-bot" },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error("TFAI " + r.status);
    const j = await r.json();
    const list = [...(j.List || [])]
      .filter((m) => m && m.Name)
      .sort((a, b) => (Number(b.Amounts) || 0) - (Number(a.Amounts) || 0))
      .slice(0, 10)
      .map((m, i) => ({
        rank: i + 1,
        name: String(m.Name).trim(),
        country: String(m.Country || "").trim(),
        releaseDate: fmtDate(m.ReleaseDate),
        theaters: Number(m.TheaterCount) || 0,
        tickets: Number(m.Tickets) || 0,
        amounts: Number(m.Amounts) || 0,
        totalTickets: Number(m.TotalTickets) || 0,
        totalAmounts: Number(m.TotalAmounts) || 0,
      }));
    if (!list.length) throw new Error("TFAI empty list");
    // 近期熱播：近 60 天上映且累計票房前 3（全國熱播，非個別影院場次；不足 3 部放寬 180 天）
    const endMs = Date.parse(fmtDate(j.End)) || Date.now();
    const recent = (days) => [...(j.List || [])]
      .filter((m) => m && m.Name && m.ReleaseDate &&
        endMs - Date.parse(fmtDate(m.ReleaseDate)) >= 0 &&
        endMs - Date.parse(fmtDate(m.ReleaseDate)) <= days * 864e5)
      .sort((a, b) => (Number(b.Amounts) || 0) - (Number(a.Amounts) || 0))
      .slice(0, 3)
      .map((m) => ({ name: String(m.Name).trim(), releaseDate: fmtDate(m.ReleaseDate), amounts: Number(m.Amounts) || 0 }));
    let hot = recent(60);
    if (hot.length < 3) hot = recent(180);
    if ((process.env.TMDB_API_KEY || "").trim()) {
      const infos = await Promise.allSettled(list.map((m) => tmdbInfo(m.name)));
      infos.forEach((res, i) => {
        if (res.status === "fulfilled" && res.value) Object.assign(list[i], res.value);
      });
    }
    const data = { start: fmtDate(j.Start), end: fmtDate(j.End), list, hot };
    boxCache = { at: Date.now(), data };
    return data;
  })();
  try { return await boxPromise; } finally { boxPromise = null; }
}

// 近期熱播 3 部（失敗回空陣列，不擋電影院卡）
export async function fetchHotMovies() {
  try { return (await fetchBoxOfficeTop10()).hot || []; } catch { return []; }
}

export function boxOfficeFlex(data) {
  return {
    type: "flex",
    altText: "台灣票房 TOP10（2016 以來累計）",
    contents: {
      type: "carousel",
      contents: data.list.map((m) => ({
        type: "bubble", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
        ...(m.poster ? { hero: { type: "image", url: m.poster, size: "full", aspectRatio: "2:3", aspectMode: "cover" } } : {}),
        body: { type: "box", layout: "vertical", spacing: "sm", contents: [
          { type: "text", text: `🏆 第 ${m.rank} 名`, size: "sm", weight: "bold", color: "#B71C1C" },
          { type: "text", text: m.name, weight: "bold", size: "xl", wrap: true },
          { type: "text", text: `💰 累計票房 ${fmtMoney(m.totalAmounts || m.amounts)}`, size: "xl", weight: "bold", color: "#D84315", wrap: true },
          { type: "text", text: "2016 年以來累計，非當週票房", size: "xs", color: "#888888", wrap: true },
          { type: "text", text: `🎟️ 售票 ${fmtNum(m.tickets)} 張（累計 ${fmtNum(m.totalTickets)} 張）`, size: "sm", color: "#555555", wrap: true },
          { type: "text", text: `📅 上映 ${m.releaseDate}${m.country ? "・" + m.country : ""}${m.theaters ? "・" + m.theaters + " 院" : ""}`, size: "xs", color: "#888888", wrap: true },
          ...(m.rating ? [{ type: "text", text: `⭐ TMDB ${m.rating} / 10`, size: "sm", weight: "bold", color: "#F9A825" }] : []),
        ] },
      })),
    },
  };
}

// 品牌官方售票/場次頁（已核對官網）；無對應品牌用 OSM 標的官網，再無就給 Google 搜尋
const BRAND_SITES = [
  [/威秀|VIESHOW/i, "https://www.vscinemas.com.tw/"],
  [/秀泰|Showtime/i, "https://www.showtimes.com.tw/"],
  [/國賓|Ambassador/i, "https://booking.ambassador.com.tw/"],
  [/美麗華|Miramar/i, "https://www.miramarcinemas.tw/"],
];
export function officialUrl(name, tags) {
  for (const [re, url] of BRAND_SITES) if (re.test(name)) return { url, official: true };
  const site = String(tags.website || tags["contact:website"] || "").trim();
  if (/^https:\/\//i.test(site)) return { url: site, official: true };
  if (/^http:\/\//i.test(site)) return { url: site.replace(/^http:\/\//i, "https://"), official: true };
  return { url: "https://www.google.com/search?q=" + encodeURIComponent(name + " 場次 訂票"), official: false };
}

// 排除劇場/禮堂/會議廳等非商業影城（Nominatim cinema 會混入）
const CINEMA_BLOCK = /劇場|會議廳|禮堂|惠蓀堂|演藝廳|音樂廳|活動中心|大學|學院|學校/;
const CINEMA_KEEP = /影城|戲院|電影院|影院|電影館|cinema|theatre|theater/i;

export async function findCinemas(lat, lng) {
  return Promise.race([findCinemasFresh(lat, lng),
    new Promise((_, rej) => setTimeout(() => rej(new Error("cinema deadline exceeded")), 20000))]);
}
async function findCinemasFresh(lat, lng) {
  const viewbox = `${lng - 0.15},${lat + 0.11},${lng + 0.15},${lat - 0.11}`;
  const seen = new Map();
  for (const e of await nominatimSearch("cinema", viewbox, 50)) {
    const la = parseFloat(e.lat), lo = parseFloat(e.lon);
    let name = (e.name || String(e.display_name || "").split(",")[0]).trim();
    if (!name || !isFinite(la) || !isFinite(lo)) continue;
    if (e.class !== "amenity" || e.type !== "cinema") continue;
    const tags = e.extratags || {};
    const brand = tags["brand:zh"] || tags.brand || "";
    if (CINEMA_BLOCK.test(name) && !/影城|戲院/.test(name)) continue;
    if (!CINEMA_KEEP.test(name) && !brand) continue;
    // 分店名補齊：如「秀泰影城」+ branch「台中文心秀泰」
    const branch = String(tags.branch || "").trim();
    if (branch && !name.includes(branch)) name = branch.includes(name.replace(/影城$/, "")) ? branch : `${name}（${branch}）`;
    const key = `${name}@${la.toFixed(3)},${lo.toFixed(3)}`;
    if (seen.has(key)) continue;
    const address = String(e.display_name || "").split(",").slice(1)
      .map((s) => s.trim()).filter(Boolean).join("");
    seen.set(key, {
      name, lat: la, lng: lo, address,
      phone: tags.phone || tags["contact:phone"] || "",
      ...(() => { const o = officialUrl(name + " " + brand, tags); return { url: o.url, urlOfficial: o.official }; })(),
      d: dist(lat, lng, la, lo),
    });
  }
  const list = [...seen.values()].sort((a, b) => a.d - b.d).slice(0, 10);
  if (!list.length) throw new Error("Nominatim cinema no results");
  return list;
}

export function cinemaFlex(list, hot = []) {
  return {
    type: "flex",
    altText: "附近電影院",
    contents: {
      type: "carousel",
      contents: list.map((p) => ({
        type: "bubble", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
        body: { type: "box", layout: "vertical", spacing: "sm", contents: [
          { type: "text", text: `🎬 ${p.name}`, weight: "bold", size: "lg", wrap: true },
          { type: "text", text: `📍 ${p.d < 1000 ? Math.round(p.d) + "m" : (p.d / 1000).toFixed(1) + "km"}`, size: "xl", weight: "bold", color: "#E65100" },
          ...(p.address ? [{ type: "text", text: p.address, size: "xs", color: "#666666", wrap: true }] : []),
          ...(p.phone ? [{ type: "text", text: `📞 ${p.phone}`, size: "xs", color: "#888888" }] : []),
          ...(hot.length ? [
            { type: "separator", margin: "md" },
            { type: "text", text: "🔥 近期熱播（全國）", size: "sm", weight: "bold", color: "#B71C1C", margin: "md" },
            ...hot.map((m, i) => ({ type: "text", text: `${i + 1}. ${m.name}${m.releaseDate ? `（${m.releaseDate} 上映）` : ""}`, size: "sm", weight: "bold", wrap: true })),
            { type: "text", text: "全國熱播片單，非本影院場次", size: "xs", color: "#888888", wrap: true },
          ] : []),
          { type: "text", text: p.urlOfficial ? "🎟️ 場次/座位請點官方連結查看" : "🎟️ 無官方連結資料，下方為搜尋連結（非官方售票）", size: "xs", color: "#888888", wrap: true },
        ] },
        footer: { type: "box", layout: "vertical", spacing: "sm", contents: [
          { type: "button", style: "primary", color: "#E65100",
            action: { type: "uri", label: p.urlOfficial ? "🎟️ 官方場次/售票" : "🔎 搜尋場次（非官方）", uri: p.url } },
          { type: "button", style: "secondary",
            action: { type: "uri", label: "🧭 導航去", uri: `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}` } },
        ] },
      })),
    },
  };
}
