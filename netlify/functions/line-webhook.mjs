// 阿布吉 LINE webhook (Netlify Function)
// 環境變數（在 Netlify 後台設定，不要寫進程式碼）：
//   LINE_CHANNEL_SECRET        驗證 LINE 簽章
//   LINE_CHANNEL_ACCESS_TOKEN  呼叫 Messaging API 回覆
import crypto from "node:crypto";
import replies from "../../config/replies.json" with { type: "json" };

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

// ─────────────────────────────────────────────
// 關鍵字比對
// ─────────────────────────────────────────────
// 影片分類用「包含」比對（exact: false）：
//   使用者會打「我想看愛旅行」，所以要能命中
// 其他關鍵字用「完全比對」：
//   避免「我今天很開心」誤中「今天」這類狀況
const EXACT_RULES = replies.keywords.filter((r) => r.exact !== false);
const CONTAINS_RULES = replies.keywords.filter((r) => r.exact === false);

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

function pickReply(text) {
  const raw = String(text || "").trim();
  if (!raw) return { text: replies.defaultReply, quick: true };

  // 1. 功能選單
  const menuHit = (replies.menuKeywords || []).some(
    (k) => normalize(k) === normalize(raw)
  );
  if (menuHit) return { text: replies.menuText, quick: true };

  // 2. 靜態關鍵字 — 完全比對
  const exact = matchExact(raw);
  if (exact) return { text: exact, quick: true };

  // 3. 靜態關鍵字 — 包含比對（影片分類）
  const contains = matchContains(raw);
  if (contains) return { text: contains, quick: true };

  // 4. 預設回覆
  return { text: replies.defaultReply, quick: true };
}

export default async (req) => {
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
        await reply(event.replyToken, r.text, r.quick);
      } else if (event.type === "postback") {
        const r = pickReply(event.postback?.data || "");
        await reply(event.replyToken, r.text, r.quick);
      }
    })
  );

  return new Response("ok", { status: 200 });
};
