// 阿布吉 LINE webhook (Netlify Function)
// 環境變數（在 Netlify 後台設定，不要寫進程式碼）：
//   LINE_CHANNEL_SECRET        驗證 LINE 簽章
//   LINE_CHANNEL_ACCESS_TOKEN  呼叫 Messaging API 回覆
import crypto from "node:crypto";
import replies from "../../config/replies.json" with { type: "json" };
import {
  fetchHotVideosWithDetails,
  fetchPlaylistVideosWithDetails,
} from "./lib/youtube.mjs";
import {
  buildHotVideosCarousel,
  buildEmptyMessage,
  buildErrorMessage,
} from "./lib/flex.mjs";

const SECRET = process.env.LINE_CHANNEL_SECRET;
const TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;

function verifySignature(rawBody, signature) {
  if (!SECRET || !signature) return false;
  const expected = crypto
    .createHmac("sha256", SECRET)
    .update(rawBody)
    .digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function quickReplyItems() {
  return (replies.quickReplies || []).map((q) => {
    // 支援兩種形狀：
    //   {"label":"...","action":{"type":"uri","uri":"..."}}  → 點了直接開連結
    //   {"label":"...","text":"..."}                        → 點了送出這句話
    if (q.action) {
      return { type: "action", action: { label: q.label, ...q.action } };
    }
    return {
      type: "action",
      action: { type: "message", label: q.label, text: q.text },
    };
  });
}

async function reply(replyToken, text, withQuickReply = false) {
  const res = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [
        {
          type: "text",
          text,
          ...(withQuickReply
            ? { quickReply: { items: quickReplyItems() } }
            : {}),
        },
      ],
    }),
  });
  if (!res.ok) {
    console.error("LINE reply failed", res.status, await res.text());
  }
}

// 回覆 Flex Message（Carousel）
async function replyFlex(replyToken, flex, introText = null) {
  const res = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [
        ...(introText ? [{ type: "text", text: introText }] : []),
        // 輪播卡下方也附 Quick Reply，讓沒興趣的人有其他選項
        { ...flex, quickReply: { items: quickReplyItems() } },
      ],
    }),
  });
  if (!res.ok) {
    console.error("LINE flex reply failed", res.status, await res.text());
  }
}

// 熱門影片 → Flex Message Carousel
//
// 這段會打 YouTube（1～3 秒），但 LINE 要求 webhook 3 秒內回應。
// 所以回覆流程分兩段：
//   1. webhook 立刻回 200（LINE 的 reply token 有 1 分鐘效期，夠用）
//   2. 背景繼續抓資料、抓完才呼叫 LINE reply API
// 用 context.waitUntil 讓 Netlify 保證背景工作做完再凍結函式。
async function handleHotVideos(replyToken, context) {
  const hot = replies.hotVideos || {};

  const work = (async () => {
    try {
      const videos = await fetchHotVideosWithDetails(
        hot.channelUrl,
        hot.shelfTitle || "熱門影片",
        hot.limit || 6
      );
      if (!videos.length) {
        await reply(replyToken, buildEmptyMessage().text);
        return;
      }
      await replyFlex(
        replyToken,
        buildHotVideosCarousel(videos, hot.altText || "熱門影片", hot.moreCard || null),
        "🔥 熱門影片來了！左右滑動挑喜歡的，最後一格可以看更多。\n看完想換分類，點下方按鈕就好。"
      );
    } catch (err) {
      // 抓取失敗不讓機器人壞掉，退回文字訊息並附上頻道連結
      console.error("hot videos failed", err.message);
      await reply(replyToken, buildErrorMessage(hot.channelUrl).text);
    }
  })();

  // 有 waitUntil 就交給 Netlify 保管，沒有就直接放著跑
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(work);
  }
}



// 分類播放清單（愛旅行等）→ Flex Carousel，格式與熱門影片相同
async function handleCategory(replyToken, context, name) {
  const cat = (replies.categories || {})[name] || {};
  const work = (async () => {
    try {
      const vipIds = ((replies.vip || {}).videos || [])
        .map(youtubeId)
        .filter(Boolean);
      const videos = await fetchPlaylistVideosWithDetails(
        cat.playlistId,
        cat.limit || 6,
        vipIds
      );
      if (!videos.length) {
        await reply(replyToken, `🎬 ${name}\n${cat.playlistUrl || ""}`, true);
        return;
      }
      await replyFlex(
        replyToken,
        buildHotVideosCarousel(videos, cat.altText || name, cat.moreCard || null),
        `🎬 ${name}的影片來了！左右滑動挑喜歡的，最後一格「其他影片」有完整播放清單。\n想看別的分類，點下方按鈕切換。`
      );
    } catch (err) {
      console.error("category videos failed", name, err.message);
      await reply(replyToken, `🎬 ${name}\n${cat.playlistUrl || ""}`, true);
    }
  })();
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(work);
  }
}

