// 阿布吉生活助手「📈 股票優選」：台灣電子股半年觀察清單（非投資建議）
// 資料源（免費）：
//   TWSE OpenAPI（免金鑰）：最新價/量、本益比/殖利率/淨值比、月營收年增、累計財報毛利率
//   FinMind（免費額度 300 次/小時、註冊 token 600 次/小時；免費方案授權為非商業，
//     公開商業使用前須確認授權或升級；token 放 Netlify env FINMIND_TOKEN，有設才帶）：
//     日K（均線/RSI/量比）、三大法人、單季 EPS/毛利率趨勢、個股新聞 TaiwanStockNews
//   TWSE 重大訊息（t187ap04_L 官方公告）+ Google News RSS（新聞備援，只連標題原文）
//   TWSE 備援（FinMind 任一 dataset 失敗/空時自動補，2026-12-24 新增）：
//     三大法人 T86（全市場共用、近5交易日）+ 個股日線 STOCK_DAY（近3~4個月算均線/RSI/量比/波動）。
//     季 EPS/毛利率趨勢 TWSE 無直接對應，仍依賴 FinMind，查無就如實顯示查無，
//     不用累計 EPS 冒充季 EPS。備援填同一套欄位，評分公式與卡片介面不變。
// 流程：TWSE 批量初篩電子股 -> 取 18 檔候選 -> FinMind 補資料 -> 100 分評分排序取 10。
// 結果快取 3 小時（記憶體），避免每次點擊重打 API 耗額度；失敗回舊快取或明示錯誤，不編造數字。
const TWSE = "https://openapi.twse.com.tw/v1";
const FINMIND = "https://api.finmindtrade.com/api/v4/data";
const CACHE_TTL = 3 * 60 * 60 * 1000;
let cache = { at: 0, data: null };
let inflight = null;

export const STOCK_DISCLAIMER =
  "⚠️ 本清單為公開資料量化整理，僅供觀察學習，非投資建議、不保證獲利；買賣前請自行研究並評估風險。";
export const STOCK_BUDGET = 200000; // 使用者成本 20 萬，卡片換算約可買股數（零股）

const ELECTRONICS = new Set([
  "半導體業", "電腦及週邊設備業", "光電業", "通信網路業",
  "電子零組件業", "電子通路業", "資訊服務業", "其他電子業",
]);

const num = (v) => {
  const n = parseFloat(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rocDate = (s) => {
  const m = String(s || "").match(/^(\d{3})(\d{2})(\d{2})$/);
  return m ? `${Number(m[1]) + 1911}-${m[2]}-${m[3]}` : "";
};
const fmt = (n, d = 1) => (n == null || !Number.isFinite(n) ? "查無" : Number(n).toFixed(d));
const signed = (n, d = 1) => (n == null || !Number.isFinite(n) ? "查無" : `${n >= 0 ? "+" : ""}${Number(n).toFixed(d)}`);
const lots = (shares) => (shares == null ? "查無" : `${signed(shares / 1000, 0)}張`);

async function getJson(url, ms = 8000, headers = {}) {
  const r = await fetch(url, {
    headers: { "User-Agent": "abuji-line-bot", ...headers },
    signal: AbortSignal.timeout(ms),
  });
  if (!r.ok) throw new Error(`${url.split("/").slice(-1)[0]} HTTP ${r.status}`);
  return r.json();
}

function finmindUrl(dataset, code, startDate) {
  return `${FINMIND}?dataset=${dataset}&data_id=${code}&start_date=${startDate}`;
}
let finmindDownUntil = 0; // 403（IP 被擋）/429（超額）熔斷 10 分鐘：其餘候選直接走 TWSE 備援，不逐檔重打
async function finmind(dataset, code, startDate) {
  if (Date.now() < finmindDownUntil) throw new Error("FinMind circuit open");
  const token = (process.env.FINMIND_TOKEN || "").trim();
  let j;
  try {
    j = await getJson(finmindUrl(dataset, code, startDate), 8000,
      token ? { Authorization: `Bearer ${token}` } : {});
  } catch (e) {
    if (/HTTP (403|429)/.test(String(e?.message))) finmindDownUntil = Date.now() + 10 * 60e3;
    throw e;
  }
  if (!Array.isArray(j.data)) throw new Error(`FinMind ${dataset} no data`);
  return j.data;
}

// 有限並行，避免一次打爆免費額度/對方限速
async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try { out[idx] = await fn(items[idx]); } catch { out[idx] = null; }
    }
  }));
  return out;
}

const isoDaysAgo = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
const taipeiToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

// ---- TWSE 備援（FinMind 失效時）----
// 法人：T86 一次回全市場，5 個交易日共用同一批請求，不逐檔重抓；快取 1 小時
// （T86 盤後才發布，今日無資料屬正常，往回找最近 5 個有資料的交易日）。
let instCache = { at: 0, data: null };
let instInflight = null;
async function twseInst5() {
  if (instCache.data && Date.now() - instCache.at < 3600e3) return instCache.data;
  if (instInflight) return instInflight;
  instInflight = (async () => {
    const today = taipeiToday();
    const ymd = (offset) => {
      const d = new Date(Date.parse(today) - offset * 864e5);
      return d.toISOString().slice(0, 10).replace(/-/g, "");
    };
    const fetchDay = async (offset) => {
      try {
        const j = await getJson(
          `https://www.twse.com.tw/rwd/zh/fund/T86?date=${ymd(offset)}&selectType=ALLBUT0999&response=json`, 5000);
        return j.stat === "OK" && Array.isArray(j.data) && j.data.length
          ? { date: ymd(offset), fields: j.fields || [], rows: j.data } : null;
      } catch { return null; }
    };
    // 先平行抓近 8 個日曆日（通常含 5 個交易日），不足再往回補 4 天，上限回溯 12 天
    let days = (await pool([0, 1, 2, 3, 4, 5, 6, 7], 4, fetchDay)).filter(Boolean);
    if (days.length < 5) {
      days = days.concat((await pool([8, 9, 10, 11], 4, fetchDay)).filter(Boolean));
    }
    days = days.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
    if (!days.length) return null;
    const byCode = new Map();
    for (const day of days) {
      // 欄位位置以實際回應 fields 名稱為準，不寫死索引
      const idx = (name) => day.fields.findIndex((f) => String(f).includes(name));
      const iCode = idx("證券代號");
      const iForeign = idx("外陸資買賣超股數");
      const iForeignSelf = idx("外資自營商買賣超股數");
      const iTrust = idx("投信買賣超股數");
      const iDealer = day.fields.findIndex((f) => String(f) === "自營商買賣超股數");
      if ([iCode, iForeign, iTrust, iDealer].some((i) => i < 0)) continue;
      for (const row of day.rows) {
        const code = String(row[iCode] || "").trim();
        if (!code) continue;
        const cur = byCode.get(code) || { foreign: 0, trust: 0, dealer: 0 };
        cur.foreign += (num(row[iForeign]) || 0) + (iForeignSelf >= 0 ? num(row[iForeignSelf]) || 0 : 0);
        cur.trust += num(row[iTrust]) || 0;
        cur.dealer += num(row[iDealer]) || 0;
        byCode.set(code, cur);
      }
    }
    const data = {
      byCode,
      dates: days.map((d) => `${d.date.slice(0, 4)}-${d.date.slice(4, 6)}-${d.date.slice(6, 8)}`).sort(),
    };
    instCache = { at: Date.now(), data };
    return data;
  })();
  try { return await instInflight; } finally { instInflight = null; }
}

