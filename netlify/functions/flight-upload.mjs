// 飛行影片上傳：瀏覽器直傳 Supabase Storage（不經 Netlify，避免 6MB payload 上限）
// action=prepare：驗證格式/大小 → 回傳簽名上傳網址、隨機路徑與一次性 uploadToken
// action=sign：需帶 prepare 發的 uploadToken（HMAC 簽名、綁路徑、2 小時效期、
//   最多續簽 5 次，每次回新 token）→ 回傳 30 天有效的簽名播放連結（private bucket）
// action=cleanup：header x-internal-key=env INTERNAL_KEY → 刪除 30 天前日期資料夾的影片
//   （也可改用 Supabase lifecycle / pg_cron 排程打此 action；程式面清理函數在此）
// 環境變數：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY、FLIGHT_UPLOAD_SECRET（簽 token，
//   未設 fail-closed 全停用）、INTERNAL_KEY（cleanup 用）
// 前端配合（hiking3d.html 需同步改，另一包處理）：prepare 回傳的 uploadToken 要保存，
//   sign 時原樣帶回 {action:"sign", path, uploadToken}，並用回傳的新 uploadToken 覆蓋保存。
// 前置：Supabase 需先建 private bucket「flight-videos」（見 supabase/flight-videos.sql）
import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";

const BUCKET = "flight-videos";
const MAX_BYTES = 60 * 1024 * 1024;
const TYPES = { mp4: "video/mp4", webm: "video/webm" };
const SIGN_SECONDS = 30 * 24 * 3600;
const TOKEN_TTL_MS = 2 * 3600 * 1000;
const MAX_SIGNS = 5;
const RETENTION_DAYS = 30;

function supabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 未設定");
  const base = url.replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const isJwt = key.split(".").length === 3;
  const headers = { apikey: key, ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) };
  return { base, headers };
}
const json = (status, obj) => ({
  statusCode: status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  body: JSON.stringify(obj),
});

export function issueToken(secret, path, signCount = 0, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ p: path, e: now + TOKEN_TTL_MS, n: signCount })).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
export function verifyToken(secret, token, path, now = Date.now()) {
  if (!secret || !token) return null;
  const [payload, sig] = String(token).split(".");
  if (!payload || !sig) return null;
  const expect = createHmac("sha256", secret).update(payload).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expect);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, "base64url").toString()); } catch { return null; }
  if (data.p !== path || !(data.e > now)) return null;
  return data;
}

const hits = new Map();
export function rateLimited(ip, action, now = Date.now()) {
  const limit = action === "prepare" ? 10 : 30;
  const key = `${ip}|${action}`;
  const arr = (hits.get(key) || []).filter((t) => now - t < 3600000);
  arr.push(now); hits.set(key, arr);
  if (hits.size > 1000) hits.delete(hits.keys().next().value);
  return arr.length > limit;
}

export async function cleanupOldFlightVideos(sb, now = Date.now()) {
  const cutoff = new Date(now - RETENTION_DAYS * 864e5).toISOString().slice(0, 10);
  const list = async (prefix) => {
    const res = await fetch(`${sb.base}/storage/v1/object/list/${BUCKET}`, {
      method: "POST", signal: AbortSignal.timeout(10000),
      headers: { ...sb.headers, "content-type": "application/json" },
      body: JSON.stringify({ prefix, limit: 1000 }),
    });
    if (!res.ok) throw new Error(`storage list ${res.status}`);
    return res.json();
  };
  const folders = await list("");
  let deleted = 0;
  for (const f of folders || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.name || "") || f.name >= cutoff) continue;
    const files = await list(f.name);
    const paths = (files || []).map((x) => `${f.name}/${x.name}`);
    if (!paths.length) continue;
    const res = await fetch(`${sb.base}/storage/v1/object/${BUCKET}`, {
      method: "DELETE", signal: AbortSignal.timeout(10000),
      headers: { ...sb.headers, "content-type": "application/json" },
      body: JSON.stringify({ prefixes: paths }),
    });
    if (res.ok) deleted += paths.length;
  }
  return { cutoff, deleted };
}

