// 阿布吉找便利商店（Phase1+2）：Overpass 優先（真半徑階梯 1→2→3km）+ Nominatim fallback
// 四大超商合併依直線距離最近10間；廁所/ATM 只在來源明確標示時顯示，不推測。
// OSM 缺 branch/addr 很常見（2026-12-23 全台實查：四大共 11809 間，43.7% 無分店名、
// 36.1% 分店名與地址皆無；OK 58.9%／全家 47.3%／7-Eleven 45.3%／萊爾富 25.9% 無分店名），
// 卡片只剩「門市」認不出來（如北屯四平路35之6全家）。補法：一次 Overpass 查缺標門市
// 周邊具名道路、本地算最近路名顯示「門市（四平路）」；仍無再 Nominatim 反查（共用
// 序列化佇列、最多 3 間，避免逐間反查拖慢回覆）。路名是位置描述，不假裝分店名/門牌。
import { dist } from "./parking.mjs";
import { nominatimSearch, nominatimReverse } from "./food.mjs";
import { overpassQuery, elementLatLng } from "./overpass.mjs";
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
function cleanBranch(name, brand) {
  let s = String(name || "").trim();
  s = s.replace(/7-?eleven|統一超商|全家便利商店|全家|familymart|萊爾富|hi-?life|OK超商|OK便利商店|OK mart/gi, "").trim();
  s = s.replace(/^(門市|店)\s*/, "").trim();
  return s;
}
export function parseConvenienceElements(elements, lat, lng) {
  const list = [];
  for (const e of elements || []) {
    const tags = e.tags || {};
    if (tags.shop !== "convenience") continue;
    const hay = [tags.name, tags["brand:en"], tags.brand, tags.operator].filter(Boolean).join(" ");
    if (/蝦皮|shopee/i.test(hay)) continue;
    const brand = BRANDS.find(b => b.re.test(hay));
    if (!brand) continue;
    const ll = elementLatLng(e);
    if (!ll) continue;
    const branch = (tags.branch || "").trim() || cleanBranch(tags.name, brand);
    const address = tags["addr:full"] || [tags["addr:city"], tags["addr:district"], tags["addr:street"], tags["addr:housenumber"]].filter(Boolean).join("") || "";
    list.push({
      name: branch ? `${brand.label} ${branch}` : brand.label,
      branch, brand, lat: ll[0], lng: ll[1], address,
      open: tags.opening_hours || "", toilets: tags.toilets || "", atm: tags.atm || "",
      osmKey: `${e.type || ""}${e.id || ""}`,
      d: dist(lat, lng, ll[0], ll[1]),
    });
  }
  return dedupeStores(list);
}
export function dedupeStores(list) {
  const out = [];
  for (const p of [...list].sort((a, b) => a.d - b.d)) {
    // node+way 雙建：同品牌座標 30m 內視為同一門市
    if (out.some(q => q.brand.label === p.brand.label && dist(p.lat, p.lng, q.lat, q.lng) < 30)) continue;
    if (p.osmKey && out.some(q => q.osmKey === p.osmKey)) continue;
    out.push(p);
  }
  return out;
}
// ---- 缺 branch/addr 時補路名（讓用戶認得出是哪間）----
function segmentDistM(lat, lng, a, b) {
  const kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540;
  const ax = (a.lon - lng) * kx, ay = (a.lat - lat) * ky;
  const bx = (b.lon - lng) * kx, by = (b.lat - lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const t = (dx || dy) ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
// 從道路 elements 挑離門市最近的具名道路：service/path 等不算門牌路，
// 巷/弄加小罰分，讓距離相近時優先顯示主路名（如四平路勝四平路37巷）。
export function nearestRoadName(store, roadElements) {
  let best = null;
  for (const e of roadElements || []) {
    const name = (e.tags?.name || "").trim();
    const hw = e.tags?.highway || "";
    if (!name || !Array.isArray(e.geometry) || e.geometry.length < 2) continue;
    if (/^(service|path|footway|cycleway|steps|track|construction|proposed)$/.test(hw)) continue;
    let d = Infinity;
    for (let i = 0; i < e.geometry.length - 1; i++) d = Math.min(d, segmentDistM(store.lat, store.lng, e.geometry[i], e.geometry[i + 1]));
    const score = d + (/[巷弄]$/.test(name) ? 8 : 0);
    if (d <= 60 && (!best || score < best.score)) best = { name, d, score };
  }
  return best ? best.name : "";
}
export function roadFromAddress(address) {
  const m = String(address || "").match(/([^市縣區鄉鎮村里\s,，]+?(?:大道|路|街)(?:[一二三四五六七八九十]+段)?(?:\d+巷)?)/);
  return m ? m[1] : "";
}
export async function enrichMissingRoads(list) {
  const missing = (list || []).filter(p => !p.branch || !p.address);
  if (!missing.length) return list;
  // 地址已有路名就先擷取當標題（Nominatim fallback 常見），不花 API
  for (const p of missing) if (!p.road && p.address) p.road = roadFromAddress(p.address);
  const needRoad = missing.filter(p => !p.road);
  if (!needRoad.length) return list;
  try {
    const ql = `[out:json][timeout:10];(${needRoad.map(p => `way["highway"]["name"](around:80,${p.lat},${p.lng});`).join("")});out geom tags;`;
    const key = "conv-road:" + needRoad.map(p => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join(";");
    const elements = await overpassQuery(ql, key);
    for (const p of needRoad) p.road = nearestRoadName(p, elements);
  } catch (e) {
    console.error("convenience road enrich failed", e.message);
  }
  // Overpass 查不到路名（或剛熔斷）才逐間 Nominatim 反查，最多 3 間：
  // 共用佇列每秒 1 次，補滿 10 間會拖慢回覆；反查同時拿到行政區，地址更完整。
  let reverseBudget = 3;
  for (const p of needRoad) {
    if (p.road || reverseBudget <= 0) continue;
    reverseBudget--;
    const rev = await nominatimReverse(p.lat, p.lng);
    if (rev?.road && !/步道|自行車/.test(rev.road)) {
      p.road = rev.road;
      if (!p.address) p.reverseAddress = [rev.city, rev.district, rev.road].filter(Boolean).join("") + "（地圖未標門牌）"; // 反查門牌不可靠，不拼地址
    }
  }
  return list;
}
async function findViaOverpass(lat, lng) {
  for (const radius of [1000, 2000, 3000]) {
    const ql = `[out:json][timeout:10];(node["shop"="convenience"](around:${radius},${lat},${lng});way["shop"="convenience"](around:${radius},${lat},${lng}););out center tags;`;
    const key = `conv:${lat.toFixed(3)},${lng.toFixed(3)}:${radius}`;
    const elements = await overpassQuery(ql, key);
    const list = parseConvenienceElements(elements, lat, lng);
    if (list.length >= 10 || radius === 3000) {
      if (!list.length) { const e = new Error("Overpass convenience no results"); e.code = "not_found"; throw e; }
      const shown = list.slice(0, 10);
      shown.meta = { source: "overpass", radiusUsed: radius,
        radiusNote: radius > 1000 ? `已擴大搜尋範圍至 ${radius / 1000} 公里` : "搜尋範圍 1 公里" };
      return enrichMissingRoads(shown);
    }
  }
  return [];
}
async function findViaNominatim(lat, lng) {
  // Nominatim search 依重要性排序、limit 50 截斷：viewbox 太大時最近門市反而進不了
  // 清單（實測四平店座標 span 0.04 最近回 949m、四平店不在內；span 0.01 正常）。
  // 小範圍先查、不足 10 間再擴大，郊區才需要走到大 viewbox。
  const list = [];
  for (const span of [0.01, 0.02, 0.04]) {
    const viewbox = `${lng - span},${lat + span * 0.75},${lng + span},${lat - span * 0.75}`;
    const data = await nominatimSearch("convenience store", viewbox, 50);
    // 擴大範圍時保留先前結果合併去重，不整批丟掉重來
    for (const e of data || []) {
    const la = parseFloat(e.lat), lo = parseFloat(e.lon);
    if (!isFinite(la) || !isFinite(lo)) continue;
    if (e.class !== "shop" || e.type !== "convenience") continue;
    const tags = e.extratags || {};
    const hay = [e.name, tags["brand:en"], tags.brand, tags.operator].filter(Boolean).join(" ");
    if (/蝦皮|shopee/i.test(hay)) continue;
    const brand = BRANDS.find(b => b.re.test(hay));
    if (!brand) continue;
    const branch = (tags.branch || "").trim() || cleanBranch(e.name, brand);
    const address = String(e.display_name || "").split(",").slice(1).map(s => s.trim()).filter(Boolean).join("");
    list.push({ name: branch ? `${brand.label} ${branch}` : brand.label, branch, brand,
      lat: la, lng: lo, address, open: tags.opening_hours || "",
      toilets: tags.toilets || "", atm: tags.atm || "",
      osmKey: `${e.osm_type || ""}${e.osm_id || ""}`, d: dist(lat, lng, la, lo) });
    }
    if (dedupeStores(list).length >= 10) break;
  }
  const shown = dedupeStores(list).slice(0, 10);
  shown.meta = { source: "nominatim-fallback", radiusNote: "地圖搜尋（備援來源）" };
  return enrichMissingRoads(shown);
}
export async function findConvenience(lat, lng) {
  const deadline = Date.now() + 22000;
  let overpassList = null;
  try {
    overpassList = await findViaOverpass(lat, lng);
    if (overpassList.length >= 10 || Date.now() > deadline - 4000) return overpassList;
    try { // 太少就備援補齊，失敗保留先前結果
      const extra = await findViaNominatim(lat, lng);
      const merged = dedupeStores([...overpassList, ...extra]).slice(0, 10);
      merged.meta = { source: "overpass+nominatim", radiusUsed: overpassList.meta?.radiusUsed, supplemented: true };
      return enrichMissingRoads(merged);
    } catch { return overpassList; }
  } catch (e) {
    console.error("convenience overpass failed, fallback nominatim", e.message);
    const list = await findViaNominatim(lat, lng);
    if (!list.length) { const err = new Error("convenience no results"); err.code = "not_found"; throw err; }
    return list;
  }
}
export function convenienceFlex(list) {
  return { type: "flex", altText: "附近便利商店", contents: { type: "carousel", contents: list.map(p => ({ type: "bubble", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } }, header: brandHeader(p.brand || BRANDS[0]), body: { type: "box", layout: "vertical", spacing: "sm", contents: [
    { type: "text", text: p.branch || (p.road ? `門市（${p.road}）` : "門市（地圖未標分店名）"), weight: "bold", size: "lg", wrap: true },
    { type: "text", text: `📍 ${p.d < 1000 ? Math.round(p.d) + "m" : (p.d / 1000).toFixed(1) + "km"}`, size: "xl", weight: "bold", color: "#D84315" },
    { type: "text", text: "直線距離", size: "xs", color: "#999999" },
    ...(p.toilets === "yes" ? [{ type: "text", text: "🚻 有廁所", size: "lg", weight: "bold", color: "#1565C0" }] : p.toilets === "no" ? [{ type: "text", text: "無廁所（來源標示）", size: "xs", color: "#999999" }] : []),
    ...(p.atm === "yes" ? [{ type: "text", text: "🏧 有ATM", size: "lg", weight: "bold", color: "#6A1B9A" }] : p.atm === "no" ? [{ type: "text", text: "無ATM（來源標示）", size: "xs", color: "#999999" }] : []),
    ...(p.open ? [{ type: "text", text: `🕐 ${p.open === "24/7" ? "24 小時營業" : String(p.open).slice(0, 80)}`, size: "sm", color: "#2E7D32", weight: "bold", wrap: true }] : []),
    { type: "text", text: p.address || p.reverseAddress || (p.road ? `${p.road}（地圖未標門牌）` : "地圖未標地址"), size: "xs", color: "#666666", wrap: true },
  ] },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "primary", color: "#06C755", action: { type: "uri", label: "🧭 導航去", uri: `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}` } }] } })) } };
}
