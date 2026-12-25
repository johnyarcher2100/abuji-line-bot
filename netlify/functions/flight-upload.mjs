// 飛行影片上傳：瀏覽器直傳 Supabase Storage（不經 Netlify，避免 6MB payload 上限）
// action=prepare：驗證格式/大小 → 回傳簽名上傳網址（2 小時有效）與隨機路徑
// action=sign：上傳完成後 → 回傳 30 天有效的簽名播放連結（private bucket）
// 環境變數沿用專案慣例：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY（只在後端）
// 前置：Supabase 需先建 private bucket「flight-videos」（見 supabase-flight-videos.sql）
import { randomUUID } from "node:crypto";

const BUCKET = "flight-videos";
const MAX_BYTES = 60 * 1024 * 1024; // 720x1280、6Mbps、50 秒約 38MB，留餘裕
const TYPES = { mp4: "video/mp4", webm: "video/webm" };
const SIGN_SECONDS = 30 * 24 * 3600; // 播放連結 30 天

function supabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 未設定");
  const base = url.replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  // 新版 sb_secret_ 金鑰不是 JWT，只能放 apikey header（同 coupon.mjs 慣例）
  const isJwt = key.split(".").length === 3;
  const headers = {
    apikey: key,
    ...(isJwt ? { Authorization: `Bearer ${key}` } : {}),
  };
  return { base, headers };
}

const json = (status, obj) => ({
  statusCode: status,
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify(obj),
});

export async function handler(event) {
  if (event.httpMethod !== "POST") return json(405, { error: "只接受 POST" });
  let body;
  try { body = JSON.parse(event.body || "{}"); }
  catch { return json(400, { error: "請求格式錯誤" }); }

  let sb;
  try { sb = supabase(); }
  catch (e) { return json(500, { error: e.message }); }

  if (body.action === "prepare") {
    const ext = String(body.ext || "").toLowerCase();
    const size = Number(body.size);
    if (!TYPES[ext]) return json(400, { error: "只接受 mp4 / webm 影片" });
    if (!Number.isFinite(size) || size <= 0) return json(400, { error: "檔案大小不正確" });
    if (size > MAX_BYTES)
      return json(413, { error: `影片超過 ${MAX_BYTES / 1048576}MB 上限，無法產生連結` });
    const path = `${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${ext}`;
    const res = await fetch(`${sb.base}/storage/v1/object/upload/sign/${BUCKET}/${path}`, {
      method: "POST",
      headers: { ...sb.headers, "content-type": "application/json" },
      body: "{}",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      const hint = res.status === 404 || /bucket/i.test(JSON.stringify(data))
        ? "（Supabase 尚未建立 flight-videos bucket）" : "";
      return json(502, { error: `取得上傳網址失敗${hint}` });
    }
    const uploadUrl = data.url.startsWith("http")
      ? data.url : `${sb.base}/storage/v1${data.url}`;
    return json(200, { uploadUrl, path });
  }

  if (body.action === "sign") {
    const path = String(body.path || "");
    // 只簽本端點產生的隨機路徑格式，擋路徑穿越與任意檔案簽名
    if (!/^\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.(mp4|webm)$/.test(path))
      return json(400, { error: "檔案路徑不正確" });
    const res = await fetch(`${sb.base}/storage/v1/object/sign/${BUCKET}/${path}`, {
      method: "POST",
      headers: { ...sb.headers, "content-type": "application/json" },
      body: JSON.stringify({ expiresIn: SIGN_SECONDS }),
    });
    const data = await res.json().catch(() => ({}));
    const signed = data.signedURL || data.signedUrl || data.url;
    if (!res.ok || !signed) return json(502, { error: "產生播放連結失敗" });
    const url = signed.startsWith("http") ? signed : `${sb.base}/storage/v1${signed}`;
    return json(200, { url, expiresInDays: 30 });
  }

  return json(400, { error: "未知 action" });
}
