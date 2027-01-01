// relay-generate-background：中轉站 edits 背景生成（Netlify Background Function）
//
// 為什麼：同步函數約 30 秒被切，中轉 edits quality=high 常超過（502 逾時）。
// 背景函數（檔名 -background 後綴）平台回 202、可跑最長 15 分鐘。
//
// 觸發：只接受 relay-generate 同步端點帶 x-internal-key（env INTERNAL_KEY，
// fail-closed，比照 sticker-generate-background）的呼叫；外部直接打一律 401。
// body { job_id, prompt, image_url, size }
//
// 結果存既有 Supabase private bucket "sticker-images"（env SUPABASE_URL /
// SUPABASE_SERVICE_ROLE_KEY，零依賴 REST，比照 lib/sticker.mjs storeStickerImage）：
//   relay-jobs/<job_id>.json  狀態 {status: pending|running|done|failed, ...}
//   relay-jobs/<job_id>.png   成功圖片
// 不需新表/SQL。物件不自動清理，靠 job_id 不可猜（UUID）保護；長期量產後
// 建議定期手動清 relay-jobs/ 舊物件（見 relay-generate.mjs 說明）。
//
// 絕不 throw：Netlify 對失敗的 background function 會自動重試，throw 會造成
// 重複生圖、重複扣中轉額度。所有錯誤寫進狀態 JSON 後回 200。
// 重複觸發/重試防護：進門先讀狀態，done/failed 直接跳過；running 且
// started_at 在 13 分鐘內跳過（疑似還在跑）；逾 13 分鐘才允許接手重跑。

import crypto from "node:crypto";
import { relayProviders } from "./lib/relay.mjs";

