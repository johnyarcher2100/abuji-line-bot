// 阿布吉 YouTube 資料層
//
// 資料來源：頻道路面首頁上的「熱門影片」shelf
//   頻道首頁 https://www.youtube.com/@AndyLiang 會有一個標題為「熱門影片」的 shelf，
//   它的 browseEndpoint.url 就是 /@AndyLiang/videos?view=0&sort=p&shelf_id=12。
//   那個 shelf 的內容是依觀看次數遞減排列的（實測 50萬 → 38萬 → 28萬…），
//   所以這裡直接抓首頁的 shelf，才跟頻道自己標示的「熱門影片」一致。
//
// 注意：直接抓 /videos?view=0&sort=p&shelf_id=12 頁面會拿到被重新導向後的「最新上傳」
// 清單（觀看數只有兩三百），跟「熱門」不符，因此不採用。
//
// 不需要 YouTube API key，只用網頁自己用的 InnerTube API。

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const SHELF_TIMEOUT_MS = 8000;
const DETAIL_TIMEOUT_MS = 6000;
// 效能：分類/熱門清單 10 分鐘記憶體快取（影片清單不常變），重複點分類不再重抓整頁+6支介紹；
// 單支介紹快取 1 小時。冷啟動清空屬正常。失敗不快取。
const listCache = new Map();
const descCache = new Map();
function cachedList(key, fn) {
  const hit = listCache.get(key);
  if (hit && Date.now() - hit.at < 600000) return Promise.resolve(hit.data);
  return fn().then((data) => {
    listCache.set(key, { at: Date.now(), data });
    if (listCache.size > 30) listCache.delete(listCache.keys().next().value);
    return data;
  });
}

// 貴賓影片黑名單：以影片 ID 為主（env VIP_VIDEO_IDS 逗號分隔，webhook 也可傳 excludeIds），
// 關鍵字（標題+簡介）為輔。熱門影片與一般分類套同一組過濾，fail-closed：
// 簡介抓到才發現命中也整支剔除並由後備清單遞補，不先斬後奏地顯示。
const VIP_TRIP = /上海|杭州|西塘|烏鎮|宮宴|宋城|磁浮|四行倉庫|南翔小籠包/;
export function vipExcludeIds(extra = []) {
  const fromEnv = String(process.env.VIP_VIDEO_IDS || "").split(",").map((x) => x.trim()).filter(Boolean);
  return new Set([...fromEnv, ...(extra || [])]);
}
export function isVipVideo(v, exclude) {
  if (!v) return true;
  if (exclude && exclude.has(v.id)) return true;
  return VIP_TRIP.test(v.title || "") || VIP_TRIP.test(v.description || "");
}
const DEADLINE_MS = 22000;
async function withDeadline(promise, ms = DEADLINE_MS) {
  let t; const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error("youtube deadline exceeded")), ms); });
  try { return await Promise.race([promise, timeout]); } finally { clearTimeout(t); }
}

