// 阿布吉找景點：Overpass 優先（半徑階梯 2.5→5→10km）+ Nominatim 補夜市/老街/商圈地標本體；
// Overpass 失敗/逾時整邊 fallback Nominatim 舊路徑。
// 前 2 名金色優選只從 2.5km 內挑（地標本體權重最高），不足就少給、不硬湊；其餘依距離。
import { dist } from "./parking.mjs";
import { overpassQuery, elementLatLng } from "./overpass.mjs";
import {
  heroImageInfo, osmTileUrl, nominatimSearch, scenicCategoryZh,
  placeBadgeRow, GOLD_THEME, selectPlaces, dedupeByName,
} from "./food.mjs";

const ALLOW = new Set(["museum", "attraction", "viewpoint", "zoo", "aquarium", "theme_park",
  "castle", "fort", "monument", "memorial", "ruins", "archaeological_site", "heritage",
  "gallery", "marketplace", "commercial", "retail", "nature_reserve", "pedestrian", "arts_centre"]);
// 無觀光價值直接排除：小公園/里民中心/辦公室/教會/籌備處/人工濕地復育區等
const BLOCK = /^[A-Z]\d[:：]|里民|活動中心|社區中心|鄰里公園|兒童公園|小公園|籃球場|停車場|公車站|派出所|消防|辦公室|籌備處|工作站|加壓站|變電|人工濕地|復育區|永續利用區|生態演替區|觀察區|教會|禮拜堂|學校|國小|國中|高中|大學(?!.*博物)|之墓|墓園|紀念碑$|測量|三角點/;
const LANDMARK = /(夜市|商圈|老街|市集|保護區|濕地|風景區|國家公園)/;

function normalizeScenic({ name, la, lo, tags, type, address, importance }, lat, lng) {
  const d = dist(lat, lng, la, lo);
  const landmark = LANDMARK.test(name);
  const plainMarket = /市場$/.test(name) && !landmark;
  let quality = 0;
  if (tags.wikidata || tags.wikipedia) quality += 3;
  if (tags.image || tags.wikimedia_commons) quality += 2;
  if (tags.website || tags["contact:website"]) quality += 1;
  if (tags.opening_hours) quality += 1;
  if (["museum", "zoo", "aquarium", "theme_park", "attraction"].includes(type)) quality += 2;
  if (landmark) quality += 3;
  if (plainMarket) quality -= 1;
  const { img, real } = heroImageInfo(tags, la, lo);
  return {
    name, lat: la, lng: lo, address: address || tags["addr:full"] || "",
    img, imgReal: real, clsZh: scenicCategoryZh(name, type), type, d, quality,
    importance: importance || 0, landmark, plainMarket,
    featuredOk: !plainMarket, // 一般傳統市場不當優選（夜市/商圈才算地標）
    score: d - quality * 400 - Math.min(importance || 0, 0.1) * 5000 - (landmark ? 2500 : 0) + (plainMarket ? 1800 : 0),
    hasWeb: !!(tags.website || tags["contact:website"]),
    hasWiki: !!(tags.wikidata || tags.wikipedia),
  };
}
// 優選評分：地標本體（身邊夜市/老街/商圈）權重最高，距離懲罰強，
// 200m 的淡水老街廣場要贏過 1.7km 外的博物館
const scenicFeaturedScore = (p) =>
  (p.landmark ? 38 : 0) + p.quality * 6 + Math.min(p.importance, 0.1) * 100 - p.d / 35;
function scenicReason(p) {
  const bits = [];
  if (p.landmark) bits.push(`${p.clsZh}地標本體`);
  if (p.d <= 500) bits.push("就在身邊");
  else if (p.d <= 1000) bits.push("步行可達");
  if (!p.landmark && p.clsZh) bits.push(p.clsZh);
  if (p.hasWiki) bits.push("有維基資料");
  else if (p.hasWeb) bits.push("有官方網站");
  if (!bits.length) bits.push("附近景點");
  return bits.slice(0, 3).join("・");
}
const SCENIC_OPTS = { featuredMax: 2500, initialRadius: 2500, featuredScore: scenicFeaturedScore, reasonOf: scenicReason, featuredMinQuality: 3 };

