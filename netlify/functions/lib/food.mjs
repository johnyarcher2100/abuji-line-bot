// 阿布吉找美食：Overpass 優先（半徑階梯 1.5→3→5km）+ Nominatim fallback。
// 前 2 名金色優選只從 2km 內挑，不足 2 個就少給、不硬湊遠距離；
// 其餘依距離排序。距離一律標「直線距離」，類別一律中文。
import { dist } from "./parking.mjs";
import { overpassQuery, elementLatLng } from "./overpass.mjs";

export function osmTileUrl(lat, lng) {
  const z = 16, n = 2 ** z, latRad = lat * Math.PI / 180;
  const x = Math.floor((lng + 180) / 360 * n);
  const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
  return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
}
export function validRealImageUrl(u) {
  try {
    const url = new URL(String(u || ""));
    if (url.protocol !== "https:") return false;
    if (!/(^|\.)wikimedia\.org$|(^|\.)wikipedia\.org$/.test(url.hostname)) return false;
    return /\.(jpe?g|png|webp)$/i.test(url.pathname) || url.pathname.includes("Special:FilePath");
  } catch { return false; }
}
function wikimediaUrl(v) {
  if (!v) return "";
  const s = String(v).trim();
  if (/^https?:\/\//i.test(s)) {
    const https = s.replace(/^http:\/\//i, "https://");
    return validRealImageUrl(https) ? https : ""; // 非 Wikimedia/非圖片 URL 不當實景圖
  }
  const name = s.replace(/^File:/i, "").trim();
  return name ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name.replace(/ /g, "_"))}?width=600` : "";
}
// 回 {img, real}：real=false 表示只是地圖位置圖磚，卡片要明示、不能假裝實景照片
export function heroImageInfo(tags, lat, lng) {
  const t = tags || {};
  const real = (t.image && wikimediaUrl(t.image)) || (t.wikimedia_commons && wikimediaUrl(t.wikimedia_commons)) || "";
  return real ? { img: real, real: true } : { img: osmTileUrl(lat, lng), real: false };
}
export function heroImage(e, lat, lng) {
  return heroImageInfo((e && e.extratags) || {}, lat, lng).img;
}

// Nominatim 公開服務上限：整個 app 每秒最多 1 次（所有用戶合計），
// 用共用佇列序列化 food+scenic+movie 的查詢，避免平行爆量被封鎖。
let nominatimChain = Promise.resolve(), lastNominatimStart = 0;
// 效能：同區域重複查詢 10 分鐘快取，viewbox 取小數 3 位約 100m 粒度；
// 命中快取不進序列化佇列。失敗/空結果不快取。
const nominatimCache = new Map();
export function nominatimSearch(query, viewbox, limit) {
  const cacheKey = query + "|" + String(viewbox).split(",").map((v) => Number(v).toFixed(3)).join(",") + "|" + limit;
  const hit = nominatimCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 600000) return Promise.resolve(hit.data);
  const run = async () => {
    const wait = Math.max(0, lastNominatimStart + 1100 - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    lastNominatimStart = Date.now();
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=${limit}&extratags=1&viewbox=${viewbox}&bounded=1`;
    const r = await fetch(url, { headers: { "User-Agent": "abuji-line-bot" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) { const e = new Error(`Nominatim HTTP ${r.status}`); e.code = "upstream"; throw e; }
    const data = await r.json();
    if (data.length) { nominatimCache.set(cacheKey, { at: Date.now(), data }); if (nominatimCache.size > 200) nominatimCache.delete(nominatimCache.keys().next().value); }
    return data;
  };
  const p = nominatimChain.then(run, run);
  nominatimChain = p.catch(() => {});
  return p;
}

// 反查座標路名/行政區（超商缺 branch/addr 時補顯示用）：走同一序列化佇列與快取，
// 不另外平行打 Nominatim 超過每秒 1 次上限。失敗回 null，呼叫端自行 fallback，不擋卡片。
export function nominatimReverse(lat, lng) {
  const cacheKey = `reverse|${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
  const hit = nominatimCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 3600000) return Promise.resolve(hit.data);
  const run = async () => {
    const wait = Math.max(0, lastNominatimStart + 1100 - Date.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    lastNominatimStart = Date.now();
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=jsonv2&zoom=18&addressdetails=1&accept-language=zh-TW`;
      const r = await fetch(url, { headers: { "User-Agent": "abuji-line-bot (LINE official account; contact via LINE @601utkfi)" }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) return null;
      const data = await r.json();
      const a = data?.address || {};
      const out = {
        road: a.road || "",
        district: a.suburb || a.city_district || a.town || a.village || "",
        city: a.city || a.county || "",
        houseNumber: a.house_number || "",
      };
      if (out.road || out.district) {
        nominatimCache.set(cacheKey, { at: Date.now(), data: out });
        if (nominatimCache.size > 200) nominatimCache.delete(nominatimCache.keys().next().value);
      }
      return out;
    } catch { return null; }
  };
  const p = nominatimChain.then(run, run);
  nominatimChain = p.catch(() => {});
  return p;
}

