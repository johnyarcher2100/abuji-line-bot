// 阿布吉生活助手「📈 股票優選」：台灣電子股半年觀察清單（非投資建議）
// 資料源（免費）：
//   TWSE OpenAPI（免金鑰）：最新價/量、本益比/殖利率/淨值比、月營收年增、累計財報毛利率
//   FinMind（免費額度 300 次/小時、註冊 token 600 次/小時；免費方案授權為非商業，
//     公開商業使用前須確認授權或升級；token 放 Netlify env FINMIND_TOKEN，有設才帶）：
//     日K（均線/RSI/量比）、三大法人、單季 EPS/毛利率趨勢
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
async function finmind(dataset, code, startDate) {
  const token = (process.env.FINMIND_TOKEN || "").trim();
  const j = await getJson(finmindUrl(dataset, code, startDate), 8000,
    token ? { Authorization: `Bearer ${token}` } : {});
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

async function fetchUniverse() {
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
    if (!ELECTRONICS.has(industry)) continue;
    const code = String(rev["公司代號"]);
    const p = priceMap.get(code), v = valueMap.get(code), inc = incomeMap.get(code);
    if (!p || !v) continue;
    const close = num(p.ClosingPrice), tradeValue = num(p.TradeValue) || 0;
    const pe = num(v.PEratio);
    const revYoY = num(rev["營業收入-去年同月增減(%)"]);
    const revCumYoY = num(rev["累計營業收入-前期比較增減(%)"]);
    const incRev = num(inc?.["營業收入"]), incGross = num(inc?.["營業毛利（毛損）淨額"]);
    const grossMargin = incRev && incGross != null ? (incGross / incRev) * 100 : null;
    const epsCum = num(inc?.["基本每股盈餘（元）"]);
    // 基本門檻：有價、有量、獲利為正、營收未大幅衰退、估值未失控
    if (!close || tradeValue < 5e7 || !pe || pe < 4 || pe > 50) continue;
    if ((epsCum ?? 0) <= 0 || (revYoY ?? -99) < -15 || (grossMargin ?? 0) < 12) continue;
    list.push({
      code, name: String(p.Name || rev["公司名稱"] || code).trim(), industry,
      date: rocDate(p.Date), close, change: num(p.Change),
      volume: num(p.TradeVolume) || 0, tradeValue,
      pe, pb: num(v.PBratio), yieldPct: num(v.DividendYield),
      revYoY, revCumYoY, revMonth: String(rev["資料年月"] || ""),
      grossMargin, epsCum,
      finPeriod: inc ? `${Number(inc["年度"]) + 1911}Q${inc["季別"]}累計` : "",
    });
  }
  // 產業本益比中位數（估值相對比較）
  const peByIndustry = new Map();
  for (const s of list) {
    if (!peByIndustry.has(s.industry)) peByIndustry.set(s.industry, []);
    peByIndustry.get(s.industry).push(s.pe);
  }
  for (const s of list) {
    const arr = peByIndustry.get(s.industry).sort((a, b) => a - b);
    s.industryPeMedian = arr[Math.floor(arr.length / 2)];
    s.pre = preScore(s);
  }
  return list.sort((a, b) => b.pre - a.pre);
}

async function enrich(s) {
  const [priceRows, finRows, instRows] = await Promise.all([
    finmind("TaiwanStockPrice", s.code, isoDaysAgo(150)).catch(() => null),
    finmind("TaiwanStockFinancialStatements", s.code, isoDaysAgo(800)).catch(() => null),
    finmind("TaiwanStockInstitutionalInvestorsBuySell", s.code, isoDaysAgo(21)).catch(() => null),
  ]);
  const out = { ...s, enriched: Boolean(priceRows || finRows || instRows) };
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
    const dates = [...new Set(instRows.map((r) => r.date))].sort().slice(-5);
    const sum = { foreign: 0, trust: 0, dealer: 0 };
    for (const r of instRows) {
      if (!dates.includes(r.date)) continue;
      const net = (Number(r.buy) || 0) - (Number(r.sell) || 0);
      if (r.name === "Foreign_Investor" || r.name === "Foreign_Dealer_Self") sum.foreign += net;
      else if (r.name === "Investment_Trust") sum.trust += net;
      else if (r.name.startsWith("Dealer")) sum.dealer += net;
    }
    out.inst5 = sum;
    out.inst5Total = sum.foreign + sum.trust + sum.dealer;
    out.instDays = dates.length;
  }
  return out;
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
  parts.valuation = clamp(15 - Math.max(0, rel - 0.8) * 12 - Math.max(0, s.pe - 30) * 0.3 - Math.max(0, 7 - s.pe) * 1.2, 0, 15); // 本益比過低常是景氣高峰獲利，扣分
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { total: Math.round(total * 10) / 10, parts };
}