// ─────────────────────────────────────────────
// 貴賓專區：謎題（8 位日期數字）→ Flex Carousel
// 卡片格式與熱門影片相同（buildHotVideosCarousel）
// ─────────────────────────────────────────────
function youtubeId(url) {
  const m = String(url || "").match(/(?:youtu\.be\/|v=)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

async function fetchOEmbedTitle(url) {
  try {
    const res = await fetch(
      "https://www.youtube.com/oembed?format=json&url=" +
        encodeURIComponent(url)
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.title || null;
  } catch {
    return null;
  }
}

async function handleVip(replyToken, context) {
  const vip = replies.vip || {};
  const work = (async () => {
    try {
      const urls = vip.videos || [];
      const videos = await Promise.all(
        urls.map(async (url, i) => {
          const id = youtubeId(url);
          const title =
            (await fetchOEmbedTitle(url)) || `貴賓影片 ${i + 1}`;
          return {
            title,
            url,
            thumbnail: id
              ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
              : null,
          };
        })
      );
      await replyFlex(
        replyToken,
        buildHotVideosCarousel(videos, vip.altText || "貴賓專區影片"),
        "🎉 答對了！歡迎來到貴賓專區，這是那趟旅程的影片，左右滑動慢慢看。"
      );
    } catch (err) {
      console.error("vip carousel failed", err.message);
      await reply(replyToken, "👑 貴賓專區暫時無法開啟，請稍後再試。", true);
    }
  })();
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(work);
  }
}

// ─────────────────────────────────────────────
// 關鍵字比對
// ─────────────────────────────────────────────
// 影片分類用「包含」比對（exact: false）：
//   使用者會打「我想看愛旅行」，所以要能命中
// 其他關鍵字用「完全比對」：
//   避免「我今天很開心」誤中「今天」這類狀況
const EXACT_RULES = replies.keywords.filter(
  (r) => r.exact !== false && !r.flex
);
const CONTAINS_RULES = replies.keywords.filter(
  (r) => r.exact === false && !r.flex
);

// 需要回 Flex Message Carousel 的關鍵字
const FLEX_RULES = replies.keywords.filter((r) => r.flex);

function normalize(text) {
  return String(text || "")
    .trim()
    .replace(/\s+/g, "");
}

function matchExact(text) {
  const t = normalize(text);
  for (const rule of EXACT_RULES) {
    if (rule.match.some((k) => normalize(k) === t)) return rule.reply;
  }
  return null;
}

function matchContains(text) {
  const t = normalize(text);
  for (const rule of CONTAINS_RULES) {
    if (rule.match.some((k) => t.includes(normalize(k)))) return rule.reply;
  }
  return null;
}

// 命中 Flex 關鍵字 → 回傳關鍵字名稱
function matchFlex(text) {
  const t = normalize(text);
  for (const rule of FLEX_RULES) {
    const hit =
      rule.exact === false
        ? rule.match.some((k) => t.includes(normalize(k)))
        : rule.match.some((k) => normalize(k) === t);
    if (hit) return rule;
  }
  return null;
}

function pickReply(text) {
  const raw = String(text || "").trim();
  if (!raw) return { text: replies.defaultReply, quick: true };

  // 1. 功能選單
  const menuHit = (replies.menuKeywords || []).some(
    (k) => normalize(k) === normalize(raw)
  );
  if (menuHit) return { text: replies.menuText, quick: true };

  // 1.5 貴賓專區謎題
  const vip = replies.vip || {};
  if (normalize(raw) === "貴賓") {
    return { text: vip.question || "請輸入 8 個數字", quick: false };
  }
  if (/^\d{8}$/.test(normalize(raw))) {
    if (normalize(raw) === String(vip.answer || "")) {
      return { flex: "vip", quick: false };
    }
    return { text: vip.wrong || "日期不正確", quick: true };
  }

  // 2. Flex Message（熱門影片）→ 由呼叫端另外處理
  const flex = matchFlex(raw);
  if (flex) return { flex: flex.flex, quick: false };

  // 3. 靜態關鍵字 — 完全比對
  const exact = matchExact(raw);
  if (exact) return { text: exact, quick: true };

  // 4. 靜態關鍵字 — 包含比對（影片分類）
  const contains = matchContains(raw);
  if (contains) return { text: contains, quick: true };

  // 5. 預設回覆
  return { text: replies.defaultReply, quick: true };
}

export default async (req, context) => {
  if (req.method !== "POST") {
    return new Response("ok", { status: 200 });
  }
  const rawBody = await req.text();
  const signature = req.headers.get("x-line-signature");
  if (!verifySignature(rawBody, signature)) {
    return new Response("invalid signature", { status: 401 });
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return new Response("bad json", { status: 400 });
  }

  // LINE 的 Verify 請求 events 是空陣列，直接回 200
  const events = body.events || [];
  await Promise.all(
    events.map(async (event) => {
      if (!event.replyToken) return;
      if (event.type === "follow") {
        await reply(event.replyToken, replies.greeting, true);
      } else if (event.type === "message" && event.message?.type === "text") {
        const r = pickReply(event.message.text);
        if (r.flex === "vip") {
          await handleVip(event.replyToken, context);
        } else if (r.flex && r.flex.startsWith("category:")) {
          await handleCategory(event.replyToken, context, r.flex.slice(9));
        } else if (r.flex) {
          // 熱門影片要抓 YouTube，放到背景跑，webhook 立刻回應
          await handleHotVideos(event.replyToken, context);
        } else {
          await reply(event.replyToken, r.text, r.quick);
        }
      } else if (event.type === "postback") {
        const r = pickReply(event.postback?.data || "");
        if (r.flex === "vip") {
          await handleVip(event.replyToken, context);
        } else if (r.flex && r.flex.startsWith("category:")) {
          await handleCategory(event.replyToken, context, r.flex.slice(9));
        } else if (r.flex) {
          await handleHotVideos(event.replyToken, context);
        } else {
          await reply(event.replyToken, r.text, r.quick);
        }
      }
    })
  );

  return new Response("ok", { status: 200 });
};
