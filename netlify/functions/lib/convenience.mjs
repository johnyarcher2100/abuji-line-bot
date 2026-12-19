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
const BRANDS = [
  { re: /7-?eleven|統一超商/i, label: "7-Eleven" },
  { re: /全家|familymart/i, label: "全家" },
  { re: /萊爾富|hi-?life/i, label: "萊爾富" },
  { re: /OK超商|OK便利|OK mart/i, label: "OK超商" },
];
export async function findConvenience(lat, lng) {
  const viewbox = `${lng - 0.04},${lat + 0.03},${lng + 0.04},${lat - 0.03}`;
  const url = `https://nominatim.openstreetmap.org/search?q=convenience%20store&format=json&limit=50&extratags=1&viewbox=${viewbox}&bounded=1`;
  const data = await nominatim(url);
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
      lat: la, lng: lo, address,
      open: tags.opening_hours || "",
      d: dist(lat, lng, la, lo),
    });
  }
  list.sort((a, b) => a.d - b.d);
  return list.slice(0, 10);
}
export function convenienceFlex(list) {
  return { type: "flex", altText: "附近便利商店", contents: { type: "carousel", contents: list.map(p => ({ type: "bubble", body: { type: "box", layout: "vertical", spacing: "sm", contents: [
    { type: "text", text: `🏪 ${p.name}`, weight: "bold", size: "lg", wrap: true },
    { type: "text", text: `📍 ${p.d < 1000 ? Math.round(p.d) + "m" : (p.d / 1000).toFixed(1) + "km"}`, size: "xl", weight: "bold", color: "#D84315" },
    ...(p.open ? [{ type: "text", text: `🕐 ${p.open === "24/7" ? "24 小時營業" : String(p.open).slice(0, 80)}`, size: "sm", color: "#2E7D32", weight: "bold", wrap: true }] : []),
    ...(p.address ? [{ type: "text", text: p.address, size: "xs", color: "#666666", wrap: true }] : []),
  ] },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "primary", color: "#06C755", action: { type: "uri", label: "🧭 導航去", uri: `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}` } }] } })) } };
}