const ALLOWED_HOST = "abuji-line-bot.netlify.app";
const SIZES = new Set(["1024x1024", "1024x1536", "1536x1024"]);
const MAX_REF_BYTES = 8 * 1024 * 1024;
const BUCKET = "sticker-images";
const JOB_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function keyOk(given) {
  const expected = process.env.INTERNAL_KEY || "";
  if (!expected) console.error("[relay-bg] INTERNAL_KEY not set, refusing (fail-closed)");
  if (!expected || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function supa() {
  const base = String(process.env.SUPABASE_URL || "").trim()
    .replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!base || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 未設定");
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  return { base, headers: { apikey: key, ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) } };
}

async function putObject(path, body, contentType) {
  const { base, headers } = supa();
  const res = await fetch(`${base}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": contentType, "x-upsert": "true" },
    body,
  });
  if (!res.ok) throw new Error(`storage upload ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function getStatus(jobId) {
  const { base, headers } = supa();
  const res = await fetch(`${base}/storage/v1/object/${BUCKET}/relay-jobs/${jobId}.json`,
    { headers });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`storage download status ${res.status}`);
  return res.json().catch(() => null);
}

async function putStatus(jobId, status) {
  await putObject(`relay-jobs/${jobId}.json`,
    JSON.stringify({ job_id: jobId, ...status, updated_at: new Date().toISOString() }),
    "application/json");
}

function sniffImage(buf) {
  const b = new Uint8Array(buf);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
    && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
    && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

function validate(body) {
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < 10 || prompt.length > 2000) throw new Error("prompt must be 10-2000 chars");
  const size = body.size ? String(body.size) : "1024x1024";
  if (!SIZES.has(size)) throw new Error("size not allowed");
  let imgUrl;
  try { imgUrl = new URL(String(body.image_url || "")); }
  catch { throw new Error("invalid image_url"); }
  if (imgUrl.protocol !== "https:" || imgUrl.hostname !== ALLOWED_HOST
    || imgUrl.username || imgUrl.password) {
    throw new Error(`image_url must be on ${ALLOWED_HOST}`);
  }
  if (!/\.(png|jpe?g|webp)$/i.test(imgUrl.pathname)) {
    throw new Error("image_url must end with .png/.jpg/.webp");
  }
  return { prompt, size, imgUrl, fileName: imgUrl.pathname.split("/").pop() || "reference.png" };
}

export default async (req) => {
  let jobId = null;
  try {
    if (!keyOk(req.headers.get("x-internal-key"))) {
      console.error("[relay-bg] unauthorized");
      return new Response("unauthorized", { status: 401 });
    }
    const body = await req.json().catch(() => null);
    jobId = String(body?.job_id || "");
    if (!JOB_RE.test(jobId)) return new Response("bad job_id", { status: 400 });

    // 重複觸發/Netlify 重試防護：已完成/已失敗不重生；running 未逾時不接手
    const prev = await getStatus(jobId).catch(() => null);
    if (prev?.status === "done" || prev?.status === "failed") {
      console.log("[relay-bg] already finished, skip", jobId, prev.status);
      return new Response("already finished", { status: 200 });
    }
    if (prev?.status === "running" && prev.started_at
      && Date.now() - Date.parse(prev.started_at) < 13 * 60 * 1000) {
      console.log("[relay-bg] already running, skip", jobId);
      return new Response("already running", { status: 200 });
    }

    const { prompt, size, imgUrl, fileName } = validate(body);
    // 第二中轉站 Pockgo（env POCKGO_API_KEY / NEW_API_KEY_2，base
    // https://newapi.pockgo.com）；優先序 RELAY_PRIORITY 可切換，
    // 見 lib/relay.mjs。明確 HTTP 錯誤才退下一站。
    const providers = relayProviders();
    if (!providers.length) throw new Error("中轉站金鑰未設定（POCKGO_API_KEY / NEW_API_KEY）");

    await putStatus(jobId, { status: "running", started_at: new Date().toISOString(), size });
    console.log("[relay-bg] start", jobId, size, "promptLen=", prompt.length);

    // 1) 抓參考圖並驗證
    const imgRes = await fetch(imgUrl);
    if (!imgRes.ok) throw new Error(`reference image download ${imgRes.status}`);
    const imgBuf = await imgRes.arrayBuffer();
    if (!imgBuf.byteLength) throw new Error("reference image empty");
    if (imgBuf.byteLength > MAX_REF_BYTES) throw new Error("reference image too large (max 8MB)");
    const mime = sniffImage(imgBuf);
    if (!mime) throw new Error("reference image is not PNG/JPEG/WebP");

    // 2) multipart 呼叫中轉 edits（欄位比照 lib/sticker.mjs relayEditImage）
    // 依優先序逐站嘗試：明確 HTTP 錯誤（如 403 額度不足）退下一站；
    // 網路層 throw 結果不明，不退站避免重複扣費。
    let data = null;
    let usedProvider = null;
    let usedModel = null;
    const failures = [];
    for (const provider of providers) {
      const form = new FormData();
      form.append("model", provider.model || "gpt-image-2");
      form.append("prompt", prompt);
      form.append("image", new Blob([imgBuf], { type: mime }), fileName);
      form.append("size", size);
      form.append("quality", "high");
      form.append("n", "1");
      form.append("output_format", "png");
      const res = await fetch(`${provider.base}/v1/images/edits`, {
        method: "POST",
        headers: { Authorization: `Bearer ${provider.apiKey}` },
        body: form,
      });
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 500);
        failures.push(`${provider.name} Relay ${res.status}: ${detail}`);
        console.log("[relay-bg] provider failed", provider.name, res.status);
        continue;
      }
      data = await res.json();
      usedProvider = provider.name;
      usedModel = provider.model || "gpt-image-2";
      break;
    }
    if (!data) throw new Error(failures.join(" | ") || "中轉站無回應");
    console.log("[relay-bg] provider used", usedProvider, "model", usedModel);

    // 參考圖沒進上游明示失敗，不交付錯主角（比照 lib）
    const imageTokens = data?.usage?.input_tokens_details?.image_tokens;
    console.log("[relay-bg] relay usage image_tokens=", imageTokens ?? "n/a");
    if (imageTokens === 0) {
      throw new Error("中轉站沒有吃到參考圖（usage image_tokens=0），已停止交付以免生錯主角");
    }

    // 3) 取圖：b64_json / output result / url（比照 lib parseImageResponse）
    const item = data?.data?.[0];
    const imgOut = (data?.output || []).find((o) => o.type === "image_generation_call");
    let buf = null;
    const b64 = imgOut?.result || item?.b64_json || null;
    if (b64) buf = Buffer.from(b64, "base64");
    else if (item?.url) {
      const dl = await fetch(item.url);
      if (!dl.ok) throw new Error(`result image download ${dl.status}`);
      buf = Buffer.from(await dl.arrayBuffer());
    }
    if (!buf?.length) throw new Error(`無圖片回傳: ${JSON.stringify(data).slice(0, 300)}`);

    // 4) 先存圖、再標 done（輪詢端看到 done 時圖一定已在）
    await putObject(`relay-jobs/${jobId}.png`, buf, "image/png");
    await putStatus(jobId, {
      status: "done", size, mime: "image/png", bytes: buf.length,
      provider: usedProvider, model: usedModel,
      image_path: `relay-jobs/${jobId}.png`,
    });
    console.log("[relay-bg] done", jobId, buf.length);
    return new Response("done", { status: 200 });
  } catch (err) {
    // 絕不 throw（避免 Netlify 重試重複扣費）；錯誤寫進狀態供輪詢端讀取
    console.error("[relay-bg] failed", jobId, err?.message ?? err);
    if (jobId && JOB_RE.test(jobId)) {
      await putStatus(jobId, {
        status: "failed", error: String(err?.message ?? err).slice(0, 800),
      }).catch((e) => console.error("[relay-bg] putStatus failed", e.message));
    }
    return new Response("failed (recorded)", { status: 200 });
  }
};