// 日K：STOCK_DAY 一次回一個月。先抓近 3 個月，不足 62 個交易日（月初常見）再補第 4 個月，
// 保證 MA60 算得出來。請求量取捨：只對 FinMind 日K 失敗的候選檔抓（全失效時 18 檔 × 3~4 支
// = 54~72 支），以全域並行上限 12 + 每支 5 秒 timeout 控制；結果快取 3 小時，
// 詳細卡重用不重抓。只抓最終 10 檔會讓 18→10 排名的技術/法人分用預設值、排名失真，故不採。
const dailyCache = new Map(); // code -> {at, rows:[{date,close,volume}]}
let twseDailyActive = 0;
const twseDailyQueue = [];
async function twseDailyFetch(url) {
  if (twseDailyActive >= 12) await new Promise((r) => twseDailyQueue.push(r));
  twseDailyActive++;
  try { return await getJson(url, 5000); }
  finally {
    twseDailyActive--;
    twseDailyQueue.shift()?.();
  }
}
async function twseDaily(code) {
  const hit = dailyCache.get(code);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.rows;
  const now = new Date(Date.now() + 8 * 3600e3);
  const monthParam = (back) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}01`;
  };
  const fetchMonth = async (back) => {
    try {
      const j = await twseDailyFetch(
        `https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=${monthParam(back)}&stockNo=${code}&response=json`);
      if (j.stat !== "OK" || !Array.isArray(j.data)) return [];
      const iDate = (j.fields || []).findIndex((f) => String(f).includes("日期"));
      const iVol = (j.fields || []).findIndex((f) => String(f).includes("成交股數"));
      const iClose = (j.fields || []).findIndex((f) => String(f).includes("收盤價"));
      if ([iDate, iVol, iClose].some((i) => i < 0)) return [];
      return j.data.map((row) => {
        const m = String(row[iDate] || "").match(/^(\d+)\/(\d+)\/(\d+)$/);
        const close = num(row[iClose]);
        if (!m || !close) return null; // 停牌/無成交日收盤為 --，跳過不補假價
        return {
          date: `${Number(m[1]) + 1911}-${m[2]}-${m[3]}`,
          close,
          volume: num(row[iVol]) || 0,
        };
      }).filter(Boolean);
    } catch { return []; }
  };
  let rows = (await Promise.all([0, 1, 2].map(fetchMonth))).flat();
  if (rows.length < 62) rows = rows.concat(await fetchMonth(3));
  rows = rows.sort((a, b) => a.date.localeCompare(b.date));
  if (rows.length) dailyCache.set(code, { at: Date.now(), rows });
  return rows;
}

function sma(values, n) {
  if (values.length < n) return null;
  return values.slice(-n).reduce((a, b) => a + b, 0) / n;
}
function rsi14(closes) {
  if (closes.length < 15) return null;
  let gain = 0, loss = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

// 初篩評分（只用 TWSE 批量資料）：營收動能 + 毛利率 + 估值 + 流動性
function preScore(s) {
  let score = 0;
  score += clamp((s.revYoY ?? -20) / 2, -10, 25);              // 月營收年增
  score += clamp((s.revCumYoY ?? -20) / 3, -7, 15);            // 累計營收年增
  score += clamp(((s.grossMargin ?? 0) - 15) / 2, -5, 15);     // 毛利率水準
  score += s.pe ? clamp(18 - Math.abs(s.pe - 18) * 0.6, -5, 18) : -5; // 本益比合理區間
  score += clamp(Math.log10(Math.max(s.tradeValue, 1)) - 7, 0, 12);   // 成交值流動性
  score += (s.epsCum ?? 0) > 0 ? 8 : -15;                       // 累計 EPS 為正
  return score;
}

// includeCode：用戶自選/單檔詳細指定代號時繞過優選初篩門檻（例 2454 本益比60>50 仍可追蹤），優選清單不傳此參數、篩選不變
async function fetchUniverse(includeCode = null) {
  const [prices, values, revenues, incomes] = await Promise.all([
    getJson(`${TWSE}/exchangeReport/STOCK_DAY_ALL`),
    getJson(`${TWSE}/exchangeReport/BWIBBU_ALL`),
    getJson(`${TWSE}/opendata/t187ap05_L`),
    getJson(`${TWSE}/opendata/t187ap06_L_ci`),
  ]);
  const byCode = (rows, key) => new Map(rows.map((r) => [String(r[key]), r]));
  const priceMap = byCode(prices, "Code");
  const valueMap = byCode(values, "Code");
  const incomeMap = byCode(incomes, "公司代號");
  const list = [];
  for (const rev of revenues) {
    const industry = String(rev["產業別"] || "").trim();
    const code = String(rev["公司代號"]);
    const isRequested = includeCode && code === String(includeCode);
    if (!ELECTRONICS.has(industry) && !isRequested) continue;
    const p = priceMap.get(code), v = valueMap.get(code), inc = incomeMap.get(code);
    if (!p || (!v && !isRequested)) continue;
    const close = num(p.ClosingPrice), tradeValue = num(p.TradeValue) || 0;
    const pe = num(v?.PEratio);
    const revYoY = num(rev["營業收入-去年同月增減(%)"]);
    const revCumYoY = num(rev["累計營業收入-前期比較增減(%)"]);
    const incRev = num(inc?.["營業收入"]), incGross = num(inc?.["營業毛利（毛損）淨額"]);
    const grossMargin = incRev && incGross != null ? (incGross / incRev) * 100 : null;
    const epsCum = num(inc?.["基本每股盈餘（元）"]);
    // 基本門檻（僅優選初篩）：有價、有量、獲利為正、營收未大幅衰退、估值未失控
    // 自選指定代號只要求有收盤價，其餘數據如實呈現並在風險卡標示（例本益比偏高）
    if (!close) continue;
    if (!isRequested) {
      if (tradeValue < 5e7 || !pe || pe < 4 || pe > 50) continue;
      if ((epsCum ?? 0) <= 0 || (revYoY ?? -99) < -15 || (grossMargin ?? 0) < 12) continue;
    }
    list.push({
      code, name: String(p.Name || rev["公司名稱"] || code).trim(), industry,
      date: rocDate(p.Date), close, change: num(p.Change),
      volume: num(p.TradeVolume) || 0, tradeValue,
      pe, pb: num(v?.PBratio), yieldPct: num(v?.DividendYield),
      revYoY, revCumYoY, revMonth: String(rev["資料年月"] || ""),
      grossMargin, epsCum,
      finPeriod: inc ? `${Number(inc["年度"]) + 1911}Q${inc["季別"]}累計` : "",
    });
  }
  // 產業本益比中位數（估值相對比較）
  const peByIndustry = new Map();
  for (const s of list) {
    if (!peByIndustry.has(s.industry)) peByIndustry.set(s.industry, []);
    if (s.pe) peByIndustry.get(s.industry).push(s.pe);
  }
  for (const s of list) {
    const arr = peByIndustry.get(s.industry).sort((a, b) => a - b);
    s.industryPeMedian = arr.length ? arr[Math.floor(arr.length / 2)] : null;
    s.pre = preScore(s);
  }
  return list.sort((a, b) => b.pre - a.pre);
}

async function enrich(s) {
  let [priceRows, finRows, instRows] = await Promise.all([
    finmind("TaiwanStockPrice", s.code, isoDaysAgo(150)).catch(() => null),
    finmind("TaiwanStockFinancialStatements", s.code, isoDaysAgo(800)).catch(() => null),
    finmind("TaiwanStockInstitutionalInvestorsBuySell", s.code, isoDaysAgo(21)).catch(() => null),
  ]);
  const out = { ...s };
  // 資料來源與缺漏（失效可見性）：enriched = 技術+法人+季財報三類都齊全才 true；
  // 任一類查無就列入 missing，卡片開頭明示、評分該面向以中性分計，不假裝完整。
  out.sources = { price: null, inst: null, fin: null };
  if (!priceRows || priceRows.length < 20) {
    // FinMind 日K 不完整（<20 筆算不出 MA20）視同缺漏，走 TWSE 備援；備援更少才保留原資料
    const finmindRows = priceRows;
    priceRows = null;
    // 截到初篩收盤日，避免日線已更新到更新一日、均線與卡片收盤價對不齊
    const daily = (await twseDaily(s.code).catch(() => []))
      .filter((r) => !s.date || r.date <= s.date);
    if (daily.length >= 20 || (daily.length && daily.length > (finmindRows?.length || 0))) {
      priceRows = daily.map((r) => ({ date: r.date, close: r.close, Trading_Volume: r.volume }));
      out.sources.price = "TWSE";
    } else if (finmindRows?.length) {
      priceRows = finmindRows; out.sources.price = "FinMind";
      out.priceIncomplete = true; // <20 筆：技術面標缺漏，不呈現假均線
    }
  } else out.sources.price = "FinMind";
  if (priceRows?.length) {
    const rows = [...priceRows].sort((a, b) => a.date.localeCompare(b.date));
    const closes = rows.map((r) => Number(r.close)).filter(Number.isFinite);
    const vols = rows.map((r) => Number(r.Trading_Volume) || 0);
    out.ma20 = sma(closes, 20); out.ma60 = sma(closes, 60);
    out.rsi = rsi14(closes);
    const v5 = sma(vols, 5), v20 = sma(vols, 20);
    out.volumeRatio = v5 && v20 ? v5 / v20 : null;
    const rets = closes.slice(-61).slice(1).map((c, i, a) => (c - closes[closes.length - a.length - 1 + i]) / closes[closes.length - a.length - 1 + i] * 100);
    const mean = rets.reduce((a, b) => a + b, 0) / Math.max(rets.length, 1);
    out.volatility = rets.length > 20 ? Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length) : null;
    out.avgVolume20 = v20;
    out.priceDate = rows[rows.length - 1].date;
  }
  if (finRows?.length) {
    out.sources.fin = "FinMind"; // 季EPS/毛利率趨勢無 TWSE 備援，查無就留空如實顯示
    const byDate = new Map();
    for (const r of finRows) {
      if (!byDate.has(r.date)) byDate.set(r.date, {});
      byDate.get(r.date)[r.type] = Number(r.value);
    }
    const dates = [...byDate.keys()].sort();
    const latest = dates[dates.length - 1];
    const cur = byDate.get(latest);
    // 去年同季：往前 4 季
    const prev = byDate.get(dates[dates.length - 5]) || {};
    out.epsQuarter = cur.EPS ?? null;
    out.epsQuarterYoY = cur.EPS != null && prev.EPS > 0 ? ((cur.EPS - prev.EPS) / prev.EPS) * 100 : null;
    out.grossMarginQ = cur.Revenue && cur.GrossProfit != null ? (cur.GrossProfit / cur.Revenue) * 100 : null;
    const gmPrev = prev.Revenue && prev.GrossProfit != null ? (prev.GrossProfit / prev.Revenue) * 100 : null;
    out.grossMarginDelta = out.grossMarginQ != null && gmPrev != null ? out.grossMarginQ - gmPrev : null;
    out.opMarginQ = cur.Revenue && cur.OperatingIncome != null ? (cur.OperatingIncome / cur.Revenue) * 100 : null;
    out.finQuarter = latest;
  }
  if (instRows?.length) {
    out.sources.inst = "FinMind";
    const dates = [...new Set(instRows.map((r) => r.date))].sort().slice(-5);
    const sum = { foreign: 0, trust: 0, dealer: 0 };
    for (const r of instRows) {
      if (!dates.includes(r.date)) continue;
      const net = (Number(r.buy) || 0) - (Number(r.sell) || 0);
      if (r.name === "Foreign_Investor" || r.name === "Foreign_Dealer_Self") sum.foreign += net;
      else if (r.name === "Investment_Trust") sum.trust += net;
      else if (r.name.startsWith("Dealer")) sum.dealer += net;
    }
    const recognized = instRows.some((r) => dates.includes(r.date) &&
      (r.name === "Foreign_Investor" || r.name === "Foreign_Dealer_Self" ||
       r.name === "Investment_Trust" || String(r.name || "").startsWith("Dealer")));
    if (recognized) {
      out.inst5 = sum;
      out.inst5Total = sum.foreign + sum.trust + sum.dealer;
      out.instDays = dates.length;
      out.instDates = dates;
    } else {
      out.sources.inst = null; // 法人列名稱不認得：標缺漏走 TWSE 備援，不呈現 +0 張
    }
  }
  return finalizeDataStatus(out);
}

// 依目前欄位重算缺漏狀態（法人備援補完後也要再跑一次）
function finalizeDataStatus(out) {
  out.missing = [];
  if (out.ma20 == null) out.missing.push("技術");
  if (out.inst5Total == null) out.missing.push("法人");
  if (out.epsQuarter == null) out.missing.push("季EPS");
  out.enriched = out.missing.length === 0;
  return out;
}

// 法人備援：清單中任一檔 FinMind 法人缺漏時，抓一次 T86 全市場共用補齊（不逐檔重抓）
async function applyInstFallback(list) {
  if (!list.some((s) => s && s.inst5Total == null)) return list;
  const twse = await twseInst5().catch(() => null);
  if (!twse) return list;
  for (const s of list) {
    if (!s || s.inst5Total != null) continue;
    const sum = twse.byCode.get(s.code);
    if (!sum) continue;
    s.inst5 = sum;
    s.inst5Total = sum.foreign + sum.trust + sum.dealer;
    s.instDays = twse.dates.length;
    s.instDates = twse.dates;
    s.sources = { ...(s.sources || {}), inst: "TWSE" };
    finalizeDataStatus(s);
  }
  return list;
}

// 100 分評分：營收25 + EPS/毛利25 + 法人20 + 技術15 + 估值15（缺資料給中性分並在卡片標示查無）
export function scoreStock(s) {
  const parts = {};
  const soft = (v) => Math.sign(v || 0) * Math.sqrt(Math.abs(v || 0));
  parts.revenue = clamp(10 + soft(s.revYoY) * 1.1 + soft(s.revCumYoY) * 0.5, 0, 25);
  const epsPart = s.epsQuarterYoY == null ? 6 : clamp(6 + soft(s.epsQuarterYoY) * 0.55, 0, 13);
  const gmPart = clamp(((s.grossMarginQ ?? s.grossMargin ?? 20) - 15) * 0.25, 0, 7)
    + (s.grossMarginDelta == null ? 2 : clamp(2.5 + s.grossMarginDelta * 0.5, 0, 5));
  parts.profit = clamp(epsPart + gmPart, 0, 25);
  if (s.inst5Total != null && s.avgVolume20) {
    const ratio = s.inst5Total / (s.avgVolume20 * 5); // 近5日法人淨買佔成交量比
    parts.institutional = clamp(10 + ratio * 60, 0, 20);
  } else parts.institutional = 10;
  let tech = 7;
  if (s.ma20) tech += s.close >= s.ma20 ? 3 : -3;
  if (s.ma60) tech += s.close >= s.ma60 ? 3 : -3;
  if (s.rsi != null) tech += s.rsi >= 45 && s.rsi <= 68 ? 2 : s.rsi > 78 ? -3 : s.rsi < 32 ? -2 : 0;
  if (s.volumeRatio != null) tech += s.volumeRatio >= 1.1 && s.volumeRatio <= 2.2 ? 1 : s.volumeRatio > 3 ? -1 : 0;
  if ((s.volatility ?? 0) > 3.5) tech -= 2; else if ((s.volatility ?? 0) > 2.8) tech -= 1; // 長抱半年扣高波動
  parts.technical = clamp(tech, 0, 15);
  const rel = s.industryPeMedian ? s.pe / s.industryPeMedian : 1;
  parts.valuation = s.pe ? clamp(15 - Math.max(0, rel - 0.8) * 12 - Math.max(0, s.pe - 30) * 0.3 - Math.max(0, 7 - s.pe) * 1.2, 0, 15) : 7; // 本益比過低常是景氣高峰獲利，扣分；查無給中性分
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { total: Math.round(total * 10) / 10, parts };
}

export function momentumText(s) {
  const bits = [];
  if (s.revYoY != null) bits.push(s.revYoY >= 0 ? `月營收年增${fmt(s.revYoY, 0)}%` : `月營收年減${fmt(Math.abs(s.revYoY), 0)}%`);
  if (s.epsQuarterYoY != null && Math.abs(s.epsQuarterYoY) >= 20)
    bits.push(s.epsQuarterYoY > 0 ? `季EPS年增${fmt(s.epsQuarterYoY, 0)}%` : `季EPS年減${fmt(Math.abs(s.epsQuarterYoY), 0)}%`);
  if (s.inst5Total != null && s.inst5Total !== 0)
    bits.push(s.inst5Total > 0 ? "法人近5日買超" : "法人近5日賣超");
  if (s.ma20 && s.ma60) bits.push(s.ma20 > s.ma60 ? "均線多頭排列" : "均線空頭排列");
  if (!bits.length) return "動能資料不足，待新數據確認（不推測正負）";
  const negative = (s.revYoY ?? 0) < 0 || (s.epsQuarterYoY ?? 0) < 0 || (s.inst5Total ?? 0) < 0;
  return bits.join("、") + (negative ? "；含負面訊號，留意轉弱" : "");
}
function riskText(s) {
  const bits = [];
  if ((s.rsi ?? 0) > 75) bits.push(`RSI ${fmt(s.rsi, 0)} 偏熱、追高風險`);
  if ((s.pe ?? 0) > 32) bits.push(`本益比 ${fmt(s.pe)} 倍偏高、評價修正風險`);
  if ((s.inst5Total ?? 0) < 0) bits.push("法人近5日賣超");
  if ((s.grossMarginDelta ?? 0) < -1) bits.push("毛利率較去年同季下滑");
  if ((s.revYoY ?? 0) < 0) bits.push("月營收年增轉負");
  if (s.missing?.length) bits.push(`${s.missing.join("、")}資料暫時查無，評分該面向以中性分計、可信度較低`);
  else if (!s.enriched) bits.push("部分資料查無、評分可信度較低");
  return bits.length ? bits.join("；") : "景氣/訂單變化、法人調節與大盤波動";
}

export function decorate(s) {
  const { total, parts } = scoreStock(s);
  const buyHigh = s.ma20 ? Math.min(s.close, s.ma20 * 1.02) : s.close;
  const buyLow = Math.min(buyHigh * 0.97, s.ma20 ? s.ma20 * 0.98 : s.close * 0.95);
  // 已跌破 MA60 時退出參考改以現價 -12% 計，避免出現高於現價的停損價
  let stop = s.ma60 && s.ma60 * 0.97 < s.close ? Math.max(s.ma60 * 0.97, s.close * 0.88) : s.close * 0.88;
  stop = Math.min(stop, buyLow * 0.96); // 停損須低於觀察買進區
  return {
    ...s, score: total, parts,
    buyZone: [Math.round(buyLow * 10) / 10, Math.round(buyHigh * 10) / 10],
    buyNote: buyHigh < s.close * 0.95 ? "（回檔觀察，現價偏高）" : "",
    stop: Math.round(stop * 10) / 10,
    sharesForBudget: Math.floor(STOCK_BUDGET / s.close),
    momentum: momentumText(s), risk: riskText(s),
  };
}

export async function fetchStockTop10() {
  if (cache.data && Date.now() - cache.at < CACHE_TTL) return cache.data;
  if (inflight) return inflight;
  inflight = (async () => {
    const universe = await fetchUniverse();
    if (universe.length < 10) throw new Error("電子股候選不足10檔");
    const candidates = universe.slice(0, 18);
    const deadline = new Promise((r) => setTimeout(() => r("timeout"), 25000));
    const enrichedRaw = await Promise.race([pool(candidates, 6, enrich), deadline]);
    const enriched = enrichedRaw === "timeout" ? candidates.map(() => null) : enrichedRaw;
    await applyInstFallback(enriched.filter(Boolean));
    const list = enriched.map((s, i) => decorate(s || {
      ...candidates[i], missing: ["技術", "法人", "季EPS"], enriched: false,
      sources: { price: null, inst: null, fin: null },
    }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map((s, i) => ({ ...s, rank: i + 1, pick: i < 2 }));
    const data = {
      date: list[0]?.date || list[0]?.priceDate || "", // 以 TWSE 收盤日為準，避免與價格日期不一致
      universeCount: universe.length,
      // 整批缺漏彙總（任一檔缺該類就列）：供開頭/卡片明示，不藏在風險行
      dataWarnings: [...new Set(list.flatMap((s) => s.missing || []))],
      partial: enrichedRaw === "timeout",
      cachedAt: new Date().toISOString(),
      list,
    };
    cache = { at: Date.now(), data };
    return data;
  })();
  try { return await inflight; }
  catch (e) {
    if (cache.data) return { ...cache.data, stale: true }; // 舊快取明示新鮮度，不裝新資料
    throw e;
  } finally { inflight = null; }
}

// ---- 相關新聞（免費）：FinMind TaiwanStockNews 近2日 + TWSE 重大訊息官方公告，
// 兩者皆無時備援 Google News RSS。只呈現標題/來源/日期並連回原文，不轉載內文；
// 新聞失敗不擋詳細卡（回空陣列，卡片明示查無），快取1小時避免耗免費額度。
const newsCache = new Map(); // code -> {at, items}
let announceCache = { at: 0, rows: null };
const taipeiDate = (offsetDays = 0) =>
  new Date(Date.now() + 8 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10);

async function fetchAnnouncements(code) {
  if (!announceCache.rows || Date.now() - announceCache.at > 3600e3) {
    const rows = await getJson(`${TWSE}/opendata/t187ap04_L`, 6000);
    announceCache = { at: Date.now(), rows: Array.isArray(rows) ? rows : [] };
  }
  return announceCache.rows
    .filter((r) => String(r["公司代號"]) === String(code))
    .map((r) => ({
      title: `【重大訊息】${String(r["主旨 "] || r["主旨"] || "").replace(/\s+/g, " ").trim()}`,
      link: "https://mops.twse.com.tw/mops/web/t05st01",
      source: "公開資訊觀測站",
      date: rocDate(r["發言日期"]),
      official: true,
    }))
    .filter((n) => n.title.length > 6);
}

async function fetchFinmindNews(code) {
  const days = [taipeiDate(0), taipeiDate(-1)];
  const batches = await Promise.all(days.map((d) =>
    finmind("TaiwanStockNews", code, d).catch(() => [])));
  // finmind() 只帶 start_date；新聞資料集單次只回一天，正好逐日抓
  return batches.flat().map((r) => ({
    title: String(r.title || "").replace(/\s+/g, " ").trim(),
    link: String(r.link || "").trim(),
    source: String(r.source || "FinMind").trim(),
    date: String(r.date || "").slice(0, 10),
  })).filter((n) => n.title && /^https?:\/\//.test(n.link));
}

const xmlText = (s) => String(s || "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();

async function fetchGoogleNews(name, code) {
  const q = encodeURIComponent(`${name} ${code} when:14d`);
  const r = await fetch(
    `https://news.google.com/rss/search?q=${q}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`,
    { headers: { "User-Agent": "Mozilla/5.0 abuji-line-bot" }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`GoogleNews HTTP ${r.status}`);
  const xml = await r.text();
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const body = m[1];
    const title = xmlText(body.match(/<title>([\s\S]*?)<\/title>/)?.[1]);
    const link = xmlText(body.match(/<link>([\s\S]*?)<\/link>/)?.[1]);
    const source = xmlText(body.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1]) || "Google新聞";
    const pub = body.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1];
    const date = pub ? new Date(pub).toISOString().slice(0, 10) : "";
    if (title && /^https?:\/\//.test(link)) items.push({ title, link, source, date });
    if (items.length >= 30) break;
  }
  return items;
}

