// 阿布吉法拍屋：預計開拍（2-4 拍、點交、全部產權）＋近期透天成交參考
// 資料源與限制（2026-12-20 實測，誠實標示、不假裝）：
// 1) 司法院法拍查詢 aomp109.judicial.gov.tw 無公開 API，且從雲端主機連線被空回應
//    （curl 52 Empty reply），Netlify 上同樣不可靠，故預計開拍改用免費 MCP
//    「AI法拍雷達」https://foreclosure-radar.com/mcp（每日 07:00/19:00 同步司法院
//    公告、免金鑰唯讀）。它不提供底價/拍定價，卡片明示「底價看官方公告」，
//    並連案件頁；一切以法院公告為準。事故屋：以 exclude_risks=death 排除公告
//    提到非自然死亡者，但沒標示不代表沒有，卡片如實註明。
//    透天判斷：公告無建物型態欄位，以「全部產權＋門牌無樓層後綴」推估整棟，
//    卡片標「整棟推估（無法確認透天）」；有樓層後綴者標「無法確認透天」。
// 2) 已成交：內政部實價登錄開放資料本期 zip（每旬更新，免金鑰）
//    https://plvr.land.moi.gov.tw/opendata/lvr_landAcsv.zip
//    篩建物型態=透天厝、排除備註親友/親屬/特殊關係。實測台中本期透天 127 筆、
//    備註含法拍/拍賣 0 筆——實價登錄多半不標法拍，故標題如實用
//    「近期透天成交參考（法拍標記不足）」，不可假裝法拍成交。
//    事故屋在實價登錄無欄位，卡片標「事故無法確認」。
// 快取：預計開拍 1 小時、實價 zip 6 小時、反查縣市 10 分鐘；全部 timeout，
// 失敗由呼叫端友善提示，不影響其他功能。無外部套件（zip 用 node:zlib 解）。
import { inflateRawSync } from "node:zlib";
import { dist } from "./parking.mjs";

const MCP_URL = "https://foreclosure-radar.com/mcp";
const PLVR_ZIP_URL = "https://plvr.land.moi.gov.tw/opendata/lvr_landAcsv.zip";
export const JUDICIAL_URL = "https://aomp109.judicial.gov.tw/judbp/wkw/WHD1A02.htm";

// 縣市 -> 實價登錄檔名代碼（manifest.csv 2026-12-20 查證）＋中心座標（反查失敗備援）
const COUNTIES = {
  "臺北市": ["a", 25.03, 121.56], "臺中市": ["b", 24.14, 120.68],
  "基隆市": ["c", 25.13, 121.74], "臺南市": ["d", 22.99, 120.21],
  "高雄市": ["e", 22.62, 120.31], "新北市": ["f", 25.01, 121.46],
  "宜蘭縣": ["g", 24.70, 121.74], "桃園市": ["h", 24.99, 121.30],
  "嘉義市": ["i", 23.48, 120.45], "新竹縣": ["j", 24.83, 121.01],
  "苗栗縣": ["k", 24.56, 120.82], "南投縣": ["m", 23.96, 120.97],
  "彰化縣": ["n", 24.05, 120.54], "新竹市": ["o", 24.80, 120.97],
  "雲林縣": ["p", 23.71, 120.43], "嘉義縣": ["q", 23.45, 120.25],
  "屏東縣": ["t", 22.67, 120.49], "花蓮縣": ["u", 23.99, 121.60],
  "臺東縣": ["v", 22.76, 121.14], "金門縣": ["w", 24.43, 118.32],
  "澎湖縣": ["x", 23.57, 119.58], "連江縣": ["z", 26.16, 119.95],
};
const normCounty = (s) => String(s || "").replace(/台/g, "臺").trim();

