// 貼圖大亨整合階段 1：核心做貼圖（MiniMax image-01，零依賴 fetch）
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
export const STICKERS_PER_SET = 8;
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
  if (!user) return { error: "找不到使用者" };
  if ((user.credits ?? 0) < STICKERS_PER_SET)
    return { error: `張數不足（剩 ${user.credits ?? 0} 張，每組需要 ${STICKERS_PER_SET} 張）` };
  const daily = user.daily_date === today ? user.daily_count || 0 : 0;
  if (daily >= DAILY_LIMIT)
    return { error: `今天已做 ${DAILY_LIMIT} 組，明天再來喔！` };
  return { user, daily, today };
}

export async function consumeQuota(db, user, daily, today) {
  await db.update("sticker_users", `line_user_id=eq.${encodeURIComponent(user.line_user_id)}`, {
    credits: user.credits - STICKERS_PER_SET,
    daily_count: daily + 1,
    daily_date: today,
    updated_at: new Date().toISOString(),
  });
  await db.insert("sticker_credit_log", {
    line_user_id: user.line_user_id, delta: -STICKERS_PER_SET, reason: "generate_set",
  }).catch(() => {});
}

// ── MiniMax 生圖 ──
export async function generateStickers({ style, subject, fetchImpl = fetch, apiKey = process.env.MINIMAX_API_KEY }) {
  if (!apiKey) throw new Error("MINIMAX_API_KEY 未設定");
  const s = STYLES[style] || STYLES.cute;
  const urls = [];
  // 一次 n=8 同 prompt 會太像；分 8 次帶不同表情（每張 US$0.0035）
  for (const expr of EXPRESSIONS) {
    const res = await fetchImpl("https://api.minimax.io/v1/image_generation", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "image-01",
        prompt: `${subject}, ${expr} expression, ${s.prompt}`.slice(0, 1500),
        aspect_ratio: "1:1",
        n: 1,
        response_format: "url",
      }),
    });
    if (!res.ok) throw new Error(`MiniMax ${res.status}: ${await res.text()}`);
    const data = await res.json();
    const url = data?.data?.image_urls?.[0];
    if (!url) throw new Error(`MiniMax 無圖片回傳: ${JSON.stringify(data?.base_resp || {})}`);
    urls.push(url);
  }
  return urls;
}

// 下載生成圖並存進 Supabase private bucket sticker-images，回傳 signed URL（7 天）
export async function storeStickerImage(url, path, fetchImpl = fetch) {
  const base = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  const headers = { apikey: key, ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) };
  const img = await fetchImpl(url);
  if (!img.ok) throw new Error(`download sticker ${img.status}`);
  const buf = Buffer.from(await img.arrayBuffer());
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
