// 貼圖大亨整合階段 1：核心做貼圖（MiniMax-H3-Image，零依賴 fetch）
// 環境變數：MINIMAX_API_KEY（Netlify 後台）、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY
// 原則：本模組任何錯誤都只影響貼圖功能，不影響分類/coupon/貴賓等既有路徑。

export const STYLES = {
  cute: { label: "🥰 可愛風", prompt: "cute chibi sticker style, soft pastel colors, big eyes, white outline, transparent-looking plain white background, LINE sticker" },
  anime: { label: "🎌 動漫風", prompt: "Japanese anime sticker style, vibrant colors, clean line art, white outline, plain white background, LINE sticker" },
  funny: { label: "🤣 搞笑風", prompt: "funny exaggerated meme sticker style, bold expressions, white outline, plain white background, LINE sticker" },
  pixel: { label: "👾 像素風", prompt: "retro pixel art sticker style, 16-bit game sprite, white outline, plain white background, LINE sticker" },
  simple: { label: "✨ 簡約風", prompt: "minimalist flat illustration sticker style, simple shapes, soft colors, white outline, plain white background, LINE sticker" },
  cool: { label: "😎 酷炫風", prompt: "cool street style sticker, sunglasses, bold neon accents, white outline, plain white background, LINE sticker" },
};
export const STICKERS_PER_SET = 2;
export const DAILY_LIMIT = 3; // 每人每天最多 3 組，控制 AI 費用

const EXPRESSIONS = ["happy smiling", "laughing", "thumbs up OK", "thank you bowing", "surprised wow", "sleepy tired", "cheering excited", "love heart eyes"];

// ── Supabase（沿用 coupon 的 client 介面：select/insert/upsert/update）──
export async function ensureStickerUser(db, userId) {
  const rows = await db.select("sticker_users", `line_user_id=eq.${encodeURIComponent(userId)}`);
  if (rows?.length) return rows[0];
  const inserted = await db.insert("sticker_users", { line_user_id: userId });
  return inserted[0];
}

export async function getState(db, userId) {
  const rows = await db.select("sticker_state", `line_user_id=eq.${encodeURIComponent(userId)}`);
  return rows?.[0] || null;
}
export async function setState(db, userId, step, data = {}) {
  await db.upsert("sticker_state",
    { line_user_id: userId, step, data, updated_at: new Date().toISOString() },
    "line_user_id");
}
export async function clearState(db, userId) {
  await db.upsert("sticker_state",
    { line_user_id: userId, step: null, data: {}, updated_at: new Date().toISOString() },
    "line_user_id");
}

// 檢查額度：credits 足夠且未超每日上限；通過回傳 user，否則回傳 {error}
export function checkQuota(user, today = new Date().toISOString().slice(0, 10)) {
  return { user, daily: 0, today }; // 不做額度系統，自由生成
}

export async function consumeQuota() { /* 不扣額度 */ }

// ── MiniMax 生圖 ──
export async function generateStickers({ style, subject, fetchImpl = fetch }) {
  const apiKey = process.env.NEW_API_KEY || process.env.AI_IMAGE_API_KEY;
  if (!apiKey) throw new Error("NEW_API_KEY 未設定");
  const base = (process.env.AI_IMAGE_API_URL || "https://tbnx.plus7.plus").replace(/\/+$/, "").replace(/\/v1$/, "");
  const s = STYLES[style] || STYLES.cute;
  const promptFor = (expr) =>
    `A single LINE sticker image: ${subject}, ${expr} expression, ${s.prompt}`;
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };

  // 中轉站各端點支援不一：先用第一張探測可用接法，再並行生成其餘 7 張，
  // 避免每一輪都要重新部署測試。
  const attempts = [
    { name: "images gpt-image-2", run: async (expr) => {
        const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST", headers,
          body: JSON.stringify({ model: "gpt-image-2", prompt: promptFor(expr), size: "1024x1024", n: 1 }) });
        return parseImageResponse(res);
      } },
    { name: "images gpt-image-2.5-flare", run: async (expr) => {
        const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST", headers,
          body: JSON.stringify({ model: "gpt-image-2.5-flare", prompt: promptFor(expr), size: "1024x1024", n: 1 }) });
        return parseImageResponse(res);
      } },
    { name: "images gpt-image-2.5", run: async (expr) => {
        const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST", headers,
          body: JSON.stringify({ model: "gpt-image-2.5", prompt: promptFor(expr), size: "1024x1024", n: 1 }) });
        return parseImageResponse(res);
      } },
    { name: "images gpt-image-2.6-flare", run: async (expr) => {
        const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST", headers,
          body: JSON.stringify({ model: "gpt-image-2.6-flare", prompt: promptFor(expr), size: "1024x1024", n: 1 }) });
        return parseImageResponse(res);
      } },
    { name: "images gpt-image-2.5-sunburst", run: async (expr) => {
        const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST", headers,
          body: JSON.stringify({ model: "gpt-image-2.5-sunburst", prompt: promptFor(expr), size: "1024x1024", n: 1 }) });
        return parseImageResponse(res);
      } },
    { name: "images grok-imagine-image", run: async (expr) => {
        const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST", headers,
          body: JSON.stringify({ model: "grok-imagine-image", prompt: promptFor(expr), size: "1024x1024", n: 1 }) });
        return parseImageResponse(res);
      } }
  ];

  let winner = null, firstUrl = null, errors = [];
  for (const a of attempts) {
    try { firstUrl = await a.run(EXPRESSIONS[0]); winner = a; break; }
    catch (e) { errors.push(`${a.name}: ${e.message}`); }
  }
  if (!winner) throw new Error(`所有生圖接法都失敗 | ${errors.join(" | ")}`);
  console.log("sticker method:", winner.name);

  const settled = await Promise.allSettled(
    EXPRESSIONS.slice(1, STICKERS_PER_SET).map((expr) => winner.run(expr)));
  const urls = [firstUrl, ...settled.filter((r) => r.status === "fulfilled").map((r) => r.value)];
  return urls;
}