function momentumText(s) {
  const bits = [];
  if ((s.revYoY ?? 0) >= 20) bits.push(`月營收年增${fmt(s.revYoY, 0)}%`);
  if ((s.epsQuarterYoY ?? 0) >= 20) bits.push(`季EPS年增${fmt(s.epsQuarterYoY, 0)}%`);
  if ((s.inst5Total ?? 0) > 0) bits.push("法人近5日買超");
  if (s.ma20 && s.ma60 && s.ma20 > s.ma60) bits.push("均線多頭排列");
  return bits.length ? bits.join("、") : "營收與獲利維持正成長，待新數據確認動能";
}
function riskText(s) {
  const bits = [];
  if ((s.rsi ?? 0) > 75) bits.push(`RSI ${fmt(s.rsi, 0)} 偏熱、追高風險`);
  if ((s.pe ?? 0) > 32) bits.push(`本益比 ${fmt(s.pe)} 倍偏高、評價修正風險`);
  if ((s.inst5Total ?? 0) < 0) bits.push("法人近5日賣超");
  if ((s.grossMarginDelta ?? 0) < -1) bits.push("毛利率較去年同季下滑");
  if ((s.revYoY ?? 0) < 0) bits.push("月營收年增轉負");
  if (!s.enriched) bits.push("部分資料查無、評分可信度較低");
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
    const enriched = await pool(candidates, 6, enrich);
    const list = enriched.map((s, i) => decorate(s || candidates[i]))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map((s, i) => ({ ...s, rank: i + 1, pick: i < 2 }));
    const data = {
      date: list[0]?.date || list[0]?.priceDate || "", // 以 TWSE 收盤日為準，避免與價格日期不一致
      universeCount: universe.length,
      list,
    };
    cache = { at: Date.now(), data };
    return data;
  })();
  try { return await inflight; }
  catch (e) {
    if (cache.data) return cache.data; // 來源暫時失敗回舊快取，不編造
    throw e;
  } finally { inflight = null; }
}