// Overpass 景點品質門檻：attraction/viewpoint 雜訊多（平台/賞蝶區/小雕像），
// 要有名氣訊號或明確景點名稱才入列；博物館/動物園等地標類型直接入列
function scenicUsable(name, type, tags) {
  if (BLOCK.test(name)) return false;
  if (LANDMARK.test(name)) return true;
  if (["museum", "zoo", "aquarium", "theme_park", "gallery", "arts_centre",
       "castle", "fort", "ruins", "archaeological_site", "heritage"].includes(type)) return true;
  if (type === "marketplace") return /夜市|商圈|市集|市場$/.test(name);
  if (type === "nature_reserve") return /(保護區|濕地|國家公園|風景區)/.test(name);
  if (type === "memorial" || type === "monument") return /(園區|紀念館|博物館|陵|祠)/.test(name);
  // attraction / viewpoint
  const signals = [tags.wikidata || tags.wikipedia, tags.website || tags["contact:website"],
    tags.image || tags.wikimedia_commons, tags.opening_hours].filter(Boolean).length;
  return signals >= 1 || /(園區|文化園|紀念館|博物館|展示館|寺|廟|宮|塔|燈塔|砲台|炮台|古蹟|遺址|公園|廣場|步道|瀑布|溫泉|海水浴場|漁港|碼頭|車站|老屋|故居|書院|城門|橋)/.test(name);
}

async function scenicOverpassRadius(lat, lng, radius) {
  const ql = `[out:json][timeout:8];(` +
    `nwr["tourism"~"^(museum|attraction|viewpoint|zoo|aquarium|theme_park|gallery|arts_centre)$"]["name"](around:${radius},${lat},${lng});` +
    `nwr["historic"~"^(castle|fort|ruins|archaeological_site|heritage|monument|memorial)$"]["name"](around:${radius},${lat},${lng});` +
    `nwr["amenity"="marketplace"]["name"](around:${radius},${lat},${lng});` +
    `nwr["leisure"="nature_reserve"]["name"](around:${radius},${lat},${lng});` +
    `);out center tags 300;`;
  const els = await overpassQuery(ql, `scenic|${radius}|${lat.toFixed(3)},${lng.toFixed(3)}`);
  return els.flatMap((e) => {
    const tags = e.tags || {};
    const name = String(tags.name || "").trim();
    const pos = elementLatLng(e);
    const type = tags.tourism || tags.historic || tags.amenity || tags.leisure || "";
    if (!pos || name.length < 3 || !scenicUsable(name, type, tags)) return [];
    return [normalizeScenic({ name, la: pos[0], lo: pos[1], tags, type }, lat, lng)];
  }).filter((p) => p.d <= radius + 50);
}

// Nominatim 地標補位：夜市/老街/商圈本體常是 highway/landuse 面，Overpass 抓不到
async function scenicLandmarks(lat, lng) {
  const viewbox = `${lng - 0.02},${lat + 0.015},${lng + 0.02},${lat - 0.015}`;
  const out = [];
  for (const q of ["夜市", "商圈", "老街"]) {
    try {
      for (const e of await nominatimSearch(q, viewbox, 30)) {
        const la = parseFloat(e.lat), lo = parseFloat(e.lon);
        const name = (e.name || String(e.display_name || "").split(",")[0]).trim();
        if (!name || name.length < 3 || BLOCK.test(name) || !isFinite(la) || !isFinite(lo)) continue;
        if (!/(夜市|老街|商圈)/.test(name)) continue; // 只補地標本體，不撈店家
        if (/(路|街|道|巷|弄|段)$/.test(name) && !/老街$/.test(name)) continue;
        if (e.type === "retail" && !/(夜市|商圈|老街)$/.test(name)) continue;
        if (e.type === "pedestrian" && !/(夜市|商圈|老街)廣場?$/.test(name)) continue;
        if (!ALLOW.has(e.type) && e.class !== "historic" && e.class !== "landuse" && e.class !== "highway") continue;
        const address = String(e.display_name || "").split(",").slice(1).map((s) => s.trim()).filter(Boolean).join("");
        out.push(normalizeScenic({
          name, la, lo, tags: e.extratags || {}, type: e.type || "attraction",
          address, importance: Number(e.importance) || 0,
        }, lat, lng));
      }
    } catch {}
  }
  return out.filter((p) => p.d <= 10000);
}

