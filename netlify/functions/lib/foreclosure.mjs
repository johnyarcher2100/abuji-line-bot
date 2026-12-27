// 阿布吉法拍屋：預計開拍（2-4 拍、點交、全部產權，含該拍底價與坪數）＋近期透天成交參考
// 資料源（2026-12-20 實測，誠實標示）：
// 1) 待開拍：ToEstate MCP https://toestate.tw/mcp（免費免註冊免金鑰，每IP每日200次）
//    get_foreclosures 直接回 floor_price 底價、main_area_ping 主建物坪數、
//    house_area_ping 換算含公設坪數、拍次、點交、開拍日；來源為司法院公告整理，
//    不含台灣金服案件，一切以法院公告為準。司法院 aomp109 雲端連線空回應不可靠。
//    透天無型態欄位：門牌無樓層＋全部產權＋可比案件標整棟推估，其餘標無法確認透天，
//    整棟優先排前；無底價或無坪數者一律不呈現。
// 2) 已成交：內政部實價登錄本期 zip 篩透天成屋房地、備註未標親友/特殊關係；
//    法院法拍成交多不進實價登錄，標題如實用成交參考，非法拍成交證明。
//    無事故屋官方欄位，故成交列不呈現事故相關文字（洗歌定案）。
// 快取：預計開拍 1 小時、實價 zip 6 小時、反查縣市 10 分鐘；全部 timeout，
// 失敗由呼叫端友善提示，不影響其他功能。無外部套件（zip 用 node:zlib 解）。
import { inflateRawSync } from "node:zlib";
import { dist } from "./parking.mjs";

const MCP_URL = "https://toestate.tw/mcp"; // ToEstate MCP：免費免金鑰，每IP每日200次，引用註明來源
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
      if (COUNTIES[county]) data = { county, district, countyApprox: false };
    }
  } catch {}
  if (!data) { // 反查失敗：最近縣市中心備援（區未知，成交列改全縣市近期）
    const county = Object.entries(COUNTIES)
      .map(([n, [, la, lo]]) => [n, dist(lat, lng, la, lo)])
      .sort((x, y) => x[1] - y[1])[0][0];
    data = { county, district: "", countyApprox: true }; // 估算，呼叫端必須明示，不可裝成定位縣市
  }
  geoCache.set(key, { at: Date.now(), data });
  if (geoCache.size > 100) geoCache.delete(geoCache.keys().next().value);
  return data;
}

// ---------- 預計開拍（ToEstate MCP get_foreclosures，含底價/坪數） ----------
const upcomingCache = new Map();
async function mcpSearch(args) {
  const r = await fetch(MCP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "User-Agent": "abuji-line-bot" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "get_foreclosures", arguments: args } }),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error("ToEstate MCP " + r.status);
  const text = await r.text();
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  const j = JSON.parse(line ? line.slice(5) : text);
  const inner = j.result?.content?.[0]?.text;
  if (!inner) throw new Error("ToEstate MCP empty");
  return JSON.parse(inner);
}

// 司法院案件公告詳情直連：ToEstate 的 photo_url 其實是 kpic 案件詳情頁
// （WHD1A02_DETAIL.htm?para=base64(Big5「年|:字|:案號|:法院代碼」)），
// 有照片才回傳；無照片時用案號組同一格式。字別 Big5 對照（實測司執/司執助），
// 未知字別不亂組，退回司法院查詢首頁。公告 PDF 檔名無法由案號推得，不假造直連。
const CASE_WORD_BIG5 = { "司執": "a571b0f5", "司執助": "a571b0f5a755" };
export function judicialCaseUrl(x) {
  const photo = String(x?.photo_url || "");
  if (/^https:\/\/kpic\.judicial\.gov\.tw\/judkp\/wkw\/WHD1A02_DETAIL\.htm\?para=[A-Za-z0-9%+/=]+$/.test(photo)) return photo;
  const wordHex = CASE_WORD_BIG5[x?.case_word];
  if (!wordHex || !x?.case_year || !x?.case_no || !x?.court_code) return JUDICIAL_URL;
  const raw = Buffer.concat([
    Buffer.from(`${x.case_year}|:`, "ascii"), Buffer.from(wordHex, "hex"),
    Buffer.from(`|:${x.case_no}|:${x.court_code}`, "ascii")]);
  return "https://kpic.judicial.gov.tw/judkp/wkw/WHD1A02_DETAIL.htm?para=" +
    encodeURIComponent(raw.toString("base64"));
}

export function looksWholeBuilding(title) {
  return !/[0-9一二三四五六七八九十百]+樓|地下一樓|地下[0-9一二三四五六七八九十]+層/.test(String(title || ""));
}

// 逐筆驗證：必須有該拍底價與坪數，拍次2-4、未開標、點交、全部產權
export function isVerifiedUpcoming(x, todayStr) {
  const roundNum = parseInt(String(x?.sale_round || x?.round || "").match(/[0-9]+/)?.[0] || "0", 10);
  if (roundNum < 2 || roundNum > 4) return false;
  if (!x.sale_date || String(x.sale_date) < todayStr) return false;
  if (x.check_yn !== "Y") return false;
  if (x.is_full !== true) return false; // 全部產權未知（缺欄位）不當全部產權，保守排除
  if (!(Number(x.floor_price) > 0)) return false;
  if (!(Number(x.main_area_ping) > 0)) return false;
  if (x.stop_yn === "Y") return false;
  return true;
}

