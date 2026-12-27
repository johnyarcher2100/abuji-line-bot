// 垃圾車：免金鑰資料源
// 班表：台灣垃圾車地圖 MCP（全台22縣市，彙整各縣市/環境部開放資料）https://mcp.garbage.yukai.dev/mcp
// 即時GPS：新北/台中官方開放資料經同一服務代理 /live/<city>
const MCP = "https://mcp.garbage.yukai.dev/mcp";
const DAY = ["", "一", "二", "三", "四", "五", "六", "日"];
const TYPE = { garbage: "🗑️ 一般垃圾", recycling: "♻️ 資源回收", foodscraps: "🍚 廚餘", food: "🍚 廚餘" };

async function mcpCall(name, args, timeoutMs = 12000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(MCP, {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const text = await res.text();
    const line = text.split("\n").find((l) => l.startsWith("data:"));
    const json = JSON.parse(line ? line.slice(5) : text);
    return json?.result?.structuredContent || null;
  } finally { clearTimeout(t); }
}

async function nominatim(q) {
  const res = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=1&countrycodes=tw`,
    { headers: { "User-Agent": "abuji-line-bot" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  const d = await res.json();
  return d?.length ? { lat: +d[0].lat, lng: +d[0].lon, display: d[0].display_name } : null;
}
const inTaiwan = (r) => r && r.lat >= 21.5 && r.lat <= 26.5 && r.lng >= 118 && r.lng <= 122.5;
export async function geocodeAddress(address) {
  address = String(address || "").trim();
  // 台灣門牌在 OSM 覆蓋弱：完整住址→去門牌→路名+縣市 依序嘗試（序列化，遵守每秒1次）
  const noNum = address.replace(/\d+號.*$/, "").replace(/之\d+$/, "").trim();
  const road = (address.match(/([^\s縣市區鄉鎮里]{2,}(?:路|街|大道|巷)(?:[一二三四五六七八九十]+段)?)/) || [])[1];
  const city = (address.match(/(台[北中南東]市|新北市|桃園市|高雄市|基隆市|新竹[市縣]|苗栗縣|彰化縣|南投縣|雲林縣|嘉義[市縣]|屏東縣|宜蘭縣|花蓮縣|台東縣|澎湖縣|金門縣|連江縣)/) || [])[1];
  const taiVariant = address.replace(/臺/g, "台");
  const tries = [address, taiVariant, noNum, noNum.replace(/臺/g, "台"),
    road && city ? `${road} ${city}` : null, road].filter(Boolean);
  const deadline = Date.now() + 20000;
  for (const q of [...new Set(tries)]) {
    if (Date.now() > deadline) break;
    const r = await nominatim(q).catch(() => null);
    // 驗證：座標在台灣範圍內，且（有縣市時）反查地名含該縣市（臺/台正規化後比對），
    // 避免同路名查到別縣市就拿去查班表
    if (inTaiwan(r)) {
      const disp = String(r.display || "").replace(/臺/g, "台");
      if (!city || disp.includes(city.replace(/臺/g, "台")) || disp.includes(city.replace(/臺/g, "台").replace(/[市縣]$/, "")))
        return r;
    }
    await new Promise((s) => setTimeout(s, 1100));
  }
  return null;
}

export async function findGarbagePoints(lat, lng, radius = 600) {
  const sc = await mcpCall("find_nearby_points", { lat, lng, radius });
  return sc?.points || [];
}

export const LIVE_MAX_DIST_M = 30000;
export async function liveTrucksNear(lat, lng, cityHint = "") {
  const hint = String(cityHint || "").replace(/臺/g, "台");
  const cities = /新北/.test(hint) ? ["new-taipei"] : /台中/.test(hint) ? ["taichung"] : ["taichung", "new-taipei"];
  for (const city of cities) {
    try {
      const res = await fetch(`https://mcp.garbage.yukai.dev/live/${city}`, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) continue;
      const d = await res.json();
      const trucks = (d.trucks || []).map((t) => ({
        ...t, dist: Math.round(111320 * Math.hypot(t.lat - lat, (t.lng - lng) * Math.cos(lat * Math.PI / 180))),
      })).sort((a, b) => a.dist - b.dist);
      const near = trucks.filter((t) => t.dist <= LIVE_MAX_DIST_M);
      if (near.length) return { city, trucks: near.slice(0, 3), fetchedAt: d.fetchedAt };
      if (trucks.length) return { city, trucks: [], fetchedAt: d.fetchedAt, nearestDist: trucks[0].dist };
    } catch {}
  }
  return null;
}