// 單一個股詳細：先用優選快取，舊卡/追蹤股不在今日10檔時即時補抓同一套資料評分
export async function fetchStockDetail(code) {
  const top = await fetchStockTop10().catch(() => null);
  const hit = top?.list.find((s) => s.code === String(code));
  if (hit) return { stock: hit, date: top.date };
  const universe = await fetchUniverse();
  const base = universe.find((s) => s.code === String(code));
  if (!base) return null;
  const enriched = await enrich(base).catch(() => base);
  return { stock: decorate(enriched), date: base.date };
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
          ...(s.pick ? { styles: { body: { backgroundColor: "#FFF8E1" } } } : {}),
          body: { type: "box", layout: "vertical", spacing: "sm", contents: [
            text(s.pick ? `🏆 優選第 ${s.rank} 名・綜合 ${fmt(s.score)} 分` : `第 ${s.rank} 名・綜合 ${fmt(s.score)} 分`,
              { size: "sm", weight: "bold", color: s.pick ? "#B8860B" : "#555555" }),
            text(`${s.name} ${s.code}`, { weight: "bold", size: "xl" }),
            text(`${s.industry}・${data.date} 收盤`, { size: "xs", color: "#888888" }),
            text(`💰 ${fmt(s.close, s.close >= 100 ? 0 : 1)} 元`, { size: "xxl", weight: "bold", color: "#D84315" }),
            text(`20萬約可買 ${s.sharesForBudget.toLocaleString("zh-TW")} 股（零股）`, { size: "sm", weight: "bold" }),
            ...(since != null ? [text(`📌 追蹤以來 ${signed(since)}%（起點 ${fmt(w.startPrice, 1)} 元・${w.startDate}）`,
              { size: "sm", weight: "bold", color: since >= 0 ? "#C62828" : "#2E7D32" })] : []),
            { type: "separator", margin: "md" },
            // 平常只看關鍵數據，細節點「詳細分析」展開單股10張輪播
            text(`🧾 獲利：季EPS ${fmt(s.epsQuarter, 2)} 元（年增 ${signed(s.epsQuarterYoY, 0)}%）・毛利率 ${fmt(s.grossMarginQ ?? s.grossMargin)}%`, { size: "sm" }),
            text(`🏦 法人近${s.instDays || 5}日：合計 ${lots(s.inst5Total)}（外資 ${lots(s.inst5?.foreign)}・投信 ${lots(s.inst5?.trust)}）`, { size: "sm" }),
            text(`🚀 半年動能：${s.momentum}`, { size: "sm", color: "#2E7D32" }),
            text(`🎯 觀察買進區：${fmt(s.buyZone[0], 1)}–${fmt(s.buyZone[1], 1)} 元${s.buyNote || ""}`, { size: "md", weight: "bold", color: "#6A1B9A" }),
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

// 單一個股詳細分析：10張輪播卡各寫一項細節
export function stockDetailFlex(s, date, watchEntry = null) {
  const since = watchEntry?.startPrice ? ((s.close - watchEntry.startPrice) / watchEntry.startPrice) * 100 : null;
  const head = (n, title) => [
    text(`${s.name} ${s.code}・詳細 ${n}/10`, { size: "xs", color: "#888888" }),
    text(title, { weight: "bold", size: "xl" }),
    { type: "separator", margin: "md" },
  ];
  const card = (n, title, lines, footer) => ({
    type: "bubble",
    body: { type: "box", layout: "vertical", spacing: "sm", contents: [...head(n, title), ...lines] },
    ...(footer ? { footer } : {}),
  });
  const p = s.parts || {};
  return {
    type: "flex",
    altText: `🔍 ${s.name} ${s.code} 詳細分析10張（非投資建議）`,
    contents: { type: "carousel", contents: [
      card(1, "🏆 總覽與評分", [
        text(`${s.industry}・${date || s.date} 收盤`, { size: "sm", color: "#555555" }),
        text(`💰 ${fmt(s.close, s.close >= 100 ? 0 : 1)} 元`, { size: "xxl", weight: "bold", color: "#D84315" }),
        text(`20萬約可買 ${s.sharesForBudget.toLocaleString("zh-TW")} 股（零股）`, { size: "sm", weight: "bold" }),
        ...(since != null ? [text(`📌 追蹤以來 ${signed(since)}%（起點 ${fmt(watchEntry.startPrice, 1)} 元・${watchEntry.startDate}）`,
          { size: "sm", weight: "bold", color: since >= 0 ? "#C62828" : "#2E7D32" })] : []),
        text(`綜合 ${fmt(s.score)} 分`, { size: "lg", weight: "bold" }),
        text(`營收 ${fmt(p.revenue)}/25・獲利 ${fmt(p.profit)}/25`, { size: "sm" }),
        text(`法人 ${fmt(p.institutional)}/20・技術 ${fmt(p.technical)}/15・估值 ${fmt(p.valuation)}/15`, { size: "sm" }),
      ]),
      card(2, "📈 營收", [
        text(`月營收年增 ${signed(s.revYoY)}%`, { size: "lg", weight: "bold" }),
        text(`累計營收年增 ${signed(s.revCumYoY)}%`, { size: "md" }),
        text(`資料年月：${s.revMonth || "查無"}（TWSE 月營收）`, { size: "sm", color: "#555555" }),
        text((s.revYoY ?? 0) >= 20 ? "營收動能強勁" : (s.revYoY ?? 0) >= 0 ? "營收維持成長" : "營收年增轉負，需留意", { size: "sm" }),
      ]),
      card(3, "🧾 EPS 獲利", [
        text(`季EPS ${fmt(s.epsQuarter, 2)} 元`, { size: "lg", weight: "bold" }),
        text(`季EPS年增 ${signed(s.epsQuarterYoY, 0)}%`, { size: "md" }),
        text(`累計EPS ${fmt(s.epsCum, 2)} 元（${s.finPeriod || "查無"}）`, { size: "sm" }),
        text(`財報季別：${s.finQuarter || "查無"}`, { size: "sm", color: "#555555" }),
      ]),
      card(4, "🏭 毛利率趨勢", [
        text(`單季毛利率 ${fmt(s.grossMarginQ ?? s.grossMargin)}%`, { size: "lg", weight: "bold" }),
        text(`較去年同季 ${signed(s.grossMarginDelta)} 個百分點`, { size: "md" }),
        text(`單季營業利益率 ${fmt(s.opMarginQ)}%`, { size: "sm" }),
        text(`累計毛利率 ${fmt(s.grossMargin)}%（${s.finPeriod || "查無"}）`, { size: "sm", color: "#555555" }),
      ]),
      card(5, `🏦 法人近${s.instDays || 5}日`, [
        text(`合計 ${lots(s.inst5Total)}`, { size: "lg", weight: "bold", color: (s.inst5Total ?? 0) >= 0 ? "#C62828" : "#2E7D32" }),
        text(`外資 ${lots(s.inst5?.foreign)}`, { size: "md" }),
        text(`投信 ${lots(s.inst5?.trust)}`, { size: "md" }),
        text(`自營商 ${lots(s.inst5?.dealer)}`, { size: "md" }),
        text("正數為買超、負數為賣超（FinMind 三大法人）", { size: "xs", color: "#888888" }),
      ]),
      card(6, "📊 技術面", [
        text(`MA20 ${fmt(s.ma20, 0)}・MA60 ${fmt(s.ma60, 0)}`, { size: "md", weight: "bold" }),
        text(s.ma20 && s.ma60 ? (s.ma20 > s.ma60 ? "均線多頭排列" : "均線空頭排列") : "均線查無", { size: "sm" }),
        text(`RSI ${fmt(s.rsi, 0)}${(s.rsi ?? 0) > 75 ? "（偏熱）" : (s.rsi ?? 99) < 32 ? "（偏冷）" : ""}`, { size: "md" }),
        text(`量比 ${fmt(s.volumeRatio, 2)}・波動 ${fmt(s.volatility, 2)}%`, { size: "sm" }),
        text(`現價${s.ma20 ? (s.close >= s.ma20 ? "站上" : "跌破") + " MA20" : "與均線關係查無"}`, { size: "sm" }),
      ]),
      card(7, "⚖️ 估值", [
        text(`本益比 ${fmt(s.pe)} 倍`, { size: "lg", weight: "bold" }),
        text(`產業中位本益比 ${fmt(s.industryPeMedian)} 倍`, { size: "md" }),
        text(`股價淨值比 ${fmt(s.pb, 2)} 倍`, { size: "sm" }),
        text(`殖利率 ${fmt(s.yieldPct, 2)}%`, { size: "sm" }),
        text(s.pe && s.industryPeMedian ? (s.pe < s.industryPeMedian ? "估值低於產業中位" : "估值高於產業中位") : "相對估值查無", { size: "sm" }),
      ]),
      card(8, "🚀 半年動能", [
        text(s.momentum, { size: "md", color: "#2E7D32" }),
        text("由營收年增、季EPS年增、法人買超與均線排列推導，非公司展望或保證。", { size: "xs", color: "#888888" }),
      ]),
      card(9, "⚠️ 主要風險", [
        text(s.risk, { size: "md", color: "#C62828" }),
        text("景氣與訂單變化、法人調節、大盤波動都可能造成下跌。", { size: "sm" }),
      ]),
      card(10, "🎯 買進區與退出", [
        text(`觀察買進區 ${fmt(s.buyZone[0], 1)}–${fmt(s.buyZone[1], 1)} 元${s.buyNote || ""}`,
          { size: "lg", weight: "bold", color: "#6A1B9A" }),
        text(`退出參考：跌破 ${fmt(s.stop, 1)} 元`, { size: "md", weight: "bold" }),
        text("或自追蹤起點跌12%、或月營收年增連2月轉負，就重新評估加碼或退出。", { size: "sm" }),
        text(STOCK_DISCLAIMER, { size: "xs", color: "#888888" }),
      ], { type: "box", layout: "vertical", spacing: "sm", contents: [
        { type: "button", style: "primary", color: "#D84315",
          action: { type: "postback", label: watchEntry ? "📌 已追蹤中" : "📌 追蹤這檔",
            data: `stock:track:${s.code}:${s.close}:${date || s.date}:${encodeURIComponent(s.name)}`,
            displayText: `追蹤 ${s.name} ${s.code}` } },
        { type: "button", style: "secondary",
          action: { type: "message", label: "📊 我的追蹤", text: "我的追蹤" } },
      ] }),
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
          type: "bubble",
          body: { type: "box", layout: "vertical", spacing: "sm", contents: [
            text(`📌 ${w.name} ${w.code}`, { weight: "bold", size: "xl" }),
            text(`追蹤起點 ${w.startDate}・${fmt(w.startPrice, 1)} 元・已追蹤 ${days} 天`, { size: "sm", color: "#555555" }),
            text(close ? `💰 現價 ${fmt(close, close >= 100 ? 0 : 1)} 元` : "💰 現價查無",
              { size: "xxl", weight: "bold", color: "#D84315" }),
            text(ret != null ? `效益 ${signed(ret)}%・20萬約變 ${value.toLocaleString("zh-TW")} 元` : "效益查無",
              { size: "md", weight: "bold", color: (ret ?? 0) >= 0 ? "#C62828" : "#2E7D32" }),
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
