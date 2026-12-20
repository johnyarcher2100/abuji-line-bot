// 阿布吉找便利商店：OpenStreetMap Nominatim (免金鑰) -> 最近10間四大超商
// Nominatim 公開服務上限每秒1次：共用序列化佇列，查詢間隔至少1.1秒
import { dist } from "./parking.mjs";
let queue = Promise.resolve();
let lastAt = 0;
function nominatim(url) {
  const run = async () => {
    const wait = Math.max(0, lastAt + 1100 - Date.now());
    if (wait) await new Promise(r => setTimeout(r, wait));
    lastAt = Date.now();
    const r = await fetch(url, { headers: { "User-Agent": "abuji-line-bot" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error("Nominatim convenience " + r.status);
    return r.json();
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}
// 只留四大超商，排除蝦皮店到店等非超商
// 各品牌對應色帶標示（Flex box 背景色，不用 logo 圖檔、不用共通符號）
const BRANDS = [
  { re: /7-?eleven|統一超商/i, label: "7-Eleven", banner: "7-ELEVEN", bg: "#EE7624", color: "#FFFFFF", stripes: ["#EE7624", "#E31837", "#008163"] },
  { re: /全家|familymart/i, label: "全家", banner: "全家 FamilyMart", bg: "#009A44", color: "#FFFFFF", stripes: ["#009A44", "#005BAC"] },
  { re: /萊爾富|hi-?life/i, label: "萊爾富", banner: "萊爾富 Hi-Life", bg: "#005BAC", color: "#FFFFFF", stripes: ["#005BAC", "#E31837"] },
  { re: /OK超商|OK便利|OK mart/i, label: "OK超商", banner: "OK mart", bg: "#E31837", color: "#FFFFFF", stripes: ["#E31837"] },
];
function brandHeader(brand) {
  return { type: "box", layout: "vertical", paddingAll: "0px", contents: [
    { type: "box", layout: "horizontal", spacing: "none", contents: brand.stripes.map(c => ({ type: "box", layout: "vertical", flex: 1, height: "8px", backgroundColor: c, contents: [{ type: "filler" }] })) },
    { type: "box", layout: "vertical", paddingAll: "md", backgroundColor: brand.bg, contents: [{ type: "text", text: brand.banner, weight: "bold", size: "xl", color: brand.color, align: "center" }] },
  ] };
}
const convCache = new Map(); // 原始結果快取10分鐘（距離仍以實際位置重算）
export async function findConvenience(lat, lng) {
  const viewbox = `${lng - 0.04},${lat + 0.03},${lng + 0.04},${lat - 0.03}`;
  const cacheKey = viewbox.split(",").map(v => Number(v).toFixed(3)).join(",");
  const hit = convCache.get(cacheKey);
  let data;
  if (hit && Date.now() - hit.at < 600000) data = hit.data;
  else {
    const url = `https://nominatim.openstreetmap.org/search?q=convenience%20store&format=json&limit=50&extratags=1&viewbox=${viewbox}&bounded=1`;
    data = await nominatim(url);
    if (data?.length) { convCache.set(cacheKey, { at: Date.now(), data }); if (convCache.size > 100) convCache.delete(convCache.keys().next().value); }
  }
  const seen = new Set();
  const list = [];
  for (const e of data || []) {
    const la = parseFloat(e.lat), lo = parseFloat(e.lon);
    if (!isFinite(la) || !isFinite(lo)) continue;
    if (e.class !== "shop" || e.type !== "convenience") continue;
    const tags = e.extratags || {};
    const hay = [e.name, tags["brand:en"], tags.brand, tags.operator].filter(Boolean).join(" ");
    if (/蝦皮|shopee/i.test(hay)) continue;
    const brand = BRANDS.find(b => b.re.test(hay));
    if (!brand) continue;
    const key = `${e.osm_type || ""}${e.osm_id || la + "," + lo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const branch = (tags.branch || "").trim();
    const address = String(e.display_name || "").split(",").slice(1).map(s => s.trim()).filter(Boolean).join("");
    list.push({
      name: branch ? `${brand.label} ${branch}` : brand.label,
      branch, brand,
      lat: la, lng: lo, address,
      open: tags.opening_hours || "",
      toilets: tags.toilets || "",
      atm: tags.atm || "",
      d: dist(lat, lng, la, lo),
    });
  }
  // 優選前2：有ATM+廁所優先（其次有一項），同級依距離；其餘依距離
  const rank = p => (p.toilets === "yes" && p.atm === "yes" ? 0 : (p.toilets === "yes" || p.atm === "yes") ? 1 : 2);
  const featured = [...list].sort((a, b) => rank(a) - rank(b) || a.d - b.d).slice(0, 2);
  featured.forEach(p => p.featured = true);
  const rest = list.filter(p => !featured.includes(p)).sort((a, b) => a.d - b.d);
  return [...featured, ...rest].slice(0, 10);
}
export function convenienceFlex(list) {
  return { type: "flex", altText: "附近便利商店", contents: { type: "carousel", contents: list.map(p => ({ type: "bubble", header: brandHeader(p.brand || BRANDS[0]), body: { type: "box", layout: "vertical", spacing: "sm", ...(p.featured ? { backgroundColor: "#FFF8E1" } : {}), contents: [
    ...(p.featured ? [{ type: "text", text: p.toilets === "yes" && p.atm === "yes" ? "⭐ 優選有ATM+廁所" : "⭐ 優選推薦", weight: "bold", size: "lg", color: "#F9A825" }] : []),
    { type: "text", text: p.branch || "門市", weight: "bold", size: "lg", wrap: true },
    { type: "text", text: `📍 ${p.d < 1000 ? Math.round(p.d) + "m" : (p.d / 1000).toFixed(1) + "km"}`, size: "xl", weight: "bold", color: "#D84315" },
    ...(p.toilets === "yes" ? [{ type: "text", text: "🚻 有廁所", size: "lg", weight: "bold", color: "#1565C0" }] : p.toilets === "no" ? [{ type: "text", text: "無廁所", size: "xs", color: "#999999" }] : []),
    ...(p.atm === "yes" ? [{ type: "text", text: "🏧 有ATM", size: "lg", weight: "bold", color: "#6A1B9A" }] : p.atm === "no" ? [{ type: "text", text: "無ATM", size: "xs", color: "#999999" }] : []),
    ...(p.open ? [{ type: "text", text: `🕐 ${p.open === "24/7" ? "24 小時營業" : String(p.open).slice(0, 80)}`, size: "sm", color: "#2E7D32", weight: "bold", wrap: true }] : []),
    ...(p.address ? [{ type: "text", text: p.address, size: "xs", color: "#666666", wrap: true }] : []),
  ] },
    footer: { type: "box", layout: "vertical", ...(p.featured ? { backgroundColor: "#FFF3C4" } : {}), contents: [{ type: "button", style: "primary", color: p.featured ? "#F9A825" : "#06C755", action: { type: "uri", label: "🧭 導航去", uri: `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}` } }] } })) } };
}