export async function fetchStockNews(code, name) {
  const hit = newsCache.get(String(code));
  if (hit && Date.now() - hit.at < 3600e3) return hit.items;
  const [announce, fin] = await Promise.all([
    fetchAnnouncements(code).catch(() => []),
    fetchFinmindNews(code).catch(() => []),
  ]);
  let items = [...announce, ...fin];
  if (items.length < 3) {
    const google = await fetchGoogleNews(name, code).catch(() => []);
    items = [...items, ...google];
  }
  const seen = new Set();
  items = items
    .filter((n) => { const k = n.title.split(" - ")[0].slice(0, 40); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (b.official ? 1 : 0) - (a.official ? 1 : 0) || String(b.date).localeCompare(String(a.date)))
    .slice(0, 24);
  newsCache.set(String(code), { at: Date.now(), items });
  return items;
}

// 單一個股詳細：先用優選快取，舊卡/追蹤股不在今日10檔時即時補抓同一套資料評分；
// 同步抓相關新聞（失敗回空陣列，不擋卡片）
export async function fetchStockDetail(code) {
  const top = await fetchStockTop10().catch(() => null);
  const hit = top?.list.find((s) => s.code === String(code));
  if (hit) return { stock: hit, date: top.date, news: await fetchStockNews(code, hit.name).catch(() => []) };
  const universe = await fetchUniverse(String(code));
  const base = universe.find((s) => s.code === String(code));
  if (!base) return null;
  const [enriched, news] = await Promise.all([
    enrich(base).catch(() => base),
    fetchStockNews(code, base.name).catch(() => []),
  ]);
  await applyInstFallback([enriched]);
  return { stock: decorate(enriched), date: base.date, news };
}

// 追蹤清單現價（TWSE 批量，只查一次）
export async function fetchCurrentPrices(codes) {
  const rows = await getJson(`${TWSE}/exchangeReport/STOCK_DAY_ALL`);
  const map = new Map(rows.map((r) => [String(r.Code), r]));
  const out = {};
  for (const code of codes) {
    const r = map.get(String(code));
    if (r) out[code] = { name: String(r.Name || code).trim(), close: num(r.ClosingPrice), date: rocDate(r.Date) };
  }
  return out;
}

const text = (t, opts = {}) => ({ type: "text", text: t, wrap: true, ...opts });

// 綜合評分大字徽章：貼在標題右邊，一眼看到、不可忽視（簡卡與詳細每張共用）
const scoreBadge = (s) => ({
  type: "box", layout: "vertical", flex: 0, spacing: "none",
  backgroundColor: "#FFF8E1", borderColor: "#FFCC80", borderWidth: "1px",
  cornerRadius: "lg", paddingAll: "8px", paddingStart: "12px", paddingEnd: "12px",
  contents: [
    text("綜合評分", { size: "xxs", weight: "bold", color: "#E65100", align: "center" }),
    text(`${fmt(s.score)}分`, { size: "xxl", weight: "bold", color: "#D84315", align: "center" }),
  ],
});
const titleRow = (title, s, titleSize = "xl") => ({
  type: "box", layout: "horizontal", spacing: "md", alignItems: "center", margin: "sm",
  contents: [
    text(title, { weight: "bold", size: titleSize, flex: 1 }),
    scoreBadge(s),
  ],
});

// 整體美感：仿評分徽章的柔和底色＋淡邊框＋大圓角，關鍵數字一律大字，
// 一般判讀收進色塊分區，避免整卡都是同大小文字、重點被淹沒。
const THEMES = {
  orange: { bg: "#FFF3E0", border: "#FFCC80", label: "#E65100", value: "#D84315" },
  purple: { bg: "#F3E5F5", border: "#CE93D8", label: "#6A1B9A", value: "#6A1B9A" },
  blue: { bg: "#E3F2FD", border: "#90CAF9", label: "#1565C0", value: "#0D47A1" },
  green: { bg: "#E8F5E9", border: "#A5D6A7", label: "#2E7D32", value: "#1B5E20" },
  red: { bg: "#FFEBEE", border: "#EF9A9A", label: "#C62828", value: "#B71C1C" },
  gray: { bg: "#F5F5F5", border: "#E0E0E0", label: "#616161", value: "#212121" },
  gold: { bg: "#FFF8E1", border: "#FFE082", label: "#B8860B", value: "#8D6E00" },
};
// 單一關鍵數字徽章：小標籤＋大字數值（＋可選小字補充），可並排兩個
const metricBadge = (label, value, theme = THEMES.orange, { valueSize = "xl", sub = null, flex = 1 } = {}) => ({
  type: "box", layout: "vertical", flex, spacing: "none",
  backgroundColor: theme.bg, borderColor: theme.border, borderWidth: "1px",
  cornerRadius: "lg", paddingAll: "10px", paddingStart: "12px", paddingEnd: "12px",
  contents: [
    text(label, { size: "xxs", weight: "bold", color: theme.label, align: "center" }),
    text(value, { size: valueSize, weight: "bold", color: theme.value, align: "center" }),
    ...(sub ? [text(sub, { size: "xxs", color: "#757575", align: "center" })] : []),
  ],
});
const metricRow = (...badges) => ({
  type: "box", layout: "horizontal", spacing: "sm", margin: "sm", contents: badges,
});
// 色塊資訊列：粗體小標籤在上、內容在下，用底色把每一面向切開
const infoPanel = (label, body, theme = THEMES.gray, { bodyColor = "#212121", bodySize = "sm", bodyWeight = null } = {}) => ({
  type: "box", layout: "vertical", spacing: "xs", margin: "sm",
  backgroundColor: theme.bg, borderColor: theme.border, borderWidth: "1px",
  cornerRadius: "lg", paddingAll: "10px", paddingStart: "12px", paddingEnd: "12px",
  contents: [
    text(label, { size: "xs", weight: "bold", color: theme.label }),
    text(body, { size: bodySize, color: bodyColor, ...(bodyWeight ? { weight: bodyWeight } : {}) }),
  ],
});
// 價格列：收盤價大徽章＋20萬可買股數徽章並排（簡卡與詳細總覽共用）
const priceRow = (s) => metricRow(
  metricBadge("💰 收盤價", `${fmt(s.close, s.close >= 100 ? 0 : 1)} 元`, THEMES.orange, { valueSize: "xxl", sub: s.date ? `${s.date} 收盤` : null }),
  metricBadge("20萬約可買", `${s.sharesForBudget.toLocaleString("zh-TW")} 股`, THEMES.gray, { valueSize: "xl", sub: "零股換算" }),
);
// 觀察買進區：紫色大徽章，簡卡第二重點、不可忽視
const buyZonePanel = (s) => ({
  type: "box", layout: "vertical", spacing: "none", margin: "sm",
  backgroundColor: THEMES.purple.bg, borderColor: THEMES.purple.border, borderWidth: "1px",
  cornerRadius: "lg", paddingAll: "10px", paddingStart: "12px", paddingEnd: "12px",
  contents: [
    text("🎯 觀察買進區", { size: "xs", weight: "bold", color: THEMES.purple.label, align: "center" }),
    text(`${fmt(s.buyZone[0], 1)}–${fmt(s.buyZone[1], 1)} 元`, { size: "xl", weight: "bold", color: THEMES.purple.value, align: "center" }),
    ...(s.buyNote ? [text(s.buyNote.replace(/^[（(]|[）)]$/g, ""), { size: "xxs", color: "#757575", align: "center" })] : []),
  ],
});
// 資料暫缺警示：放卡片開頭明示哪類查無、評分非完整，不只藏在風險行
const missingPanel = (s) => infoPanel(
  "⚠️ 資料暫缺",
  `${(s.missing || []).join("、")}資料暫時查無，評分該面向以中性分計、非完整評分，排名僅供參考。`,
  THEMES.red, { bodyColor: "#B71C1C", bodyWeight: "bold" },
);
// 追蹤以來效益：漲紅跌綠柔和底色面板
const sincePanel = (since, startPrice, startDate) => infoPanel(
  "📌 追蹤以來",
  `${signed(since)}%（起點 ${fmt(startPrice, 1)} 元・${startDate}）`,
  since >= 0 ? THEMES.red : THEMES.green,
  { bodySize: "md", bodyWeight: "bold", bodyColor: since >= 0 ? "#C62828" : "#2E7D32" },
);

export function stockFlex(data, watch = {}) {
  return {
    type: "flex",
    altText: "📈 股票優選10檔（電子股半年觀察，非投資建議）",
    contents: {
      type: "carousel",
      contents: data.list.map((s) => {
        const w = watch[s.code];
        const since = w && w.startPrice ? ((s.close - w.startPrice) / w.startPrice) * 100 : null;
        return {
          type: "bubble",
          ...(s.pick ? { styles: { body: { backgroundColor: "#FFF8E1" }, footer: { backgroundColor: "#FFF3C4" } } } : { styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } } }),
          body: { type: "box", layout: "vertical", spacing: "sm", contents: [
            text(s.pick ? `🏆 優選第 ${s.rank} 名` : `第 ${s.rank} 名`,
              { size: "sm", weight: "bold", color: s.pick ? "#B8860B" : "#555555" }),
            titleRow(`${s.name} ${s.code}`, s),
            text(`${s.industry}・${data.date} 收盤${data.stale ? "（舊資料，來源暫時失敗）" : ""}`, { size: "xs", color: data.stale ? "#B71C1C" : "#888888" }),
            ...(data.dataWarnings?.length && s.rank === 1
              ? [infoPanel("⚠️ 本批資料提醒", `${data.dataWarnings.join("、")}部分查無，相關評分以中性分計、排名僅供參考。`, THEMES.red, { bodyColor: "#B71C1C" })] : []),
            ...(s.missing?.length ? [missingPanel(s)] : []),
            priceRow(s),
            ...(since != null ? [sincePanel(since, w.startPrice, w.startDate)] : []),
            // 平常只看關鍵數據，細節點「詳細分析」展開單股10張輪播；
            // 獲利/法人數字徽章化並排，動能色塊、買進區紫色大徽章
            metricRow(
              metricBadge("🧾 季EPS年增", `${signed(s.epsQuarterYoY, 0)}%`, THEMES.green,
                { sub: `季EPS ${fmt(s.epsQuarter, 2)} 元・毛利率 ${fmt(s.grossMarginQ ?? s.grossMargin)}%` }),
              metricBadge(`🏦 法人近${s.instDays || 5}日`, lots(s.inst5Total),
                (s.inst5Total ?? 0) >= 0 ? THEMES.red : THEMES.green,
                { sub: `外資 ${lots(s.inst5?.foreign)}・投信 ${lots(s.inst5?.trust)}` }),
            ),
            infoPanel("🚀 半年動能", s.momentum, THEMES.green, { bodyColor: "#2E7D32" }),
            buyZonePanel(s),
          ] },
          footer: { type: "box", layout: "vertical", spacing: "sm", contents: [
            { type: "button", style: "primary", color: "#D84315",
              action: { type: "postback", label: "🔍 詳細分析（10張）",
                data: `stock:detail:${s.code}`,
                displayText: `詳細分析 ${s.name} ${s.code}` } },
            { type: "button", style: "secondary",
              action: { type: "postback", label: w ? "📌 已追蹤中" : "📌 追蹤這檔",
                data: `stock:track:${s.code}:${s.close}:${data.date}:${encodeURIComponent(s.name)}`,
                displayText: `追蹤 ${s.name} ${s.code}` } },
          ] },
        };
      }),
    },
  };
}