// ---- 共用顯示工具（scenic.mjs 也用）----
export const distText = (d) => (d < 1000 ? `${Math.round(d)}m` : `${(d / 1000).toFixed(1)}km`);
const CUISINE_ZH = {
  ramen: "拉麵", japanese: "日式料理", chinese: "中式料理", taiwanese: "台式料理",
  thai: "泰式料理", korean: "韓式料理", italian: "義式料理", american: "美式料理",
  burger: "漢堡", pizza: "披薩", sushi: "壽司", noodle: "麵食", dumplings: "餃子",
  seafood: "海鮮", barbecue: "燒烤", hotpot: "火鍋", breakfast: "早餐", coffee_shop: "咖啡",
  dessert: "甜點", ice_cream: "冰品", vegetarian: "素食", vegan: "蔬食", regional: "在地小吃",
  local: "在地小吃", chicken: "雞肉料理", beef: "牛肉料理", pork: "豬肉料理", steak: "牛排",
  sandwich: "三明治", cake: "蛋糕甜點", bubble_tea: "手搖飲", tea: "茶飲", indian: "印度料理",
  vietnamese: "越南料理", mexican: "墨西哥料理", french: "法式料理", german: "德式料理",
  spanish: "西班牙料理", turkish: "土耳其料理", doner: "沙威瑪", fried_food: "炸物",
  tonkatsu: "炸豬排", curry: "咖哩", soba: "蕎麥麵", udon: "烏龍麵", pasta: "義大利麵",
  bakery: "烘焙", donut: "甜甜圈", brunch: "早午餐", buffet: "自助餐", dim_sum: "港式點心",
  cantonese: "粵菜", sichuan: "川菜", hunan: "湘菜", hakka: "客家料理", indigenous: "原民料理",
};
const TYPE_ZH = {
  restaurant: "餐廳", cafe: "咖啡廳", fast_food: "小吃快餐", food_court: "美食街",
  bar: "餐酒館", pub: "餐酒館",
  museum: "博物館", attraction: "景點", viewpoint: "觀景台", zoo: "動物園",
  aquarium: "水族館", theme_park: "主題樂園", castle: "城堡", fort: "砲台古蹟",
  monument: "紀念地標", memorial: "紀念園區", ruins: "遺跡", archaeological_site: "考古遺址",
  heritage: "文化資產", gallery: "藝廊", artwork: "公共藝術", marketplace: "市場",
  nature_reserve: "自然保護區", arts_centre: "藝文中心", place_of_worship: "宗教場所",
  commercial: "商圈", retail: "商圈", pedestrian: "步行區",
};
// 類別一律中文：cuisine 可對照就用料理名，否則用類型中文，不秀英文原始值
export function categoryZh(cuisine, type) {
  for (const c of String(cuisine || "").split(";").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (CUISINE_ZH[c]) return CUISINE_ZH[c];
  }
  return TYPE_ZH[type] || "美食";
}
export function scenicCategoryZh(name, type) {
  if (/夜市/.test(name)) return "夜市";
  if (/老街/.test(name)) return "老街";
  if (/商圈/.test(name)) return "商圈";
  if (/保護區|濕地/.test(name)) return "自然保護區";
  if (/博物館|展示館|紀念館/.test(name)) return "博物館";
  return TYPE_ZH[type] || "景點";
}
// 仿股票評分徽章：小標籤＋大字數值，柔和底色＋淡邊框＋大圓角
export function placeBadgeRow(p, theme) {
  const badge = (label, value, sub, flex, valueSize = "xl") => ({
    type: "box", layout: "vertical", flex, spacing: "none",
    backgroundColor: theme.bg, borderColor: theme.border, borderWidth: "1px",
    cornerRadius: "lg", paddingAll: "8px", paddingStart: "12px", paddingEnd: "12px",
    contents: [
      { type: "text", text: label, size: "xxs", weight: "bold", color: theme.label, align: "center" },
      { type: "text", text: value, size: valueSize, weight: "bold", color: theme.value, align: "center", wrap: true },
      ...(sub ? [{ type: "text", text: sub, size: "xxs", color: "#757575", align: "center", wrap: true }] : []),
    ],
  });
  return {
    type: "box", layout: "horizontal", spacing: "sm", margin: "sm",
    contents: [
      badge("📍 直線距離", distText(p.d), p.expanded ? "已擴大範圍" : (p.d < 1000 ? "步行可達" : null), 1, "xxl"),
      badge("類別", p.clsZh || "—", p.featured ? "⭐ 優選" : null, 1, "lg"),
    ],
  };
}
export const GOLD_THEME = { bg: "#FFF8E1", border: "#FFE082", label: "#B8860B", value: "#8D6E00" };

