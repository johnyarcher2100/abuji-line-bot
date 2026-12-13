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
  return (replies.quickReplies || []).map((q) => ({
    type: "action",
    action: { type: "message", label: q.label, text: q.text },
  }));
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

function pickReply(text) {
  const t = (text || "").trim();
  if ((replies.menuKeywords || []).some((k) => t === k || t.includes(k))) {
    return { text: replies.menuText, quick: true };
  }
  for (const rule of replies.keywords) {
    if (rule.match.some((k) => t.includes(k))) {
      return { text: rule.reply, quick: true };
    }
  }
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