// 單一個股詳細分析：10張輪播卡各寫一項細節判讀 + 該面向相關新聞（標題連回原文）
const NEWS_KEYS = [
  [], // 1 總覽：最新新聞
  ["營收", "業績", "訂單", "出貨", "接單", "銷售"],
  ["EPS", "獲利", "盈餘", "財報", "損益", "淨利", "賺"],
  ["毛利", "毛利率", "成本", "漲價", "降價", "報價"],
  ["外資", "投信", "法人", "買超", "賣超", "籌碼"],
  ["股價", "漲停", "跌停", "大漲", "大跌", "新高", "新低", "盤中", "收盤"],
  ["目標價", "評等", "本益比", "估值", "調升", "調降", "殖利率", "股利"],
  ["展望", "成長", "擴產", "新廠", "AI", "需求", "法說", "動能", "量產"],
  ["風險", "衰退", "虧損", "下修", "警示", "資安", "訴訟", "停工", "關稅", "庫存"],
  ["買進", "加碼", "布局", "低接", "逢低", "支撐"],
];
export function stockDetailFlex(s, date, watchEntry = null, news = []) {
  const since = watchEntry?.startPrice ? ((s.close - watchEntry.startPrice) / watchEntry.startPrice) * 100 : null;
  const head = (n, title) => [
    text(`${s.name} ${s.code}・詳細 ${n}/10`, { size: "xs", color: "#888888" }),
    titleRow(title, s),
    { type: "separator", margin: "md" },
  ];
  // 新聞分配（兩階段，10張不重複）：先把各面向關鍵字命中的新聞保留給對應卡（每卡2則），
  // 總覽卡拿最新剩餘，仍空的卡補最新未用1則
  const assignments = Array.from({ length: 11 }, () => []);
  const usedNews = new Set();
  for (let n = 2; n <= 10; n++) {
    const keys = NEWS_KEYS[n - 1] || [];
    for (const x of news) {
      if (assignments[n].length >= 2) break;
      if (!usedNews.has(x) && keys.some((k) => x.title.includes(k))) {
        assignments[n].push(x); usedNews.add(x);
      }
    }
  }
  for (const x of news) {
    if (assignments[1].length >= 2) break;
    if (!usedNews.has(x)) { assignments[1].push(x); usedNews.add(x); }
  }
  for (let n = 2; n <= 10; n++) {
    if (assignments[n].length) continue;
    const x = news.find((y) => !usedNews.has(y));
    if (x) { assignments[n].push(x); usedNews.add(x); }
  }
  const pickNews = (n) => assignments[n] || [];
  const newsBlock = (n) => {
    const picked = pickNews(n);
    // 新聞收進藍色色塊，與判讀內容切開，標題仍可點開原文
    return [{
      type: "box", layout: "vertical", spacing: "xs", margin: "md",
      backgroundColor: THEMES.blue.bg, borderColor: THEMES.blue.border, borderWidth: "1px",
      cornerRadius: "lg", paddingAll: "10px", paddingStart: "12px", paddingEnd: "12px",
      contents: !picked.length
        ? [text("📰 相關新聞：近期查無", { size: "xs", color: "#888888" })]
        : [
          text("📰 相關新聞（點標題看原文）", { size: "xs", weight: "bold", color: "#1565C0" }),
          ...picked.flatMap((x) => [
            { type: "text", wrap: true, size: "sm", color: "#1565C0",
              text: `・${x.title.length > 44 ? x.title.slice(0, 44) + "…" : x.title}`,
              action: { type: "uri", label: "看原文", uri: x.link } },
            text(`　${x.source}${x.date ? "・" + x.date : ""}`, { size: "xxs", color: "#999999" }),
          ]),
        ],
    }];
  };
  // 每張卡底部都有導航列：看到任何一張都能直接跳回優選或我的追蹤，不用滑回最前/最後
  const navRow = { type: "box", layout: "horizontal", spacing: "sm", contents: [
    { type: "button", style: "primary", color: "#06C755", height: "sm", flex: 1,
      action: { type: "message", label: "↩️ 回到股票優選", text: "股票優選" } },
    { type: "button", style: "secondary", height: "sm", flex: 1,
      action: { type: "message", label: "📊 我的追蹤", text: "我的追蹤" } },
  ] };
  const card = (n, title, lines, extraButtons = []) => ({
    type: "bubble", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
    body: { type: "box", layout: "vertical", spacing: "sm",
      contents: [...head(n, title), ...lines, ...newsBlock(n)] },
    footer: { type: "box", layout: "vertical", spacing: "sm",
      contents: [...extraButtons, navRow] },
  });
  const p = s.parts || {};
  const partRows = [["營收", p.revenue, 25], ["獲利", p.profit, 25], ["法人", p.institutional, 20],
    ["技術", p.technical, 15], ["估值", p.valuation, 15]].filter(([, v]) => v != null);
  const byRatio = [...partRows].sort((a, b) => b[1] / b[2] - a[1] / a[2]);
  const instRatio = s.inst5Total != null && s.avgVolume20
    ? (s.inst5Total / (s.avgVolume20 * 5)) * 100 : null;
  const relPe = s.pe && s.industryPeMedian ? ((s.pe / s.industryPeMedian) - 1) * 100 : null;
  const distMa20 = s.ma20 ? ((s.close / s.ma20) - 1) * 100 : null;
  const distMa60 = s.ma60 ? ((s.close / s.ma60) - 1) * 100 : null;
  const distBuy = s.buyZone ? ((s.close / s.buyZone[1]) - 1) * 100 : null;
  const distStop = s.stop ? ((s.stop / s.close) - 1) * 100 : null;
  return {
    type: "flex",
    altText: `🔍 ${s.name} ${s.code} 詳細分析10張（非投資建議）`,
    contents: { type: "carousel", contents: [
      card(1, "🏆 總覽與評分", [
        text(`${s.industry}・${date || s.date} 收盤`, { size: "sm", color: "#555555" }),
        ...(s.missing?.length ? [missingPanel(s)] : []),
        priceRow(s),
        ...(since != null ? [sincePanel(since, watchEntry.startPrice, watchEntry.startDate)] : []),
        text("評分拆解", { size: "xs", weight: "bold", color: "#B8860B", margin: "md" }),
        metricRow(
          metricBadge("營收", `${fmt(p.revenue)}/25`, THEMES.gold, { valueSize: "lg" }),
          metricBadge("獲利", `${fmt(p.profit)}/25`, THEMES.gold, { valueSize: "lg" }),
          metricBadge("法人", `${fmt(p.institutional)}/20`, THEMES.gold, { valueSize: "lg" }),
        ),
        metricRow(
          metricBadge("技術", `${fmt(p.technical)}/15`, THEMES.gold, { valueSize: "lg" }),
          metricBadge("估值", `${fmt(p.valuation)}/15`, THEMES.gold, { valueSize: "lg" }),
        ),
        ...(byRatio.length ? [infoPanel("判讀", `最強：${byRatio[0][0]}；相對弱：${byRatio[byRatio.length - 1][0]}。半年觀察先看弱項是否改善。`, THEMES.gray)] : []),
      ]),
      card(2, "📈 營收", [
        metricRow(
          metricBadge("月營收年增", `${signed(s.revYoY)}%`, (s.revYoY ?? 0) >= 0 ? THEMES.red : THEMES.green, { valueSize: "xxl" }),
          metricBadge("累計營收年增", `${signed(s.revCumYoY)}%`, THEMES.gray),
        ),
        text(`資料年月：${s.revMonth || "查無"}（TWSE 月營收）`, { size: "sm", color: "#555555" }),
        text((s.revYoY ?? 0) >= 20 ? "營收動能強勁，訂單能見度佳" : (s.revYoY ?? 0) >= 0 ? "營收維持成長" : "營收年增轉負，需留意訂單是否轉弱", { size: "sm" }),
        text(s.revYoY != null && s.revCumYoY != null
          ? (s.revYoY > s.revCumYoY ? "單月年增優於累計，動能有加速跡象" : "單月年增低於累計，動能趨緩、留意下月營收")
          : "單月與累計比較查無", { size: "sm" }),
        text("每月10日前公布上月營收，是半年追蹤的第一個驗證點。", { size: "xs", color: "#888888" }),
      ]),
      card(3, "🧾 EPS 獲利", [
        metricRow(
          metricBadge("季EPS", `${fmt(s.epsQuarter, 2)} 元`, THEMES.green, { valueSize: "xxl" }),
          metricBadge("季EPS年增", `${signed(s.epsQuarterYoY, 0)}%`, (s.epsQuarterYoY ?? 0) >= 0 ? THEMES.red : THEMES.green),
        ),
        text(`累計EPS ${fmt(s.epsCum, 2)} 元（${s.finPeriod || "查無"}）`, { size: "sm" }),
        text(`財報季別：${s.finQuarter || "查無"}`, { size: "sm", color: "#555555" }),
        ...(s.epsQuarter == null ? [text("⚠️ 季EPS來源暫時查無；上方累計EPS為累計數，不冒充單季EPS。", { size: "sm", weight: "bold", color: "#B71C1C" })] : []),
        text((s.epsQuarterYoY ?? 0) >= 20 ? "獲利成長明顯，營收有轉成盈餘" : (s.epsQuarterYoY ?? 0) >= 0 ? "獲利小幅成長" : "獲利衰退，留意成本或業外影響", { size: "sm" }),
        text("季EPS年增若連兩季轉負，半年持有邏輯要重新評估。", { size: "xs", color: "#888888" }),
      ]),
      card(4, "🏭 毛利率趨勢", [
        metricRow(
          metricBadge("單季毛利率", `${fmt(s.grossMarginQ ?? s.grossMargin)}%`, THEMES.green, { valueSize: "xxl" }),
          metricBadge("較去年同季", `${signed(s.grossMarginDelta)} 點`, (s.grossMarginDelta ?? 0) >= 0 ? THEMES.red : THEMES.green, { sub: "個百分點" }),
        ),
        text(`單季營業利益率 ${fmt(s.opMarginQ)}%`, { size: "sm" }),
        text(`累計毛利率 ${fmt(s.grossMargin)}%（${s.finPeriod || "查無"}）`, { size: "sm", color: "#555555" }),
        text((s.grossMarginQ ?? s.grossMargin ?? 0) >= 40 ? "高毛利，產品競爭力或定價能力強"
          : (s.grossMarginQ ?? s.grossMargin ?? 0) >= 25 ? "毛利率中上，體質穩健" : "毛利率偏低，成本波動影響較大", { size: "sm" }),
        text((s.grossMarginDelta ?? 0) > 0 ? "毛利率改善中，產品組合或報價有利"
          : (s.grossMarginDelta ?? 0) < -1 ? "毛利率下滑，留意價格競爭或成本上升" : "毛利率大致持平", { size: "sm" }),
      ]),
      card(5, `🏦 法人近${s.instDays || 5}日`, [
        metricRow(metricBadge("三大法人合計", lots(s.inst5Total),
          (s.inst5Total ?? 0) >= 0 ? THEMES.red : THEMES.green, { valueSize: "xxl" })),
        metricRow(
          metricBadge("外資", lots(s.inst5?.foreign), THEMES.blue, { valueSize: "lg" }),
          metricBadge("投信", lots(s.inst5?.trust), THEMES.blue, { valueSize: "lg" }),
          metricBadge("自營商", lots(s.inst5?.dealer), THEMES.blue, { valueSize: "lg" }),
        ),
        ...(instRatio != null ? [text(`法人淨買約佔近5日成交量 ${signed(instRatio)}%`, { size: "sm" })] : []),
        text((s.inst5?.foreign ?? 0) > 0 && (s.inst5?.trust ?? 0) > 0 ? "外資投信同步買超，籌碼面偏多"
          : (s.inst5?.foreign ?? 0) < 0 && (s.inst5?.trust ?? 0) < 0 ? "外資投信同步賣超，籌碼面偏空"
          : "法人方向不一致，籌碼面中性", { size: "sm" }),
        text(s.inst5Total == null
          ? "⚠️ 法人資料暫時查無（FinMind 與 TWSE 皆無），評分法人面向以中性分計。"
          : `正數為買超、負數為賣超（${s.sources?.inst === "TWSE" ? "TWSE 三大法人 T86" : "FinMind 三大法人"}${s.instDates?.length ? `・${s.instDates[0]}~${s.instDates[s.instDates.length - 1]}` : ""}）`,
          { size: "xs", color: s.inst5Total == null ? "#B71C1C" : "#888888" }),
      ]),
      card(6, "📊 技術面", [
        metricRow(
          metricBadge("MA20", fmt(s.ma20, 0), THEMES.blue, { sub: `現價距 ${signed(distMa20)}%` }),
          metricBadge("MA60", fmt(s.ma60, 0), THEMES.blue, { sub: `現價距 ${signed(distMa60)}%` }),
        ),
        text(s.ma20 && s.ma60 ? (s.ma20 > s.ma60 ? "均線多頭排列，中期趨勢向上" : "均線空頭排列，中期趨勢向下") : "均線查無", { size: "sm", weight: "bold" }),
        metricRow(
          metricBadge("RSI", fmt(s.rsi, 0), (s.rsi ?? 0) > 75 ? THEMES.red : (s.rsi ?? 99) < 32 ? THEMES.green : THEMES.gray,
            { sub: (s.rsi ?? 0) > 75 ? "偏熱，追高風險" : (s.rsi ?? 99) < 32 ? "偏冷，弱勢整理" : "中性區間" }),
          metricBadge("量比", fmt(s.volumeRatio, 2), THEMES.gray,
            { sub: `${(s.volumeRatio ?? 0) >= 1.1 ? "量能放大" : "量能平穩"}・波動 ${fmt(s.volatility, 2)}%` }),
        ),
        text((s.volatility ?? 0) > 2.8 ? "波動偏高，半年持有要有承受震盪的準備" : "波動溫和，較適合長抱觀察", { size: "sm" }),
        text(s.ma20 == null
          ? "⚠️ 技術資料暫時查無（FinMind 與 TWSE 日線皆無），評分技術面向以中性分計。"
          : `日線來源：${s.sources?.price === "TWSE" ? "TWSE 個股日線" : "FinMind 日K"}${s.priceDate ? `・至 ${s.priceDate}` : ""}`,
          { size: "xs", color: s.ma20 == null ? "#B71C1C" : "#888888" }),
      ]),
      card(7, "⚖️ 估值", [
        metricRow(
          metricBadge("本益比", `${fmt(s.pe)} 倍`, THEMES.purple, { valueSize: "xxl" }),
          metricBadge("產業中位本益比", `${fmt(s.industryPeMedian)} 倍`, THEMES.gray,
            { sub: relPe != null ? `相對產業${relPe >= 0 ? "溢價" : "折價"} ${fmt(Math.abs(relPe), 0)}%` : null }),
        ),
        metricRow(
          metricBadge("股價淨值比", `${fmt(s.pb, 2)} 倍`, THEMES.gray, { valueSize: "lg" }),
          metricBadge("殖利率", `${fmt(s.yieldPct, 2)}%`, THEMES.green, { valueSize: "lg" }),
        ),
        text(s.pe && s.industryPeMedian ? (s.pe < s.industryPeMedian ? "估值低於產業中位，下檔相對有支撐" : "估值高於產業中位，市場已給成長溢價") : "相對估值查無", { size: "sm" }),
        text((s.pe ?? 99) < 10 ? "本益比偏低，留意是否為景氣高峰獲利、非真便宜" : "估值判讀要搭配獲利成長一起看", { size: "xs", color: "#888888" }),
      ]),
      card(8, "🚀 半年動能", [
        infoPanel("🚀 半年動能", s.momentum, THEMES.green, { bodySize: "md", bodyWeight: "bold", bodyColor: "#2E7D32" }),
        infoPanel("動能驗證點", "下月營收年增是否維持、季EPS是否續增、法人是否續買。", THEMES.gray),
        text("由營收年增、季EPS年增、法人買超與均線排列推導，非公司展望或保證。", { size: "xs", color: "#888888" }),
      ]),
      card(9, "⚠️ 主要風險", [
        infoPanel("⚠️ 主要風險", s.risk, THEMES.red, { bodySize: "md", bodyWeight: "bold", bodyColor: "#C62828" }),
        text("景氣與訂單變化、法人調節、大盤波動都可能造成下跌。", { size: "sm" }),
        text("看到重大訊息或營收連2月轉負，先重新評估再決定加碼或退出。", { size: "sm" }),
      ]),
      card(10, "🎯 買進區與退出", [
        buyZonePanel(s),
        ...(distBuy != null ? [text(distBuy > 0 ? `現價高於買進區上緣 ${fmt(distBuy)}%，等回檔再觀察` : "現價已在觀察買進區內", { size: "sm", weight: "bold", color: "#6A1B9A" })] : []),
        metricRow(metricBadge("退出參考・跌破", `${fmt(s.stop, 1)} 元`, THEMES.red,
          { sub: `距現價 ${signed(distStop)}%` })),
        text("或自追蹤起點跌12%、或月營收年增連2月轉負，就重新評估加碼或退出。", { size: "sm" }),
        text(STOCK_DISCLAIMER, { size: "xs", color: "#888888" }),
      ], [
        { type: "button", style: "primary", color: "#D84315",
          action: { type: "postback", label: watchEntry ? "📌 已追蹤中" : "📌 追蹤這檔",
            data: `stock:track:${s.code}:${s.close}:${date || s.date}:${encodeURIComponent(s.name)}`,
            displayText: `追蹤 ${s.name} ${s.code}` } },
      ]),
    ] },
  };
}