// 前 2 優選（只在 featuredMax 內、不硬湊）＋其餘依距離；list 附 meta 給 webhook 文案
export function selectPlaces(all, { featuredMax, initialRadius, radiusUsed, source, featuredScore, reasonOf, featuredMinQuality = 0 }) {
  const featured = all
    .filter((p) => p.d <= featuredMax && p.featuredOk !== false && (p.quality ?? 0) >= featuredMinQuality) // 品質下限：不足不硬湊金色
    .sort((a, b) => featuredScore(b) - featuredScore(a))
    .slice(0, 2)
    .map((p) => ({ ...p, featured: true, reason: reasonOf(p) }));
  const rest = all
    .filter((p) => !featured.some((x) => x.name === p.name && x.lat === p.lat && x.lng === p.lng))
    .sort((a, b) => a.score - b.score) // 先以品質/距離綜合分挑入列
    .slice(0, 10 - featured.length)
    .sort((a, b) => a.d - b.d); // 顯示依距離排序（文案據實）
  const list = [...featured, ...rest].map((p) => ({ ...p, expanded: p.d > initialRadius }));
  list.meta = {
    source, radiusUsed, featuredMax, initialRadius,
    expanded: radiusUsed > initialRadius || list.some((p) => p.expanded),
    radiusNote: radiusUsed > initialRadius ? `已擴大搜尋範圍至 ${(radiusUsed / 1000).toFixed(1)} 公里` : `搜尋範圍 ${(radiusUsed / 1000).toFixed(1)} 公里`,
    featuredCount: featured.length,
    featuredShort: featured.length < 2,
  };
  return list;
}
export function dedupeByName(items) {
  const byName = new Map();
  for (const p of items) {
    const k = p.name.replace(/\s/g, "");
    const ex = byName.get(k);
    if (!ex || p.quality > ex.quality || (p.quality === ex.quality && p.d < ex.d)) byName.set(k, p);
  }
  return [...byName.values()];
}

// ---- 美食過濾/評分 ----
// 排除：便利商店、速食/連鎖、無店名/太短/通用名；brand 標籤視為連鎖直接擋
const BLOCK = /7-?ELEVEN|統一超商|全家|FamilyMart|萊爾富|OK超商|麥當勞|McDonald|肯德基|KFC|摩斯|MOS Burger|漢堡王|Burger King|必勝客|Pizza Hut|達美樂|Domino|subway|星巴克|Starbucks|路易莎|Louisa|85度C|清心|五十嵐|CoCo|迷客夏|大苑子|50嵐|喫茶小舖|春水堂|八方雲集|四海遊龍|四海游龍|築間|老四川|禮坊|三媽|爭鮮|藏壽司|壽司郎|弘爺|拉亞|Q ?Burger|麥味登|早安有喜|すき家|Sukiya|王品|五花馬|早安美芝城|呷尚寶|胖老爹|拿坡里|美而美|瑞麟美|Mr\.? ?Wish|CAFE!N|松屋|吉野家|彌生軒|里歐歐式早餐|繼光香香雞|大塊牛排|艋舺雞排|薩莉亞|西堤牛排|丸亀|丸龜|德克士|Mister Donut|頂呱呱|21風味館|一蘭|起家雞|福勝亭|勝博殿|大埔鐵板燒|瓦城|陶板屋|原燒|石二鍋|肉多多|千葉火鍋|錢都|鬍鬚張|魔法咖哩|聚北海道|品田牧場|夏慕尼|阪前|尬鍋|享鴨|丰禾|青花驕|和牛涮|hot ?7|鐵板燒.*連鎖|停業/i;
const GENERIC = /^(餐廳|小吃|小吃店|飲食店|美食|咖啡|咖啡店|早餐|早餐店|麵店|飯店|素食|restaurant|cafe|food|vietnamese food)$/i;
export const isChainFood = (name, tags) =>
  BLOCK.test(name) || !!(tags && (tags.brand || tags["brand:wikidata"]));