export async function handler(event) {
  if (event.httpMethod !== "POST") return json(405, { error: "只接受 POST" });
  const secret = (process.env.FLIGHT_UPLOAD_SECRET || "").trim();
  if (!secret) return json(503, { error: "FLIGHT_UPLOAD_SECRET 未設定，上傳停用" });
  let body;
  try { body = JSON.parse(event.body || "{}"); }
  catch { return json(400, { error: "請求格式錯誤" }); }
  const ip = event.headers?.["x-nf-client-connection-ip"] ||
    String(event.headers?.["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if ((body.action === "prepare" || body.action === "sign") && rateLimited(ip, body.action))
    return json(429, { error: "請求太頻繁，請稍後再試" });
  let sb;
  try { sb = supabase(); }
  catch (e) { return json(500, { error: e.message }); }

  if (body.action === "cleanup") {
    const internal = (process.env.INTERNAL_KEY || "").trim();
    const given = String(event.headers?.["x-internal-key"] || "");
    const a = Buffer.from(given), b = Buffer.from(internal);
    if (!internal || a.length !== b.length || !timingSafeEqual(a, b))
      return json(401, { error: "unauthorized" });
    try { return json(200, { ok: true, ...(await cleanupOldFlightVideos(sb)) }); }
    catch (e) { return json(502, { error: `清理失敗：${e.message}` }); }
  }

  if (body.action === "prepare") {
    const ext = String(body.ext || "").toLowerCase();
    const size = Number(body.size);
    if (!TYPES[ext]) return json(400, { error: "只接受 mp4 / webm 影片" });
    if (!Number.isFinite(size) || size <= 0) return json(400, { error: "檔案大小不正確" });
    if (size > MAX_BYTES)
      return json(413, { error: `影片超過 ${MAX_BYTES / 1048576}MB 上限，無法產生連結` });
    const path = `${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${ext}`;
    const res = await fetch(`${sb.base}/storage/v1/object/upload/sign/${BUCKET}/${path}`, {
      method: "POST", signal: AbortSignal.timeout(10000),
      headers: { ...sb.headers, "content-type": "application/json" },
      body: "{}",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      const hint = res.status === 404 || /bucket/i.test(JSON.stringify(data))
        ? "（Supabase 尚未建立 flight-videos bucket）" : "";
      return json(502, { error: `取得上傳網址失敗${hint}` });
    }
    const uploadUrl = data.url.startsWith("http") ? data.url : `${sb.base}/storage/v1${data.url}`;
    return json(200, { uploadUrl, path, uploadToken: issueToken(secret, path) });
  }

  if (body.action === "sign") {
    const path = String(body.path || "");
    if (!/^\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.(mp4|webm)$/.test(path))
      return json(400, { error: "檔案路徑不正確" });
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 864e5).toISOString().slice(0, 10);
    if (path.slice(0, 10) < cutoff) return json(410, { error: "影片已超過 30 天保留期" });
    const token = verifyToken(secret, body.uploadToken, path);
    if (!token) return json(401, { error: "uploadToken 無效或已過期，請重新上傳" });
    if ((token.n || 0) >= MAX_SIGNS) return json(429, { error: "續簽次數已達上限" });
    const res = await fetch(`${sb.base}/storage/v1/object/sign/${BUCKET}/${path}`, {
      method: "POST", signal: AbortSignal.timeout(10000),
      headers: { ...sb.headers, "content-type": "application/json" },
      body: JSON.stringify({ expiresIn: SIGN_SECONDS }),
    });
    const data = await res.json().catch(() => ({}));
    const signed = data.signedURL || data.signedUrl || data.url;
    if (!res.ok || !signed) return json(502, { error: "產生播放連結失敗" });
    const url = signed.startsWith("http") ? signed : `${sb.base}/storage/v1${signed}`;
    return json(200, { url, expiresInDays: 30, uploadToken: issueToken(secret, path, (token.n || 0) + 1) });
  }

  return json(400, { error: "未知 action" });
}
