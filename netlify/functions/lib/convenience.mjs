// 阿布吉找便利商店（Phase1+2）：Overpass 優先（真半徑階梯 1→2→3km）+ Nominatim fallback
// 四大超商合併依直線距離最近10間；廁所/ATM 只在來源明確標示時顯示，不推測。
import { dist } from "./parking.mjs";
import { nominatimSearch } from "./food.mjs";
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
async function findViaOverpass(lat, lng) {
  for (const radius of [1000, 2000, 3000]) {
    const ql = `[out:json][timeout:10];(node["shop"="convenience"](around:${radius},${lat},${lng});way["shop"="convenience"](around:${radius},${lat},${lng}););out center tags;`;
    const key = `conv:${lat.toFixed(3)},${lng.toFixed(3)}:${radius}`;
    const elements = await overpassQuery(ql, key);
    const list = parseConvenienceElements(elements, lat, lng);
    if (list.length >= 10 || radius === 3000) {
      const shown = list.slice(0, 10);
      shown.meta = { source: "overpass", radiusUsed: radius };
      return shown;
    }
  }
  return [];
}
async function findViaNominatim(lat, lng) {
  const viewbox = `${lng - 0.04},${lat + 0.03},${lng + 0.04},${lat - 0.03}`;
  const data = await nominatimSearch("convenience store", viewbox, 50);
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
    const branch = (tags.branch || "").trim() || cleanBranch(e.name, brand);
    const address = String(e.display_name || "").split(",").slice(1).map(s => s.trim()).filter(Boolean).join("");
    list.push({ name: branch ? `${brand.label} ${branch}` : brand.label, branch, brand,
      lat: la, lng: lo, address, open: tags.opening_hours || "",
      toilets: tags.toilets || "", atm: tags.atm || "",
      osmKey: `${e.osm_type || ""}${e.osm_id || ""}`, d: dist(lat, lng, la, lo) });
  }
  const shown = dedupeStores(list).slice(0, 10);
  shown.meta = { source: "nominatim-fallback" };
  return shown;
}
export async function findConvenience(lat, lng) {
  try {
    return await findViaOverpass(lat, lng);
  } catch (e) {
    console.error("convenience overpass failed, fallback nominatim", e.message);
    return findViaNominatim(lat, lng);
  }
}
export function convenienceFlex(list) {
  return { type: "flex", altText: "附近便利商店", contents: { type: "carousel", contents: list.map(p => ({ type: "bubble", header: brandHeader(p.brand || BRANDS[0]), body: { type: "box", layout: "vertical", spacing: "sm", contents: [
    { type: "text", text: p.branch || "門市", weight: "bold", size: "lg", wrap: true },
    { type: "text", text: `📍 ${p.d < 1000 ? Math.round(p.d) + "m" : (p.d / 1000).toFixed(1) + "km"}`, size: "xl", weight: "bold", color: "#D84315" },
    { type: "text", text: "直線距離", size: "xs", color: "#999999" },
    ...(p.toilets === "yes" ? [{ type: "text", text: "🚻 有廁所", size: "lg", weight: "bold", color: "#1565C0" }] : p.toilets === "no" ? [{ type: "text", text: "無廁所（來源標示）", size: "xs", color: "#999999" }] : []),
    ...(p.atm === "yes" ? [{ type: "text", text: "🏧 有ATM", size: "lg", weight: "bold", color: "#6A1B9A" }] : p.atm === "no" ? [{ type: "text", text: "無ATM（來源標示）", size: "xs", color: "#999999" }] : []),
    ...(p.open ? [{ type: "text", text: `🕐 ${p.open === "24/7" ? "24 小時營業" : String(p.open).slice(0, 80)}`, size: "sm", color: "#2E7D32", weight: "bold", wrap: true }] : []),
    ...(p.address ? [{ type: "text", text: p.address, size: "xs", color: "#666666", wrap: true }] : []),
  ] },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "primary", color: "#06C755", action: { type: "uri", label: "🧭 導航去", uri: `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}` } }] } })) } };
}