function normalizeFood({ name, la, lo, tags, type, address, importance }, lat, lng) {
  const d = dist(lat, lng, la, lo);
  let quality = 0;
  if (tags.cuisine) quality += 2;
  if (tags.opening_hours) quality += 2;
  if (tags.website || tags["contact:website"]) quality += 2;
  if (tags.phone || tags["contact:phone"]) quality += 1;
  if (tags.image || tags.wikimedia_commons || tags.wikidata) quality += 2;
  if (type === "restaurant") quality += 1;
  if (type === "fast_food") quality -= 2;
  if (type === "cafe") quality -= 1;
  const { img, real } = heroImageInfo(tags, la, lo);
  return {
    name, lat: la, lng: lo, address: address || tags["addr:full"] || "",
    phone: tags.phone || tags["contact:phone"] || "",
    open: tags.opening_hours || "", img, imgReal: real,
    clsZh: categoryZh(tags.cuisine, type), type, d, quality,
    importance: importance || 0,
    score: d - quality * 250 - Math.min(importance || 0, 0.1) * 50000,
    hasCuisine: !!tags.cuisine, hasOpen: !!tags.opening_hours,
    hasWeb: !!(tags.website || tags["contact:website"]),
  };
}
const foodFeaturedScore = (p) => p.quality * 10 + Math.min(p.importance, 0.1) * 100 - p.d / 60;
function foodReason(p) {
  const bits = [];
  if (p.d <= 500) bits.push("就在身邊");
  else if (p.d <= 1000) bits.push("步行可達");
  if (p.clsZh && p.clsZh !== "餐廳") bits.push(p.clsZh);
  if (p.hasOpen) bits.push("有營業時間資料");
  if (p.hasWeb) bits.push("有官方網站");
  if (!bits.length) bits.push("在地店家、非連鎖");
  return bits.slice(0, 3).join("・");
}
const FOOD_OPTS = { featuredMax: 2000, initialRadius: 1500, featuredScore: foodFeaturedScore, reasonOf: foodReason, featuredMinQuality: 4 };

async function findFoodOverpass(lat, lng) {
  let all = [], radiusUsed = 1500;
  for (const radius of [1500, 3000, 5000]) {
    radiusUsed = radius;
    const ql = `[out:json][timeout:8];nwr["amenity"~"^(restaurant|fast_food|cafe)$"]["name"](around:${radius},${lat},${lng});out center tags 400;`;
    const els = await overpassQuery(ql, `food|${radius}|${lat.toFixed(3)},${lng.toFixed(3)}`);
    all = dedupeByName(els.flatMap((e) => {
      const tags = e.tags || {};
      const name = String(tags.name || "").trim();
      const pos = elementLatLng(e);
      if (!pos || name.length < 2 || GENERIC.test(name) || isChainFood(name, tags) || /^\d+$/.test(name)) return [];
      return [normalizeFood({ name, la: pos[0], lo: pos[1], tags, type: tags.amenity }, lat, lng)];
    }).filter((p) => p.d <= radius + 50));
    if (all.length >= 10) break; // 不足才擴大到下一階，超過 5km 不再硬湊
  }
  if (!all.length) { const e = new Error("Overpass food no results"); e.code = "not_found"; throw e; }
  return selectPlaces(all, { ...FOOD_OPTS, radiusUsed, source: "overpass" });
}