// ─────────────────────────────────────────────
// 底層 fetch
// ─────────────────────────────────────────────
async function fetchWithTimeout(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout ?? SHELF_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...opts,
      signal: ctrl.signal,
      headers: {
        "User-Agent": UA,
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
        ...(opts.headers || {}),
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

// ─────────────────────────────────────────────
// 解析 ytInitialData
// ─────────────────────────────────────────────
function extractInitialData(html) {
  const m =
    html.match(/var ytInitialData = (\{.*?\});<\/script>/s) ||
    html.match(/ytInitialData"\]\s*=\s*(\{.*?\});/s);
  if (!m) throw new Error("找不到 ytInitialData（YouTube 可能改版）");
  return JSON.parse(m[1]);
}

// 找首頁上標題為「熱門影片」的 shelf
function findShelf(initialData, shelfTitle) {
  let found = null;
  (function walk(o) {
    if (found || !o || typeof o !== "object") return;
    if (Array.isArray(o)) return o.forEach(walk);
    if (o.shelfRenderer) {
      const t = (o.shelfRenderer.title?.runs || [])[0]?.text || "";
      if (t === shelfTitle) found = o.shelfRenderer;
      return;
    }
    for (const k of Object.keys(o)) walk(o[k]);
  })(initialData);
  return found;
}

// lockupViewModel → 影片物件
// 2026 年新版 YouTube 用 lockupViewModel（舊版是 videoRenderer）
function parseLockup(lv) {
  const id = lv.contentId || "";
  if (!id || id.length !== 11) return null;

  const sources = lv.contentImage?.thumbnailViewModel?.image?.sources || [];
  const best = sources.length ? sources[sources.length - 1] : null;

  const badges =
    lv.contentImage?.thumbnailViewModel?.overlays?.[0]?.thumbnailBottomOverlayViewModel
      ?.badges || [];
  let duration = null;
  for (const b of badges) {
    if (b.thumbnailBadgeViewModel?.text) {
      duration = b.thumbnailBadgeViewModel.text;
      break;
    }
  }

  const md = lv.metadata?.lockupMetadataViewModel || {};
  const title = md.title?.content || "";

  const rows = md.metadata?.contentMetadataViewModel?.metadataRows || [];
  const parts = [];
  for (const r of rows) {
    for (const p of r.metadataParts || []) {
      const text = p.text?.content || "";
      if (text) parts.push({ text, a11y: p.accessibilityLabel || "" });
    }
  }
  const views = parts.find((p) => /觀看次數|views?/i.test(p.a11y || p.text));
  const published = parts.find((p) => /前$|ago$/i.test(p.text));

  return {
    id,
    title: String(title).trim(),
    thumbnail: best?.url || null,
    duration,
    views: views?.text || null,
    published: published?.text || null,
    url: `https://www.youtube.com/watch?v=${id}`,
  };
}

// ─────────────────────────────────────────────
// 抓熱門影片清單
// ─────────────────────────────────────────────
/**
 * 取得頻道首頁，同時取得 shelf 資料與 cookie
 *
 * 只打一次頻道頁：shelf 在 HTML 的 ytInitialData 裡，cookie 在 response header，
 * 一起拿回來省一次網路請求（Netlify 上冷啟動時每 500ms 都很珍貴）。
 */
async function fetchChannelPage(channelUrl) {
  const res = await fetchWithTimeout(channelUrl, { timeout: SHELF_TIMEOUT_MS });
  const html = await res.text();
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const cookie = raw.length ? raw.map((c) => c.split(";")[0]).join("; ") : null;
  return { html, cookie };
}

// ─────────────────────────────────────────────
// 抓熱門影片清單
// ─────────────────────────────────────────────
/**
 * 取得頻道首頁「熱門影片」shelf 的前 limit 部
 * @param {string} channelUrl 頻道首頁，例如 https://www.youtube.com/@AndyLiang
 * @param {string} shelfTitle shelf 標題，例如 熱門影片
 * @param {number} limit 取幾部
 */
export async function fetchHotVideos(channelUrl, shelfTitle = "熱門影片", limit = 6, excludeIds = []) {
  const { html } = await fetchChannelPage(channelUrl);
  const initial = extractInitialData(html);

  const shelf = findShelf(initial, shelfTitle);
  if (!shelf) throw new Error(`找不到「${shelfTitle}」shelf`);

  const items = shelf.content?.horizontalListRenderer?.items || [];
  const out = [];
  const seen = new Set();
  for (const it of items) {
    const lv = it.lockupViewModel || it.richItemRenderer?.content?.lockupViewModel;
    if (!lv) continue;
    const v = parseLockup(lv);
    if (v && !seen.has(v.id)) {
      seen.add(v.id);
      out.push(v);
    }
  }

  const exclude = vipExcludeIds(excludeIds);
  const visible = out.filter((v) => !isVipVideo(v, exclude));
  if (!visible.length) throw new Error("熱門影片清單是空的（過濾後無可顯示影片）");
  return visible.slice(0, limit);
}

/**
 * 取得單支影片的介紹（shortDescription）
 * 用 InnerTube player 端點，不需要 API key。失敗回傳 null（不影響其他欄位）。
 *
 * 注意：YouTube 會對沒有 session cookie 的 player 請求回 UNPLAYABLE，
 * 但 videoDetails 仍會帶回 shortDescription。實測帶 cookie 較穩定，
 * 所以先對頻道頁取一次 cookie 帶著打。
 */
export async function fetchVideoDescription(videoId, cookieHeader = null) {
  const hit = descCache.get(videoId);
  if (hit && Date.now() - hit.at < 3600000) return hit.data;
  try {
    const res = await fetchWithTimeout(
      "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
      {
        method: "POST",
        timeout: DETAIL_TIMEOUT_MS,
        headers: {
          "Content-Type": "application/json",
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
        body: JSON.stringify({
          context: {
            client: { clientName: "WEB", clientVersion: "2.20241210.01.00", hl: "zh-TW" },
          },
          videoId,
        }),
      }
    );
    const data = await res.json();
    const desc = data?.videoDetails?.shortDescription;
    const out = typeof desc === "string" && desc.trim() ? desc.trim() : null;
    if (out) { descCache.set(videoId, { at: Date.now(), data: out });
      if (descCache.size > 200) descCache.delete(descCache.keys().next().value); }
    return out;
  } catch {
    return null;
  }
}

/**
 * 取得熱門影片（含介紹）
 * 介紹用平行請求，拿不到就留空，不影響卡片其他欄位。
 *
 * 頻道頁只打一次，cookie 同時拿回來（shelf 在 HTML、cookie 在 header），
 * 省掉一次請求 —— Netlify 冷啟動時這很關鍵。
 */
export function fetchHotVideosWithDetails(channelUrl, shelfTitle = "熱門影片", limit = 6, excludeIds = []) {
  const exclude = vipExcludeIds(excludeIds);
  return cachedList(`hot|${channelUrl}|${shelfTitle}|${limit}|${[...exclude].sort().join(",")}`,
    () => withDeadline(fetchHotVideosWithDetailsFresh(channelUrl, shelfTitle, limit, exclude)));
}
async function fetchHotVideosWithDetailsFresh(channelUrl, shelfTitle = "熱門影片", limit = 6, exclude = vipExcludeIds()) {
  const { html, cookie } = await fetchChannelPage(channelUrl);
  const initial = extractInitialData(html);

  const shelf = findShelf(initial, shelfTitle);
  if (!shelf) throw new Error(`找不到「${shelfTitle}」shelf`);

  const items = shelf.content?.horizontalListRenderer?.items || [];
  const videos = [];
  const seen = new Set();
  for (const it of items) {
    const lv = it.lockupViewModel || it.richItemRenderer?.content?.lockupViewModel;
    if (!lv) continue;
    const v = parseLockup(lv);
    if (v && !seen.has(v.id)) {
      seen.add(v.id);
      videos.push(v);
    }
  }
  const visible = videos.filter((v) => !isVipVideo(v, exclude));
  if (!visible.length) throw new Error("熱門影片清單是空的（過濾後無可顯示影片）");
  const top = visible.slice(0, limit + 8); // 多抓簡介，簡介命中關鍵字剔除後可遞補

  // 簡介是加分項，失敗不應該讓整個 carousel 掛掉
  const details = await Promise.all(
    top.map(async (v) => {
      try {
        return { id: v.id, description: await fetchVideoDescription(v.id, cookie) };
      } catch {
        return { id: v.id, description: null };
      }
    })
  );

  const descMap = new Map(details.map((d) => [d.id, d.description]));
  const out = top.map((v) => ({ ...v, description: descMap.get(v.id) || null }))
    .filter((v) => !isVipVideo(v, exclude)).slice(0, limit);
  if (!out.length) throw new Error("熱門影片清單是空的（過濾後無可顯示影片）");
  return out;
}

// ─────────────────────────────────────────────
// 抓播放清單影片（愛旅行／小教室／居家改造／學料理／露營趣）
// 做法與熱門影片相同：抓 YouTube 頁面的 ytInitialData，不需 API key
// ─────────────────────────────────────────────
function parsePlaylistVideo(pv) {
  const id = pv.videoId || "";
  if (!id || id.length !== 11) return null;
  // 不顯示不公開／私人／已刪除的影片
  if (pv.isPlayable === false) return null;
  const rawTitle =
    pv.title?.runs?.map((r) => r.text).join("") || pv.title?.simpleText || "";
  if (/private video|deleted video|私人影片|已刪除的影片|不公開/i.test(rawTitle)) {
    return null;
  }
  const title =
    pv.title?.runs?.map((r) => r.text).join("") || pv.title?.simpleText || "";
  const thumbs = pv.thumbnail?.thumbnails || [];
  const best = thumbs.length ? thumbs[thumbs.length - 1] : null;
  return {
    id,
    title: String(title).trim(),
    thumbnail: best?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    duration: pv.lengthText?.simpleText || null,
    views: null,
    published: null,
    url: `https://www.youtube.com/watch?v=${id}`,
  };
}

export function fetchPlaylistVideosWithDetails(playlistId, limit = 6, excludeIds = []) {
  const exclude = vipExcludeIds(excludeIds);
  return cachedList(`pl|${playlistId}|${limit}|${[...exclude].sort().join(",")}`,
    () => withDeadline(fetchPlaylistVideosWithDetailsFresh(playlistId, limit, [...exclude])));
}
async function fetchPlaylistVideosWithDetailsFresh(playlistId, limit = 6, excludeIds = []) {
  const url = `https://www.youtube.com/playlist?list=${playlistId}`;
  const res = await fetchWithTimeout(url, { timeout: SHELF_TIMEOUT_MS });
  const html = await res.text();
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const cookie = raw.length ? raw.map((c) => c.split(";")[0]).join("; ") : null;
  const initial = extractInitialData(html);

  const found = [];
  const seen = new Set();
  (function walk(o) {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) return o.forEach(walk);
    if (o.playlistVideoRenderer) {
      const v = parsePlaylistVideo(o.playlistVideoRenderer);
      if (v && !seen.has(v.id)) {
        seen.add(v.id);
        found.push(v);
      }
      return;
    }
    // 新版 lockupViewModel 也支援
    if (o.lockupViewModel) {
      const v = parseLockup(o.lockupViewModel);
      if (
        v &&
        /private video|deleted video|私人影片|已刪除的影片|不公開/i.test(v.title)
      ) {
        return;
      }
      if (v && !seen.has(v.id)) {
        seen.add(v.id);
        found.push(v);
      }
      return;
    }
    for (const k of Object.keys(o)) walk(o[k]);
  })(initial);

  // 排除貴賓專區影片：ID 黑名單（env VIP_VIDEO_IDS + 呼叫端傳入）為主、關鍵字為輔
  const exclude = vipExcludeIds(excludeIds);
  const visible = found.filter((v) => !isVipVideo(v, exclude));
  if (!visible.length) throw new Error("播放清單是空的或抓不到（過濾後無可顯示影片）");
  const top = visible.slice(0, limit + 8); // 簡介命中剔除後遞補
  const details = await Promise.all(
    top.map(async (v) => {
      try {
        return { id: v.id, description: await fetchVideoDescription(v.id, cookie) };
      } catch {
        return { id: v.id, description: null };
      }
    })
  );
  const descMap = new Map(details.map((d) => [d.id, d.description]));
  const out = top.map((v) => ({ ...v, description: descMap.get(v.id) || null }))
    .filter((v) => !isVipVideo(v, exclude)).slice(0, limit);
  if (!out.length) throw new Error("播放清單是空的或抓不到（過濾後無可顯示影片）");
  return out;
}
