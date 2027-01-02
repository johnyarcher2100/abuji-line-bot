// 做貼圖一頁設定 LIFF 後端：照片+風格+裝扮+場景一次送出，直接觸發既有生成管線
import { getClient } from "./lib/coupon.mjs";
import { ensureStickerUser, buildSubject, signStickerImage, getState,
  PHOTO_STYLES, OUTFITS, SCENES, assertPhotoVignetteGeneration } from "./lib/sticker.mjs";

const LIFF_CHANNEL_ID = "2013509318";
const PHOTO_SUBJECT = "照片裡的主角（照參考照片的長相、髮型固定設計）";
const json = (status, body) => new Response(JSON.stringify(body),
  { status, headers: { "Content-Type": "application/json" } });

async function verifyUser(idToken) {
  if (!idToken) return null;
  const res = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: idToken, client_id: LIFF_CHANNEL_ID }) });
  if (!res.ok) return null;
  return (await res.json()).sub || null;
}

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "method" });
  let body; try { body = await req.json(); } catch { return json(400, { error: "bad json" }); }
  const userId = await verifyUser(body.idToken).catch(() => null);
  if (!userId) return json(401, { error: "unauthorized" });
  const { style, outfit, scene, mode } = body;
  if (!PHOTO_STYLES[style]) return json(400, { error: "請選真人風格" });
  const outfitKeys = Object.keys(OUTFITS).slice(0, 8);
  if (!outfitKeys.includes(outfit)) return json(400, { error: "請選裝扮" });
  if (!SCENES[scene]) return json(400, { error: "請選情境小景" });
  const genMode = mode === "pack40" ? "pack40" : "set";
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(body.photo || "");
  if (!m) return json(400, { error: "請選一張照片" });
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 8 * 1024 * 1024) return json(400, { error: "照片太大了，請選小一點的" });
  if (!process.env.INTERNAL_KEY) return json(500, { error: "生成暫時無法啟動" });
  try {
    const db = getClient();
    await ensureStickerUser(db, userId);
    const recent = await db.select("sticker_sets",
      `line_user_id=eq.${encodeURIComponent(userId)}&select=status,created_at&order=created_at.desc&limit=1`);
    const age = recent?.[0] ? Date.now() - new Date(recent[0].created_at).getTime() : Infinity;
    if (recent?.[0] && recent[0].status !== "failed" && age < 2 * 60 * 1000)
      return json(429, { error: "已經在生成中了，約 1–2 分鐘後到「我的貼圖」看" });
    const allSets = await db.select("sticker_sets", `line_user_id=eq.${encodeURIComponent(userId)}&select=status&limit=100`);
    const usedCount = (allSets || []).filter((x) => x.status !== "failed").length;
    const st = await getState(db, userId).catch(() => null);
    if (usedCount >= 3 + Number(st?.data?.shareBonus || 0))
      return json(429, { error: "免費次數用完了，回聊天室分享好友多送 1 次" });
    // 上傳照片到 sticker-images（與聊天室照片同路徑規則）
    const path = `${userId}/photo-${Date.now()}.png`;
    const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
    const up = await fetch(`${base}/storage/v1/object/sticker-images/${path}`, {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { ...headers, "Content-Type": m[1] === "png" ? "image/png" : "image/jpeg", "x-upsert": "true" },
      body: buf });
    if (!up.ok) throw new Error(`photo upload ${up.status}`);
    const photoUrl = await signStickerImage(path);
    if (!photoUrl) throw new Error("photo sign failed");
    assertPhotoVignetteGeneration({ photoUrl, style, scene, sceneMode: "vignette" });
    const subject = buildSubject({ subject: PHOTO_SUBJECT, style, outfit, scene, sceneMode: "vignette" });
    const rows = await db.insert("sticker_sets", { line_user_id: userId, style,
      prompt: `${genMode === "pack40" ? "【一次打包40】" : ""}【真人照片主角】${subject}`,
      image_count: 0, status: "generating" });
    const setId = rows[0].id;
    const site = (process.env.URL || "https://abuji-line-bot.netlify.app").replace(/\/+$/, "");
    const res = await fetch(`${site}/.netlify/functions/sticker-generate-background`, {
      method: "POST", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", "x-internal-key": process.env.INTERNAL_KEY },
      body: JSON.stringify({ setId, userId, style, subject, mode: genMode, photoUrl, sceneMode: "vignette", scene }) });
    if (res.status !== 202 && !res.ok) {
      await db.update("sticker_sets", `id=eq.${encodeURIComponent(setId)}`,
        { status: "failed", error: `background trigger ${res.status}`, updated_at: new Date().toISOString() }).catch(() => {});
      return json(500, { error: "生成啟動失敗，請稍後再試" });
    }
    return json(200, { ok: true, mode: genMode });
  } catch (e) {
    console.error("create-sticker failed", e.message);
    return json(500, { error: "生成啟動失敗，請稍後再試" });
  }
};