export async function fetchUpcoming(county, district = "") {
  const hit = upcomingCache.get(county);
  if (hit && Date.now() - hit.at < 3600000) return orderUpcoming(hit.data, district);
  const d = await mcpSearch({ county: county.replace(/臺/g, "台"), status: "selling", kind: "house",
    rounds: "2,3,4", deliverable: true, exclude_share: true, limit: 50, sort: "upcoming" });
  const todayStr = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const list = [];
  for (const x of d.items || []) {
    if (!isVerifiedUpcoming(x, todayStr)) continue;
    const roundNum = parseInt(String(x.sale_round).match(/[0-9]+/)[0], 10);
    const wholeBuilding = looksWholeBuilding(x.address_raw) && !x.floor_num && x.comparable_lot !== false;
    list.push({
      id: x.lot_key, title: x.address_raw || "", district: x.town || "",
      court: x.court || "", caseNo: `${x.case_year || ""} ${x.case_word || ""} ${x.case_no || ""}`.trim(),
      round: x.sale_round, roundNum, saleDate: x.sale_date,
      floorPrice: Number(x.floor_price), mainPing: Number(x.main_area_ping),
      housePing: Number(x.house_area_ping) || 0,
      pricePerPingWan: x.house_area_ping ? Math.round(x.floor_price / x.house_area_ping / 1000) / 10 : 0,
      discount: typeof x.discount === "number" ? x.discount : null,
      handover: x.check_label || "點交", vacant: x.empty_yn === "Y",
      whole: x.is_full === true, wholeBuilding,
      notComparable: x.not_comparable_reason || "",
      url: judicialCaseUrl(x),
    });
  }
  const data = { list, dataAsOf: "", sources: d.sources || [] };
  upcomingCache.set(county, { at: Date.now(), data });
  return orderUpcoming(data, district);
}