// ---------- 位置 -> 縣市/區 ----------
const geoCache = new Map();
export async function reverseCounty(lat, lng) {
  const key = lat.toFixed(3) + "," + lng.toFixed(3);
  const hit = geoCache.get(key);
  if (hit && Date.now() - hit.at < 600000) return hit.data;
  let data = null;
  try {
    const r = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=json&accept-language=zh-TW&zoom=10`,
      { headers: { "User-Agent": "abuji-line-bot" }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const j = await r.json();
      const a = j.address || {};
      const county = normCounty(a.city || a.county || a.state || "");
      const district = String(a.suburb || a.town || a.village || a.city_district || "").trim();
      if (COUNTIES[county]) data = { county, district };
    }
  } catch {}
  if (!data) { // 反查失敗：最近縣市中心備援（區未知，成交列改全縣市近期）
    const county = Object.entries(COUNTIES)
      .map(([n, [, la, lo]]) => [n, dist(lat, lng, la, lo)])
      .sort((x, y) => x[1] - y[1])[0][0];
    data = { county, district: "" };
  }
  geoCache.set(key, { at: Date.now(), data });
  if (geoCache.size > 100) geoCache.delete(geoCache.keys().next().value);
  return data;
}

// ---------- 預計開拍（MCP search_auctions） ----------
const upcomingCache = new Map();
async function mcpSearch(args) {
  const r = await fetch(MCP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "search_auctions", arguments: args } }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error("foreclosure MCP " + r.status);
  const j = await r.json();
  const text = j.result?.content?.[0]?.text;
  if (!text) throw new Error("foreclosure MCP empty");
  return JSON.parse(text);
}

// 整棟推估：全部產權且門牌無「X樓」後綴（公告無型態欄位，不能確認是透天）
export function looksWholeBuilding(title) {
  return !/[0-9一二三四五六七八九十百]+樓|地下一樓|地下[0-9一二三四五六七八九十]+層/.test(String(title || ""));
}

export async function fetchUpcoming(county, district = "") {
  const hit = upcomingCache.get(county);
  if (hit && Date.now() - hit.at < 3600000) return orderUpcoming(hit.data, district);
  // 拍次只能單選：2/3/4 拍各查一次合併；點交＋全部產權＋排除公告提到非自然死亡
  const settled = await Promise.allSettled(["2", "3", "4"].map((round) =>
    mcpSearch({ county, kind: "house", handover: "Y", round,
      whole_ownership_only: true, exclude_risks: "death", limit: 10, sort: "sale_date" })));
  const byId = new Map();
  let dataAsOf = "";
  for (const s of settled) {
    if (s.status !== "fulfilled") continue;
    dataAsOf = s.value.data_as_of || dataAsOf;
    for (const x of s.value.results || []) {
      if (!x?.id || byId.has(x.id)) continue;
      const roundNum = parseInt(String(x.round || "").match(/[0-9]+/)?.[0] || "0", 10);
      byId.set(x.id, {
        id: x.id, title: x.title || "", district: x.district || "",
        court: x.court || "", caseNo: x.case_no || "",
        round: x.round || "", roundNum, saleDate: x.sale_date || "",
        handover: x.handover || "", vacant: !!x.vacant_noted,
        whole: x.ownership === "whole",
        wholeBuilding: looksWholeBuilding(x.title),
        risks: x.risk_wording?.tags || [],
        zoning: (x.zoning_stated || []).join("、"),
        url: x.case_url || JUDICIAL_URL,
      });
    }
  }
  if (!byId.size && settled.every((s) => s.status === "rejected"))
    throw new Error("foreclosure MCP all rounds failed");
  const data = { list: [...byId.values()], dataAsOf };
  upcomingCache.set(county, { at: Date.now(), data });
  return orderUpcoming(data, district);
}

// 優選前2：拍次高（折價深）＋開標近＋同區＋空屋＋風險字樣少；其餘整棟推估優先、開標日近優先
export function orderUpcoming(data, district = "") {
  const today = Date.now();
  const days = (x) => Math.max(0, (Date.parse(x.saleDate) - today) / 864e5 || 999);
  const score = (x) =>
    x.roundNum * 30 - Math.min(days(x), 60) + (district && x.district === district ? 25 : 0) +
    (x.vacant ? 10 : 0) - x.risks.length * 5 + (x.wholeBuilding ? 15 : 0);
  const pool = [...data.list].sort((a, b) =>
    (b.wholeBuilding - a.wholeBuilding) || String(a.saleDate).localeCompare(String(b.saleDate)));
  const top = pool.slice(0, 10).map((x) => ({ ...x }));
  const featured = [...top].sort((a, b) => score(b) - score(a)).slice(0, 2);
  for (const f of featured) {
    f.featured = true;
    const reasons = [];
    if (f.roundNum >= 3) reasons.push(`第${f.roundNum}拍折價深`);
    if (days(f) <= 14) reasons.push("開標日近");
    if (district && f.district === district) reasons.push("就在你這區");
    if (f.vacant) reasons.push("公告標示空屋");
    if (!f.risks.length) reasons.push("無風險字樣");
    f.featureReason = reasons.slice(0, 3).join("・") || "點交＋全部產權";
  }
  const rest = top.filter((x) => !featured.includes(x));
  return { list: [...featured, ...rest], dataAsOf: data.dataAsOf };
}

// ---------- 近期透天成交參考（實價登錄本期 zip） ----------
// 最小 zip 讀取：找 central directory 取單一檔案（store/deflate），無外部套件
export function extractZipEntry(buf, name) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("zip: no EOCD");
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const fname = buf.toString("utf8", off + 46, off + 46 + nameLen);
    if (fname === name) {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const start = localOff + 30 + lNameLen + lExtraLen;
      const comp = buf.subarray(start, start + compSize);
      return method === 0 ? Buffer.from(comp) : inflateRawSync(comp);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const s = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.length > 1 || row[0]) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0];
  // 第 2 列是英文欄名，跳過
  return rows.slice(2).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

const rocDate = (s) => {
  const m = String(s || "").match(/^(\d{3})(\d{2})(\d{2})$/);
  return m ? `${Number(m[1]) + 1911}-${m[2]}-${m[3]}` : String(s || "");
};

let plvrCache = { at: 0, buf: null, period: "" };
async function fetchPlvrZip() {
  if (plvrCache.buf && Date.now() - plvrCache.at < 6 * 3600000) return plvrCache;
  const r = await fetch(PLVR_ZIP_URL, {
    headers: { "User-Agent": "abuji-line-bot" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("PLVR " + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  let period = "";
  try {
    const xml = extractZipEntry(buf, "build_time.xml")?.toString("utf8") || "";
    period = (xml.match(/登記日期[^<]*/) || [""])[0].trim();
  } catch {}
  plvrCache = { at: Date.now(), buf, period };
  return plvrCache;
}

export async function fetchSold(county, district = "") {
  const code = COUNTIES[county]?.[0];
  if (!code) throw new Error("PLVR unknown county " + county);
  const { buf, period } = await fetchPlvrZip();
  const csvBuf = extractZipEntry(buf, `${code}_lvr_land_a.csv`);
  if (!csvBuf) throw new Error("PLVR no file for " + county);
  const rows = parseCsv(csvBuf.toString("utf8"));
  const town = rows.filter((r) => {
    const note = r["備註"] || "";
    const area = parseFloat(r["建物移轉總面積平方公尺"]) || 0;
    const price = parseFloat(r["總價元"]) || 0;
    return (r["建物型態"] || "").includes("透天") &&
      !/親友|親屬|特殊關係/.test(note) &&          // 非親友（洗歌條件）
      !/凶宅|非自然|事故/.test(note) &&            // 備註有寫才排除；無欄位不能保證
      area >= 30 && price >= 1000000;              // 排除持分小面積異常筆
  }).map((r) => {
    const areaM2 = parseFloat(r["建物移轉總面積平方公尺"]) || 0;
    const ping = areaM2 / 3.30579;
    const price = parseFloat(r["總價元"]) || 0;
    return {
      district: r["鄉鎮市區"] || "", address: r["土地位置建物門牌"] || "",
      date: rocDate(r["交易年月日"]), floors: r["總樓層數"] || "",
      ping: Math.round(ping * 10) / 10, price,
      pricePerPingWan: ping ? Math.round(price / ping / 10000 * 10) / 10 : 0,
      note: (r["備註"] || "").replace(/；$/, ""),
      auctionMarked: /法拍|拍賣|法院/.test(r["備註"] || ""),
    };
  });
  const byDate = (a, b) => String(b.date).localeCompare(String(a.date));
  const sameDistrict = district ? town.filter((x) => x.district === district).sort(byDate) : [];
  const others = town.filter((x) => !sameDistrict.includes(x)).sort(byDate);
  const list = [...sameDistrict, ...others].slice(0, 10).map((x) => ({ ...x }));
  // 優選前2：坪單價低（同列比較）＋日期近
  const featured = [...list].filter((x) => x.pricePerPingWan > 0)
    .sort((a, b) => a.pricePerPingWan - b.pricePerPingWan).slice(0, 2);
  for (const f of featured) {
    f.featured = true;
    f.featureReason = `坪單價 ${f.pricePerPingWan} 萬為本列較低` +
      (district && f.district === district ? "・就在你這區" : "");
  }
  const rest = list.filter((x) => !featured.includes(x));
  return {
    list: [...featured, ...rest], period,
    auctionMarkedCount: town.filter((x) => x.auctionMarked).length,
    townCount: town.length,
  };
}

// ---------- 組合查詢（呼叫端用） ----------
export async function auctionReport(lat, lng) {
  const { county, district } = await reverseCounty(lat, lng);
  const [upR, soldR] = await Promise.allSettled([
    fetchUpcoming(county, district), fetchSold(county, district)]);
  if (upR.status === "rejected") console.error("auction upcoming failed", upR.reason?.message);
  if (soldR.status === "rejected") console.error("auction sold failed", soldR.reason?.message);
  return {
    county, district,
    upcoming: upR.status === "fulfilled" ? upR.value : null,
    sold: soldR.status === "fulfilled" ? soldR.value : null,
  };
}

// ---------- Flex（同停車設計：價格 xl 深橘、優選前2金色） ----------
const fmtWan = (n) => n >= 10000 ? `${Math.round(n / 10000).toLocaleString("zh-TW")} 萬` : `${n.toLocaleString("zh-TW")} 元`;
const bubble = (featured, lines, button) => ({
  type: "bubble",
  body: { type: "box", layout: "vertical", spacing: "sm",
    ...(featured ? { backgroundColor: "#FFF8E1" } : {}), contents: lines },
  footer: { type: "box", layout: "vertical",
    ...(featured ? { backgroundColor: "#FFF3C4" } : {}),
    contents: [{ type: "button", style: "primary", color: featured ? "#F9A825" : "#06C755",
      action: { type: "uri", label: button.label, uri: button.uri } }] },
});
const t = (text, extra = {}) => ({ type: "text", text, wrap: true, ...extra });

export function upcomingFlex(list) {
  return { type: "flex", altText: "預計開拍法拍屋（2-4拍、點交）",
    contents: { type: "carousel", contents: list.map((x) => bubble(x.featured, [
      ...(x.featured ? [t(`⭐ 優選：${x.featureReason}`, { weight: "bold", size: "lg", color: "#F9A825" })] : []),
      t(`🏠 ${x.title}`, { weight: "bold", size: "md" }),
      t(`🔨 ${x.round}・${x.saleDate} 開標`, { size: "xl", weight: "bold", color: "#D84315" }),
      t(`💰 底價：本來源不提供，請看官方公告`, { size: "sm", weight: "bold", color: "#C62828" }),
      t(`✅ ${x.handover || "點交未標示"}・全部產權${x.vacant ? "・公告標示空屋" : ""}`, { size: "sm", color: "#06C755" }),
      t(x.wholeBuilding ? "🏘️ 整棟推估（門牌無樓層，無法確認透天）" : "🏢 無法確認透天（門牌有樓層）",
        { size: "xs", color: "#888888" }),
      t(x.risks.length ? `⚠️ 公告字樣：${x.risks.join("、")}` : "⚠️ 無風險字樣（不代表沒有，事故屋仍須查公告）",
        { size: "xs", color: "#E65100" }),
      t(`${x.court} ${x.caseNo}${x.zoning ? "・" + x.zoning : ""}`, { size: "xs", color: "#888888" }),
    ], { label: "📄 看案件/官方公告", uri: x.url })) } };
}

export function soldFlex(list) {
  return { type: "flex", altText: "近期透天成交參考（實價登錄）",
    contents: { type: "carousel", contents: list.map((x) => bubble(x.featured, [
      ...(x.featured ? [t(`⭐ 優選：${x.featureReason}`, { weight: "bold", size: "lg", color: "#F9A825" })] : []),
      t(`🏠 ${x.address}`, { weight: "bold", size: "md" }),
      t(`💰 ${fmtWan(x.price)}`, { size: "xl", weight: "bold", color: "#D84315" }),
      t(`📐 ${x.ping} 坪・坪單價 ${x.pricePerPingWan} 萬${x.floors ? "・" + x.floors : ""}`,
        { size: "sm", weight: "bold", color: "#555555" }),
      t(`📅 ${x.date} 成交・${x.district}・透天厝・非親友已篩`, { size: "sm", color: "#06C755" }),
      t(x.auctionMarked ? "🔨 備註有法拍/拍賣標記" : "ℹ️ 實價登錄未標法拍（非法拍成交證明）",
        { size: "xs", color: "#888888" }),
      t("⚠️ 事故屋無官方欄位，無法確認", { size: "xs", color: "#E65100" }),
      ...(x.note ? [t(`備註：${x.note.slice(0, 60)}`, { size: "xs", color: "#888888" })] : []),
    ], { label: "🧭 導航去看看", uri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(x.address)}` })) } };
}
