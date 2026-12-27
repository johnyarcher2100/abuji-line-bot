// 模型實測端點（一次性診斷用）：驗證中轉站金鑰分組能否調用 gpt-image-2.6
// 安全：POST + header x-internal-key（env INTERNAL_KEY，與管理密碼分開；未設 fail-closed）+ 每IP rate limit
//       prompt 寫死、model/size 白名單，未授權一律 401，不會被公開刷額度。
// 行為：依序嘗試（最多 3 次），一次抓齊診斷，不用反覆 push 猜：
//   1) gpt-image-2.6 @ 320x270（LINE 動態貼圖尺寸）
//   2) 若錯誤看起來是 size 問題 → gpt-image-2.6 @ 320x272 → 再不行 @ 1024x1024
//   3) 若錯誤看起來是 model 不存在/分組未開通 → 改試 2.6-flare、2.6-sunburst @ 320x270
// 回傳 JSON：每次嘗試的 model/size/HTTP 狀態/錯誤原文/usage/耗時，
//   成功時附 imageBase64、實際 PNG 尺寸（解析 IHDR）、檔案大小。
// 注意：本端點不影響正式做貼圖路徑（仍寫死 gpt-image-2）；測完可刪此檔。
import crypto from "node:crypto";

const INTERNAL_KEY = process.env.INTERNAL_KEY;
const ALLOWED_MODELS = ["gpt-image-2.6", "gpt-image-2.6-flare", "gpt-image-2.6-sunburst", "gpt-image-2"];
const ALLOWED_SIZES = ["320x270", "320x272", "1024x1024"];
const PROMPT =
  "一張 LINE 貼圖風格的插圖：一隻可愛的柴犬開心地揮手，旁邊有大大的繁體中文文字「測試」，白色背景，角色置中，邊緣乾淨，扁平插畫風。";
const TIMEOUT_MS = 28000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function authorized(req) {
  if (!INTERNAL_KEY) return false;
  const a = Buffer.from(req.headers.get("x-internal-key") || "");
  const b = Buffer.from(INTERNAL_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// rate limit：每 IP 10 分鐘最多 5 次（本端點會真的花生圖額度，記憶體計數、冷啟動重置）
const hits = new Map();
export function rateLimited(ip, now = Date.now()) {
  const arr = (hits.get(ip) || []).filter((t) => now - t < 600000);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 500) hits.delete(hits.keys().next().value);
  return arr.length > 5;
}
// 解析 PNG IHDR 取得實際寬高；非 PNG 回 null
export function pngSize(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf.readUInt32BE(0) !== 0x89504e47) return null; // PNG signature 前 4 bytes
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
export function classifyError(status, text) {
  const t = String(text || "").toLowerCase();
  if (/model_not_found|unknown model|no such model|model.*not.*(found|exist|support)|not supported model|無.*模型|模型.*不存在/.test(t))
    return "model";
  if (/size|dimension|width|height|resolution|invalid.*(image|parameter)|尺寸/.test(t)) return "size";
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate";
  return "other";
}

async function attempt(base, apiKey, model, size) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/v1/images/generations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, prompt: PROMPT, size, n: 1 }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* 非 JSON 錯誤頁 */ }
    const elapsedMs = Date.now() - started;
    if (!res.ok) {
      return {
        model, size, ok: false, httpStatus: res.status, elapsedMs,
        errorKind: classifyError(res.status, text),
        error: (data?.error?.message || data?.error?.code || text || "").toString().slice(0, 1000),
        raw: text.slice(0, 1000),
      };
    }
    const b64 = data?.data?.[0]?.b64_json || null;
    const url = data?.data?.[0]?.url || null;
    let actual = null, bytes = null;
    if (b64) {
      const buf = Buffer.from(b64, "base64");
      bytes = buf.length;
      actual = pngSize(buf);
    }
    return {
      model, size, ok: true, httpStatus: res.status, elapsedMs,
      usage: data?.usage || null,
      imageBytes: bytes,
      actualSize: actual ? `${actual.width}x${actual.height}` : null,
      sizeMatchesRequest: actual ? `${actual.width}x${actual.height}` === size : null,
      imageUrl: url,
      imageBase64: b64,
    };
  } catch (err) {
    return {
      model, size, ok: false, httpStatus: null, elapsedMs: Date.now() - started,
      errorKind: err?.name === "AbortError" ? "timeout" : "network",
      error: String(err?.message || err).slice(0, 1000),
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!INTERNAL_KEY) return json({ error: "INTERNAL_KEY 未設定，端點停用" }, 503);
  const ip = req.headers.get("x-nf-client-connection-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  if (rateLimited(ip)) return json({ error: "too many requests" }, 429);
  if (!authorized(req)) return json({ error: "unauthorized" }, 401);

  const apiKey = process.env.NEW_API_KEY || process.env.AI_IMAGE_API_KEY;
  if (!apiKey) return json({ error: "NEW_API_KEY 未設定" }, 500);
  const base = (process.env.AI_IMAGE_API_URL || "https://tbnx.plus7.plus")
    .replace(/\/+$/, "").replace(/\/v1$/, "");

  let body = {};
  try { body = await req.json(); } catch { /* 空 body 用預設 */ }
  const model = ALLOWED_MODELS.includes(body.model) ? body.model : "gpt-image-2.6";
  const size = ALLOWED_SIZES.includes(body.size) ? body.size : "320x270";

  const attempts = [];
  let r = await attempt(base, apiKey, model, size);
  attempts.push(r);

  // 備案邏輯（最多再 2 次）：size 問題換尺寸；model 問題換 2.6 變體
  if (!r.ok && r.errorKind === "size" && size === "320x270") {
    r = await attempt(base, apiKey, model, "320x272");
    attempts.push(r);
    if (!r.ok && r.errorKind === "size") {
      r = await attempt(base, apiKey, model, "1024x1024");
      attempts.push(r);
    }
  } else if (!r.ok && r.errorKind === "model" && model === "gpt-image-2.6") {
    r = await attempt(base, apiKey, "gpt-image-2.6-flare", size);
    attempts.push(r);
    if (!r.ok && r.errorKind === "model") {
      r = await attempt(base, apiKey, "gpt-image-2.6-sunburst", size);
      attempts.push(r);
    }
  }

  const success = attempts.find((a) => a.ok) || null;
  return json({
    ok: Boolean(success),
    requested: { model, size },
    verdict: success
      ? `${success.model} 可調用，實際回傳尺寸 ${success.actualSize || "未知（回傳 URL）"}`
      : `${model} 本次實測失敗，錯誤類型 ${attempts[attempts.length - 1].errorKind}，詳見 attempts`,
    attempts,
  });
};