export function watchFlex(watchList, prices) {
  return {
    type: "flex",
    altText: "📊 我的股票追蹤",
    contents: {
      type: "carousel",
      contents: watchList.map((w) => {
        const cur = prices[w.code];
        const close = cur?.close ?? null;
        const ret = close && w.startPrice ? ((close - w.startPrice) / w.startPrice) * 100 : null;
        const value = ret != null ? Math.round(STOCK_BUDGET * (1 + ret / 100)) : null;
        const days = Math.max(0, Math.round((Date.now() - Date.parse(w.startDate)) / 864e5));
        return {
          type: "bubble", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
          body: { type: "box", layout: "vertical", spacing: "sm", contents: [
            text(`📌 ${w.name} ${w.code}`, { weight: "bold", size: "xl" }),
            text(`追蹤起點 ${w.startDate}・${fmt(w.startPrice, 1)} 元・已追蹤 ${days} 天`, { size: "sm", color: "#555555" }),
            metricRow(
              metricBadge("💰 現價", close ? `${fmt(close, close >= 100 ? 0 : 1)} 元` : "查無", THEMES.orange, { valueSize: "xxl", sub: cur?.date ? `${cur.date} 收盤` : null }),
              metricBadge("已追蹤", `${days} 天`, THEMES.gray, { sub: `起點 ${fmt(w.startPrice, 1)} 元` }),
            ),
            metricRow(metricBadge("📌 追蹤效益",
              ret != null ? `${signed(ret)}%` : "查無",
              (ret ?? 0) >= 0 ? THEMES.red : THEMES.green,
              { valueSize: "xxl", sub: ret != null ? `20萬約變 ${value.toLocaleString("zh-TW")} 元` : null })),
            text("每天點「📈 股票優選」重新評分排序；跌破退出參考或營收轉弱就重新評估。", { size: "xs", color: "#888888" }),
          ] },
          footer: { type: "box", layout: "vertical", spacing: "sm", contents: [
            { type: "button", style: "primary", color: "#D84315",
              action: { type: "postback", label: "🔍 詳細分析（10張）", data: `stock:detail:${w.code}`,
                displayText: `詳細分析 ${w.name} ${w.code}` } },
            { type: "button", style: "secondary",
              action: { type: "message", label: "📈 看今日優選10檔", text: "股票優選" } },
            { type: "button", style: "secondary",
              action: { type: "postback", label: "🗑️ 取消追蹤", data: `stock:untrack:${w.code}`,
                displayText: `取消追蹤 ${w.name} ${w.code}` } },
          ] },
        };
      }),
    },
  };
}
