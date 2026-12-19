// 阿布吉找景點：OpenStreetMap Nominatim (免金鑰) + 使用者位置 -> 最近10個景點
import { dist } from "./parking.mjs";
import { heroImage, osmTileUrl } from "./food.mjs";
const QUERIES = ["park", "museum", "tourist attraction", "viewpoint", "temple"];
export async function findScenic(lat, lng) {
  const viewbox = `${lng - 0.05},${lat + 0.04},${lng + 0.05},${lat - 0.04}`;
  const seen = new Map();
  await Promise.all(QUERIES.map(async (q) => {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=20&extratags=1&viewbox=${viewbox}&bounded=1`;
    try {
      const r = await fetch(url, { headers: { "User-Agent": "abuji-line-bot" } });
      if (!r.ok) return;
      const data = await r.json();
      for (const e of Array.isArray(data) ? data : []) {
        const la = parseFloat(e.lat), lo = parseFloat(e.lon);
        const name = e.name || String(e.display_name || "").split(",")[0].trim();
        if (!name || name.length<2 || !isFinite(la) || !isFinite(lo)) continue;
        if (!["tourism","leisure","amenity","historic","natural"].includes(e.class)) continue;
        const key = `${e.osm_type || ""}${e.osm_id || name}`;
        if (seen.has(key)) continue;
        const address = String(e.display_name || "").split(",").slice(1).map(s => s.trim()).filter(Boolean).join("");
        seen.set(key, { name, lat: la, lng: lo, address, img: heroImage(e, la, lo),
          cls: e.type || "", d: dist(lat, lng, la, lo) });
      }
    } catch {}
  }));
  const list = [...seen.values()].sort((a, b) => a.d - b.d).slice(0, 10);
  if (!list.length) throw new Error("Nominatim scenic no results");
  return list;
}
export function scenicFlex(list) {
  return { type: "flex", altText: "附近景點推薦", contents: { type: "carousel", contents: list.map(p => ({
    type: "bubble",
    hero: { type: "image", url: p.img || osmTileUrl(p.lat, p.lng), size: "full", aspectRatio: "20:13", aspectMode: "cover" },
    body: { type: "box", layout: "vertical", spacing: "sm", contents: [
      { type: "text", text: `🏞️ ${p.name}`, weight: "bold", size: "lg", wrap: true },
      { type: "text", text: `📍 ${p.d < 1000 ? Math.round(p.d) + "m" : (p.d / 1000).toFixed(1) + "km"}${p.cls ? "・" + p.cls : ""}`, size: "sm", color: "#2E7D32", weight: "bold" },
      ...(p.address ? [{ type: "text", text: p.address, size: "xs", color: "#666666", wrap: true }] : []),
    ] },
    footer: { type: "box", layout: "vertical", contents: [
      { type: "button", style: "primary", color: "#2E7D32", action: { type: "uri", label: "🧭 導航去", uri: `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}` } },
    ] },
  })) } };
}