// Nominatim fallback（Overpass 失敗/逾時整邊走這裡）：舊路徑＋Phase1 修正，半徑上限 5km
async function findFoodNominatim(lat, lng) {
  const seen = new Map();
  let radiusUsed = 1500;
  for (const [dx, dy, queries, radius] of [
    [0.015, 0.012, ["restaurant", "fast_food"], 1500],
    [0.032, 0.026, ["restaurant"], 3000],
    [0.055, 0.045, ["restaurant"], 5000],
  ]) {
    radiusUsed = radius;
    const viewbox = `${lng - dx},${lat + dy},${lng + dx},${lat - dy}`;
    try {
      for (const query of queries) for (const e of await nominatimSearch(query, viewbox, 50)) {
        const la = parseFloat(e.lat), lo = parseFloat(e.lon);
        const name = (e.name || String(e.display_name || "").split(",")[0]).trim();
        const tags = e.extratags || {};
        if (!name || name.length < 2 || GENERIC.test(name) || isChainFood(name, tags) || /^\d+$/.test(name) || /(路|街|道|巷|弄|段)$/.test(name)) continue;
        if (!["amenity", "tourism", "shop"].includes(e.class)) continue;
        if (!["restaurant", "cafe", "fast_food", "food_court", "bar", "pub"].includes(e.type)) continue;
        const key = `${e.osm_type || ""}${e.osm_id || name}`;
        if (seen.has(key)) continue;
        const signals = [tags.wikidata || tags.wikipedia || tags["brand:wikidata"], tags.website || tags["contact:website"], tags.image || tags.wikimedia_commons, tags.opening_hours, tags.cuisine, tags.phone || tags["contact:phone"], tags.facebook || tags["contact:facebook"]].filter(Boolean).length;
        const d0 = dist(lat, lng, la, lo);
        if (d0 > 5000) continue;
        if (signals < 2 && (Number(e.importance) || 0) < 0.01 && !(d0 < 1500 && signals >= 1) && !(d0 < 900 && e.type !== "cafe")) continue;
        const address = String(e.display_name || "").split(",").slice(1).map((s) => s.trim()).filter(Boolean).join("");
        seen.set(key, normalizeFood({ name, la, lo, tags, type: e.type, address, importance: Number(e.importance) || 0 }, lat, lng));
      }
    } catch {}
    if (dedupeByName([...seen.values()]).length >= 10) break;
  }
  const all = dedupeByName([...seen.values()]);
  if (!all.length) { const e = new Error("Nominatim food no results"); e.code = "not_found"; throw e; }
  return selectPlaces(all, { ...FOOD_OPTS, radiusUsed, source: "nominatim-fallback" });
}

export async function findFood(lat, lng) {
  const deadline = Date.now() + 22000;
  let overpassList = null;
  try {
    overpassList = await findFoodOverpass(lat, lng);
    if (overpassList.length >= 10 || Date.now() > deadline - 4000) return overpassList;
    // Overpass 回空/太少：Nominatim 補齊，補齊失敗保留先前結果不丟
    try {
      const extra = await findFoodNominatim(lat, lng);
      const merged = dedupeByName([...overpassList, ...extra]);
      const out = selectPlaces(merged, { ...FOOD_OPTS, radiusUsed: Math.max(overpassList.meta?.radiusUsed || 1500, extra.meta?.radiusUsed || 1500), source: "overpass+nominatim" });
      out.meta.supplemented = true;
      return out;
    } catch { return overpassList; }
  } catch (e) {
    console.error("food overpass failed, fallback nominatim:", e.message);
    return findFoodNominatim(lat, lng); // 查無(not_found)/故障(upstream)由錯誤碼區分
  }
}

export function foodFlex(list) {
  const theme = { bg: "#FFF3E0", border: "#FFCC80", label: "#E65100", value: "#D84315" };
  return {
    type: "flex", altText: "附近美食推薦（優選優先、其餘依距離）",
    contents: {
      type: "carousel", contents: list.map((p) => ({
        type: "bubble",
        ...(p.featured ? { styles: { body: { backgroundColor: "#FFF8E1" }, footer: { backgroundColor: "#FFF3C4" } } } : { styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } } }),
        hero: { type: "image", url: p.img || osmTileUrl(p.lat, p.lng), size: "full", aspectRatio: "20:13", aspectMode: "cover" },
        body: {
          type: "box", layout: "vertical", spacing: "sm", contents: [
            ...(p.featured ? [{ type: "text", text: `⭐ 優選推薦・${p.reason || "在地店家、非連鎖"}`, weight: "bold", size: "sm", color: "#F57F17", wrap: true }] : []),
            { type: "text", text: `🍜 ${p.name}`, weight: "bold", size: "lg", wrap: true },
            placeBadgeRow(p, p.featured ? GOLD_THEME : theme),
            ...(p.address ? [{ type: "text", text: p.address, size: "xs", color: "#666666", wrap: true }] : []),
            ...(p.open ? [{ type: "text", text: `🕐 ${String(p.open).slice(0, 80)}`, size: "xs", color: "#888888", wrap: true }] : []),
            ...(p.phone ? [{ type: "text", text: `📞 ${p.phone}`, size: "xs", color: "#888888" }] : []),
            { type: "text", text: p.imgReal ? "📷 實景照片（OSM/Wikimedia）" : "🗺️ 地圖位置圖（非實景照片）", size: "xxs", color: "#AAAAAA" },
          ],
        },
        footer: {
          type: "box", layout: "vertical", contents: [
            { type: "button", style: "primary", color: p.featured ? "#F9A825" : "#D84315", action: { type: "uri", label: "🧭 導航去", uri: `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}` } },
          ],
        },
      })),
    },
  };
}