function scheduleLines(p) {
  const out = [];
  for (const [type, days] of Object.entries(p.schedule || {})) {
    out.push(`${TYPE[type] || type}：週${[...days].sort().map((d) => DAY[d]).join("、")} ${p.arrivalTime}${p.departureTime && p.departureTime !== p.arrivalTime ? "–" + p.departureTime : ""}`);
  }
  if (!out.length) out.push(`🗑️ ${p.arrivalTime}${p.departureTime && p.departureTime !== p.arrivalTime ? "–" + p.departureTime : ""}（該縣市未公布每週收運日，週三/日多停收）`);
  return out;
}

export function garbageText(address, points, live) {
  const lines = [`🚛 垃圾車時間表`, `📍 ${address}`, ""];
  // 同一地點多筆（不同時段/種類）合併顯示，取最近 3 個地點
  const seen = new Map();
  for (const p of points) {
    const k = `${p.location}|${p.arrivalTime}`;
    if (!seen.has(k)) seen.set(k, { ...p, schedule: { ...(p.schedule || {}) } });
    else { // 同地點同時段不同種類：合併 schedule，不吞掉任何一種
      const cur = seen.get(k);
      for (const [type, days] of Object.entries(p.schedule || {}))
        cur.schedule[type] = [...new Set([...(cur.schedule[type] || []), ...days])];
      if (cur.servesToday == null) cur.servesToday = p.servesToday;
    }
  }
  const top = [...seen.values()].slice(0, 3);
  if (!top.length) return `🚛 「${address}」附近 600 公尺查不到清運點，請確認住址完整（縣市+區+路名+號），或傳位置給我。`;
  top.forEach((p, i) => {
    lines.push(`${i + 1}. ${p.city || ""}${p.district || ""}${p.village || ""} ${p.location}（${p.distanceMeters}m）`);
    lines.push(...scheduleLines(p).map((s) => `   ${s}`));
    if (p.servesToday === true) lines.push("   ✅ 今天有收");
    else if (p.servesToday === false) lines.push("   ⏸️ 今天停收");
  });
  lines.push("");
  if (live?.trucks?.length) {
    lines.push("📡 即時垃圾車（官方GPS）：");
    for (const t of live.trucks) lines.push(`・${t.car || t.key || "垃圾車"} 距你約 ${t.dist}m${t.location ? "，" + t.location : ""}${t.time ? `（${t.time}）` : ""}`);
  } else if (live?.nearestDist) {
    lines.push(`📡 即時狀態：30 公里內目前無即時垃圾車（最近一台約 ${(live.nearestDist / 1000).toFixed(0)} 公里外，不列入），請依上方班表提早出門。`);
  } else {
    lines.push("📡 即時狀態：目前無即時GPS資料（僅新北/台中提供，且清運時段外無車輛回報），請依上方班表提早出門。");
  }
  lines.push("", "輸入「垃圾車」隨時查；輸入「換住址」可改住址。表定時間受路況影響，建議提早 5 分鐘。");
  return lines.join("\n");
}

export async function garbageReport(address, lat, lng) {
  const deadline = new Promise((r) => setTimeout(() => r("timeout"), 22000));
  const work = (async () => {
  const [points, live] = await Promise.all([
    findGarbagePoints(lat, lng).catch((e) => { console.error("garbage points failed", e.message); return []; }),
    liveTrucksNear(lat, lng, address).catch(() => null),
  ]);
  return garbageText(address, points, live);
  })();
  const out = await Promise.race([work, deadline]);
  return out === "timeout"
    ? "🚛 垃圾車查詢逾時（資料源回應太慢），請稍後再試一次。"
    : out;
}