async function findScenicOverpass(lat, lng) {
  // 地標補位與 Overpass 階梯平行跑（Nominatim 有自己的序列化佇列）
  const landmarksP = scenicLandmarks(lat, lng);
  let pool = [], radiusUsed = 2500;
  for (const radius of [2500, 5000, 10000]) {
    radiusUsed = radius;
    pool = await scenicOverpassRadius(lat, lng, radius); // 失敗 throw -> 整邊 fallback
    const merged = dedupeByName([...pool, ...(await landmarksP)]);
    if (merged.length >= 10) { pool = merged; break; }
    pool = merged;
  }
  if (!pool.length) { const e = new Error("Overpass scenic no results"); e.code = "not_found"; throw e; }
  return selectPlaces(pool, { ...SCENIC_OPTS, radiusUsed, source: "overpass" });
}

// Nominatim fallback（舊路徑＋Phase1 修正：優選不硬湊、半徑上限 10km、排除清單補強）
async function findScenicNominatim(lat, lng) {
  const seen = new Map();
  let radiusUsed = 2500;
  for (const scale of [1, 1.4, 2]) {
    radiusUsed = scale === 1 ? 2500 : scale === 1.4 ? 5000 : 10000;
    for (const [q, qs] of (scale === 1
      ? [["夜市", 0.25], ["商圈", 0.25], ["老街", 0.25], ["nature_reserve", 0.4], ["marketplace", 0.4], ["museum", 1], ["attraction", 1]]
      : [["museum", scale], ["attraction", scale]])) {
      const viewbox = `${lng - 0.08 * qs},${lat + 0.06 * qs},${lng + 0.08 * qs},${lat - 0.06 * qs}`;
      try {
        for (const e of await nominatimSearch(q, viewbox, 30)) {
          const la = parseFloat(e.lat), lo = parseFloat(e.lon);
          const name = (e.name || String(e.display_name || "").split(",")[0]).trim();
          if (!name || name.length < 3 || BLOCK.test(name) || !isFinite(la) || !isFinite(lo)) continue;
          if (/(路|街|道|巷|弄|段)$/.test(name) && !["attraction", "marketplace", "commercial", "retail", "pedestrian"].includes(e.type)) continue;
          if (e.type === "commercial" && !/商圈/.test(name)) continue;
          if (e.type === "retail" && !/(夜市|商圈|老街)$/.test(name)) continue;
          if (e.type === "pedestrian" && !/(夜市|商圈|老街)廣場?$/.test(name)) continue;
          if (e.type === "nature_reserve" && !/(保護區|濕地|國家公園|風景區)/.test(name)) continue;
          if (/街$/.test(name) && !/(夜市|商圈|老街|市場)/.test(name)) continue;
          if (!ALLOW.has(e.type) && e.class !== "historic") continue;
          const key = `${e.osm_type || ""}${e.osm_id || name}`;
          if (seen.has(key)) continue;
          const tags = e.extratags || {};
          const signals = [tags.wikidata || tags.wikipedia, tags.website || tags["contact:website"], tags.image || tags.wikimedia_commons, tags.opening_hours, tags.phone || tags["contact:phone"], tags.facebook || tags["contact:facebook"]].filter(Boolean).length;
          const landmark = LANDMARK.test(name);
          const plainMarket = /市場$/.test(name) && !landmark;
          const d0 = dist(lat, lng, la, lo);
          if (d0 > 10000) continue;
          if (signals < 2 && (Number(e.importance) || 0) < 0.05 && !landmark && !(e.type === "attraction" && signals >= 1) && !(plainMarket && d0 < 3500)) continue;
          const address = String(e.display_name || "").split(",").slice(1).map((s) => s.trim()).filter(Boolean).join("");
          const p = normalizeScenic({
            name, la, lo, tags, type: e.type || "", address,
            importance: Number(e.importance) || 0,
          }, lat, lng);
          if (p.quality >= 2) seen.set(key, p);
        }
      } catch {}
    }
    if (dedupeByName([...seen.values()]).length >= 10) break;
  }
  const all = dedupeByName([...seen.values()]);
  if (!all.length) { const e = new Error("Nominatim scenic no results"); e.code = "not_found"; throw e; }
  return selectPlaces(all, { ...SCENIC_OPTS, radiusUsed, source: "nominatim-fallback" });
}

