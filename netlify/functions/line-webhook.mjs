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

async function reply(replyToken, text) {
  const res = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [{ type: "text", text }],
    }),
  });
  if (!res.ok) {
    console.error("LINE reply failed", res.status, await res.text());
  }
}

function pickReply(text) {
  const t = (text || "").trim();
  for (const rule of replies.keywords) {
    if (rule.match.some((k) => t.includes(k))) return rule.reply;
  }
  return replies.defaultReply;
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
        await reply(event.replyToken, replies.greeting);
      } else if (event.type === "message" && event.message?.type === "text") {
        await reply(event.replyToken, pickReply(event.message.text));
      } else if (event.type === "postback") {
        await reply(event.replyToken, pickReply(event.postback?.data || ""));
      }
    })
  );

  return new Response("ok", { status: 200 });
};
