// 阿布吉 Overpass 查詢（OpenStreetMap，免金鑰）：景點/美食優先資料源。
// 公開端點不穩（實測常 502 capacity），所以：序列化（同時間只打一支，
// 避免美食+景點平行互搶）、7 秒 timeout、502/429 快速失敗時重試一次、
// 10 分鐘快取；仍失敗就 throw，由呼叫端整邊 fallback 回 Nominatim 路徑。
const ENDPOINT = "https://overpass-api.de/api/interpreter";
const cache = new Map(); // key -> {at, data}
let chain = Promise.resolve();
let downUntil = 0; // 熔斷：Overpass 剛失敗就 30 秒內直接 throw 走 fallback，不讓每位用戶都等 7 秒逾時

export function elementLatLng(e) {
  const la = Number(e?.lat ?? e?.center?.lat);
  const lo = Number(e?.lon ?? e?.center?.lon);
  return isFinite(la) && isFinite(lo) ? [la, lo] : null;
}

async function fetchOnce(ql) {
  const r = await fetch(`${ENDPOINT}?data=${encodeURIComponent(ql)}`, {
    headers: { "User-Agent": "abuji-line-bot (LINE official account; contact via LINE @601utkfi)" },
    signal: AbortSignal.timeout(7000),
  });
  if (!r.ok) {
    const err = new Error(`Overpass HTTP ${r.status}`);
    err.status = r.status;
    throw err;
  }
  const data = await r.json();
  return Array.isArray(data?.elements) ? data.elements : [];
}

export function overpassQuery(ql, cacheKey) {
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < 600000) return Promise.resolve(hit.data);
  const run = async () => {
    const hit2 = cache.get(cacheKey); // 排隊期間可能已被前一支同查詢填好
    if (hit2 && Date.now() - hit2.at < 600000) return hit2.data;
    if (Date.now() < downUntil) throw new Error("Overpass circuit open");
    let data;
    try {
      data = await fetchOnce(ql);
    } catch (e) {
      // 502/429 是「現在滿載」的快速失敗，等一下重試一次成功率明顯較高；
      // timeout/其他錯誤不重試，直接讓呼叫端 fallback，不拖用戶等待。
      if (e.status !== 502 && e.status !== 429) { downUntil = Date.now() + 30000; throw e; }
      await new Promise((r) => setTimeout(r, 900));
      try { data = await fetchOnce(ql); }
      catch (e2) { downUntil = Date.now() + 30000; throw e2; }
    }
    cache.set(cacheKey, { at: Date.now(), data });
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    return data;
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}