export async function findScenic(lat, lng) {
  const deadline = Date.now() + 22000;
  let overpassList = null;
  try {
    overpassList = await findScenicOverpass(lat, lng);
    if (overpassList.length >= 10 || Date.now() > deadline - 4000) return overpassList;
    try { // 太少就 Nominatim 補齊，失敗保留先前結果
      const extra = await findScenicNominatim(lat, lng);
      const merged = dedupeByName([...overpassList, ...extra]);
      const out = selectPlaces(merged, { ...SCENIC_OPTS, radiusUsed: Math.max(overpassList.meta?.radiusUsed || 2500, extra.meta?.radiusUsed || 2500), source: "overpass+nominatim" });
      out.meta.supplemented = true;
      return out;
    } catch { return overpassList; }
  } catch (e) {
    console.error("scenic overpass failed, fallback nominatim:", e.message);
    return findScenicNominatim(lat, lng);
  }
}

export function scenicFlex(list) {
  const theme = { bg: "#E8F5E9", border: "#A5D6A7", label: "#2E7D32", value: "#1B5E20" };
  return {
    type: "flex", altText: "附近景點推薦（優選優先、其餘依距離）",
    contents: {
      type: "carousel", contents: list.map((p) => ({
        type: "bubble",
        ...(p.featured ? { styles: { body: { backgroundColor: "#FFF8E1" }, footer: { backgroundColor: "#FFF3C4" } } } : { styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } } }),
        hero: { type: "image", url: p.img || osmTileUrl(p.lat, p.lng), size: "full", aspectRatio: "20:13", aspectMode: "cover" },
        body: {
          type: "box", layout: "vertical", spacing: "sm", contents: [
            ...(p.featured ? [{ type: "text", text: `⭐ 優選推薦・${p.reason || "附近景點"}`, weight: "bold", size: "sm", color: "#F57F17", wrap: true }] : []),
            { type: "text", text: `🏞️ ${p.name}`, weight: "bold", size: "lg", wrap: true },
            placeBadgeRow(p, p.featured ? GOLD_THEME : theme),
            ...(p.address ? [{ type: "text", text: p.address, size: "xs", color: "#666666", wrap: true }] : []),
            { type: "text", text: p.imgReal ? "📷 實景照片（OSM/Wikimedia）" : "🗺️ 地圖位置圖（非實景照片）", size: "xxs", color: "#AAAAAA" },
          ],
        },
        footer: {
          type: "box", layout: "vertical", contents: [
            { type: "button", style: "primary", color: p.featured ? "#F9A825" : "#2E7D32", action: { type: "uri", label: "🧭 導航去", uri: `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}` } },
          ],
        },
      })),
    },
  };
}