// 優選前2：整棟推估優先，底價坪單價低/折價深＋拍次後＋同區＋空屋；其餘整棟優先、開標近
export function orderUpcoming(data, district = "") {
  const score = (x) => (x.wholeBuilding ? 100 : 0) + x.roundNum * 10 +
    (x.discount != null ? -x.discount * 50 : 0) +
    (district && x.district === district ? 25 : 0) + (x.vacant ? 10 : 0);
  // 優選先對全池評分再截前 10，避免第 11 名以後的好物件被先截掉
  const pool = data.list.map((x) => ({ ...x }));
  const featured = [...pool].sort((a, b) => score(b) - score(a)).slice(0, 2);
  for (const f of featured) {
    f.featured = true;
    const reasons = [];
    if (f.wholeBuilding) reasons.push("整棟推估");
    if (f.discount != null && f.discount < -0.1) reasons.push(`底價較行情低約 ${Math.round(-f.discount * 100)}%`);
    if (f.roundNum >= 3) reasons.push(`第${f.roundNum}拍`);
    if (district && f.district === district) reasons.push("就在你這區");
    if (f.vacant) reasons.push("公告標示空屋");
    f.featureReason = reasons.slice(0, 3).join("・") || "點交＋全部產權";
  }
  const rest = pool.filter((x) => !featured.includes(x))
    .sort((a, b) => (b.wholeBuilding - a.wholeBuilding) || String(a.saleDate).localeCompare(String(b.saleDate)))
    .slice(0, 10 - featured.length);
  return { list: [...featured, ...rest], dataAsOf: data.dataAsOf, total: pool.length };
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

// 成交參考只留可比的成屋房地：預售/分件、地上權、持分、含車位或僅建物、
// 含傢俱稅費仲介費者價格不可比，一律排除；親友只能依備註判斷，不宣稱保證非親友
export function soldRowEligible(r) {
  const note = r["備註"] || "";
  const area = parseFloat(r["建物移轉總面積平方公尺"]) || 0;
  const price = parseFloat(r["總價元"]) || 0;
  return (r["建物型態"] || "").includes("透天") &&
    r["交易標的"] === "房地(土地+建物)" &&
    !/親友|親屬|特殊關係/.test(note) &&
    !/凶宅|非自然|事故/.test(note) &&
    !/預售屋|分件登記|地上權|持分|傢俱|家具|稅費|仲介費/.test(note) &&
    area >= 30 && price >= 1000000;
}

export async function fetchSold(county, district = "") {
  const code = COUNTIES[county]?.[0];
  if (!code) throw new Error("PLVR unknown county " + county);
  const { buf, period } = await fetchPlvrZip();
  const csvBuf = extractZipEntry(buf, `${code}_lvr_land_a.csv`);
  if (!csvBuf) throw new Error("PLVR no file for " + county);
  const rows = parseCsv(csvBuf.toString("utf8"));
  const town = rows.filter(soldRowEligible).map((r) => {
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
  const ranked = [...sameDistrict, ...others].map((x) => ({ ...x }));
  // 優選先對全池評分（同區優先＋坪單價低）再截前 10
  const featured = ranked.filter((x) => x.pricePerPingWan > 0)
    .sort((a, b) => ((district && b.district === district) - (district && a.district === district)) ||
      a.pricePerPingWan - b.pricePerPingWan).slice(0, 2);
  const list = [...featured, ...ranked.filter((x) => !featured.includes(x))].slice(0, 10);
  for (const f of featured) {
    f.featured = true;
    f.featureReason = `坪單價 ${f.pricePerPingWan} 萬為本列較低` +
      (district && f.district === district ? "・就在你這區" : "");
  }
  return {
    list, period,
    auctionMarkedCount: town.filter((x) => x.auctionMarked).length,
    townCount: town.length,
  };
}

// ---------- 組合查詢（呼叫端用） ----------
export async function auctionReport(lat, lng) {
  const { county, district, countyApprox } = await reverseCounty(lat, lng);
  const withDeadline = (p) => Promise.race([p,
    new Promise((_, rej) => setTimeout(() => rej(new Error("auction deadline exceeded")), 25000))]);
  const [upR, soldR] = await Promise.allSettled([
    withDeadline(fetchUpcoming(county, district)), withDeadline(fetchSold(county, district))]);
  if (upR.status === "rejected") console.error("auction upcoming failed", upR.reason?.message);
  if (soldR.status === "rejected") console.error("auction sold failed", soldR.reason?.message);
  return {
    county, district, countyApprox: !!countyApprox,
    upcoming: upR.status === "fulfilled" ? upR.value : null,
    sold: soldR.status === "fulfilled" ? soldR.value : null,
    // 查詢失敗與查無分開：失敗時呼叫端不可呈現「0 間」
    upcomingError: upR.status === "rejected",
    soldError: soldR.status === "rejected",
  };
}
// 呼叫端文案輔助：失敗明示故障、成功但空才說查無
export function auctionStatusText(report) {
  const parts = [];
  if (report.upcomingError) parts.push("預計開拍查詢失敗（資料源暫時無法連線），不是沒有物件，請稍後再試");
  else if (!report.upcoming?.list?.length) parts.push("目前查無符合條件（2-4拍、點交、全部產權）的預計開拍物件");
  if (report.soldError) parts.push("近期成交參考查詢失敗（資料源暫時無法連線），請稍後再試");
  else if (!report.sold?.list?.length) parts.push("近期查無透天成交參考");
  return parts.join("；");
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
      t(`💰 底價 ${fmtWan(x.floorPrice)}`, { size: "xl", weight: "bold", color: "#D84315" }),
      t(`🔨 ${x.round}・${x.saleDate} 開標`, { size: "md", weight: "bold", color: "#555555" }),
      t(`📐 主建物 ${x.mainPing} 坪${x.housePing ? `・換算含公設 ${x.housePing} 坪・底價坪單價 ${x.pricePerPingWan} 萬` : ""}`,
        { size: "sm", weight: "bold", color: "#555555" }),
      t(`✅ ${x.handover}・全部產權${x.vacant ? "・公告標示空屋" : ""}`, { size: "sm", color: "#06C755" }),
      t(x.wholeBuilding ? "🏘️ 整棟推估（門牌無樓層，無法確認透天）" : `🏢 無法確認透天${x.notComparable ? "（" + x.notComparable + "）" : "（門牌有樓層）"}`,
        { size: "xs", color: "#888888" }),
      t(`${x.court} ${x.caseNo}・來源 ToEstate 整理司法院公告，以法院公告為準`, { size: "xs", color: "#888888" }),
    ], { label: "📄 看案件公告", uri: x.url })) } };
}

export function soldFlex(list) {
  return { type: "flex", altText: "近期透天成交參考（實價登錄）",
    contents: { type: "carousel", contents: list.map((x) => bubble(x.featured, [
      ...(x.featured ? [t(`⭐ 優選：${x.featureReason}`, { weight: "bold", size: "lg", color: "#F9A825" })] : []),
      t(`🏠 ${x.address}`, { weight: "bold", size: "md" }),
      t(`💰 ${fmtWan(x.price)}`, { size: "xl", weight: "bold", color: "#D84315" }),
      t(`📐 ${x.ping} 坪・坪單價 ${x.pricePerPingWan} 萬${x.floors ? "・" + x.floors : ""}`,
        { size: "sm", weight: "bold", color: "#555555" }),
      t(`📅 ${x.date} 成交・${x.district}・透天厝・備註未標親友/特殊關係`, { size: "sm", color: "#06C755" }),
      t(x.auctionMarked ? "🔨 備註有法拍/拍賣標記" : "ℹ️ 實價登錄未標法拍（非法拍成交證明）",
        { size: "xs", color: "#888888" }),
      ...(x.note ? [t(`備註${x.note.length > 60 ? "（節錄）" : ""}：${x.note.slice(0, 60)}`, { size: "xs", color: "#888888" })] : []),
    ], { label: "🧭 導航去看看", uri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(x.address)}` })) } };
}