async function parseImageResponse(res) {
  if (!res.ok) throw new Error(`Relay ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const item = data?.data?.[0];
  const imgOut = (data?.output || []).find((o) => o.type === "image_generation_call");
  const url = (imgOut?.result ? `data:image/png;base64,${imgOut.result}` : null)
    || item?.url || (item?.b64_json ? `data:image/png;base64,${item.b64_json}` : null)
    || extractImage(data?.choices?.[0]?.message?.content);
  if (!url) throw new Error(`無圖片回傳: ${JSON.stringify(data).slice(0, 300)}`);
  return url;
}

export function extractImage(content) {
  if (Array.isArray(content)) {
    for (const item of content) {
      if (item.type === "image_url" && item.image_url) return item.image_url.url || item.image_url;
      if (item.type === "image" && item.image?.url) return item.image.url;
      const inline = item.inline_data || item.inlineData;
      if (inline?.data) return `data:${inline.mime_type || inline.mimeType || "image/png"};base64,${inline.data}`;
    }
  }
  if (typeof content === "string") {
    if (content.startsWith("data:image")) return content;
    const md = content.match(/!\[.*?\]\((https?:\/\/[^\s)]+)\)/);
    if (md) return md[1];
    const url = content.match(/(https?:\/\/[^\s]+\.(?:png|jpe?g|webp))/i);
    if (url) return url[1];
    const b64 = content.match(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/);
    if (b64) return b64[0];
  }
  return null;
}

// 下載生成圖並存進 Supabase private bucket sticker-images，回傳 signed URL（7 天）
export async function storeStickerImage(url, path, fetchImpl = fetch) {
  const base = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  const headers = { apikey: key, ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) };
  let buf;
  if (url.startsWith("data:image")) {
    buf = Buffer.from(url.split(",")[1], "base64");
  } else {
    const img = await fetchImpl(url);
    if (!img.ok) throw new Error(`download sticker ${img.status}`);
    buf = Buffer.from(await img.arrayBuffer());
  }
  const up = await fetchImpl(`${base}/storage/v1/object/sticker-images/${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "image/png", "x-upsert": "true" },
    body: buf,
  });
  if (!up.ok) throw new Error(`storage upload ${up.status}: ${await up.text()}`);
  const sign = await fetchImpl(`${base}/storage/v1/object/sign/sticker-images/${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: 7 * 24 * 3600 }),
  });
  if (!sign.ok) throw new Error(`storage sign ${sign.status}`);
  const data = await sign.json();
  const signed = data.signedURL || data.signedUrl;
  return signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`;
}

export function styleQuickReply() {
  return {
    items: Object.entries(STYLES).map(([key, s]) => ({
      type: "action",
      action: { type: "postback", label: s.label, data: `sticker:style:${key}`, displayText: s.label },
    })),
  };
}

// ── 引導式選擇（少打字）：主角 → 裝扮 → 場景 ──
export const GUIDED_STEPS = [
  { key: "subject", question: "選一個主角（也可以自己打字輸入）：",
    options: ["一隻橘貓", "一隻柴犬", "上班族大叔", "可愛女孩", "小機器人", "一隻熊貓"] },
  { key: "outfit", question: "加什麼裝扮？",
    options: ["戴墨鏡", "穿西裝打領帶", "戴聖誕帽", "圍著圍巾", "穿運動服", "不加裝扮"] },
  { key: "scene", question: "最後選場景氛圍：",
    options: ["辦公室", "海邊度假", "咖啡廳", "星空下", "櫻花樹下", "純白背景"] },
];
export function guidedQuickReply(stepIdx) {
  const step = GUIDED_STEPS[stepIdx];
  return { items: [
    ...step.options.map((o) => ({ type: "action", action: {
      type: "postback", label: o.slice(0, 20),
      data: `sticker:pick:${stepIdx}:${encodeURIComponent(o)}`, displayText: o } })),
    { type: "action", action: { type: "postback", label: "✏️ 自己輸入",
      data: `sticker:custom:${stepIdx}`, displayText: "自己輸入" } },
  ]};
}
export function buildSubject(data) {
  return [data.subject, data.outfit && data.outfit !== "不加裝扮" ? data.outfit : "",
          data.scene && data.scene !== "純白背景" ? `在${data.scene}` : ""]
    .filter(Boolean).join("，");
}

// 取得已存圖片的 signed URL（7 天）
export async function signStickerImage(path, fetchImpl = fetch) {
  const base = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  const headers = { apikey: key, "Content-Type": "application/json",
    ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) };
  const sign = await fetchImpl(`${base}/storage/v1/object/sign/sticker-images/${path}`, {
    method: "POST", headers, body: JSON.stringify({ expiresIn: 7 * 24 * 3600 }),
  });
  if (!sign.ok) throw new Error(`storage sign ${sign.status}`);
  const data = await sign.json();
  const signed = data.signedURL || data.signedUrl;
  return signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`;
}
