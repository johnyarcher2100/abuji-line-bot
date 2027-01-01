// relay-generate：製作區靜態主圖生成端點（2026-12-30 洗歌定版，背景版）
//
// 同步版會在約 30 秒被 Netlify 切斷（中轉 edits quality=high 常超過，502 逾時），
// 改 job 輪詢：
//   POST JSON { prompt, image_url, size? }
//     → 驗證後建 job_id（crypto.randomUUID，不可猜），狀態寫 Supabase
//       private bucket "sticker-images" 的 relay-jobs/<job_id>.json（pending），
//       帶 x-internal-key（env INTERNAL_KEY）觸發背景函數
//       /.netlify/functions/relay-generate-background，立即回
//       { ok:true, job_id, status:"pending" }
//   GET ?job_id=<uuid>
//     → 讀狀態 JSON：pending/running 回 { ok:true, job_id, status }；
//       done 回 { ok:true, job_id, status:"done", mime, bytes, signed_url }
//       （signed_url 為結果圖 1 小時簽名連結，呼叫端自行下載）；
//       failed 回 { ok:false, job_id, status:"failed", error }；
//       查無回 404。
// 呼叫端建議每 5 秒輪詢一次、上限約 5 分鐘（背景函數上限 15 分鐘）。
//
// 驗證/防刷同同步版：image_url 只允許 https://abuji-line-bot.netlify.app、
// 副檔名 png/jpg/webp、prompt 10–2000 字、size 白名單。誠實註明：無持久
// rate limit，知道端點的人仍可重複建 job 花中轉額度，風險與 linseek-test
// submit2 同級；背景函數本身需 INTERNAL_KEY，外部不能直接觸發。
//
// 結果物件（relay-jobs/*.json|png）不自動清理；job_id 為 UUID 不可猜，
// signed_url 1 小時失效。長期量產後建議定期手動清 relay-jobs/ 舊物件。
// 金鑰只讀 env（INTERNAL_KEY / SUPABASE_*），不寫入程式碼、不回傳、不 log 值。

import crypto from "node:crypto";

const ALLOWED_HOST = "abuji-line-bot.netlify.app";
const SIZES = new Set(["1024x1024", "1024x1536", "1536x1024"]);
const BUCKET = "sticker-images";
const JOB_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNED_SECONDS = 3600;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function supa() {
  const base = String(process.env.SUPABASE_URL || "").trim()
    .replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!base || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 未設定");
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  return { base, headers: { apikey: key, ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) } };
}

async function putStatus(jobId, status) {
  const { base, headers } = supa();
  const res = await fetch(`${base}/storage/v1/object/${BUCKET}/relay-jobs/${jobId}.json`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", "x-upsert": "true" },
    body: JSON.stringify({ job_id: jobId, ...status, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new Error(`storage upload status ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function getStatus(jobId) {
  const { base, headers } = supa();
  const res = await fetch(`${base}/storage/v1/object/${BUCKET}/relay-jobs/${jobId}.json`,
    { headers });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`storage download status ${res.status}`);
  return res.json().catch(() => null);
}

async function signedUrl(path) {
  const { base, headers } = supa();
  const res = await fetch(`${base}/storage/v1/object/sign/${BUCKET}/${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: SIGNED_SECONDS }),
  });
  if (!res.ok) throw new Error(`storage sign ${res.status}`);
  const data = await res.json();
  const signed = data.signedURL || data.signedUrl;
  if (!signed) throw new Error("storage sign: no signedURL");
  return signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`;
}

function validate(body) {
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < 10 || prompt.length > 2000) {
    return { error: json({ ok: false, error: "prompt must be 10-2000 chars" }, 400) };
  }
  const size = body.size ? String(body.size) : "1024x1024";
  if (!SIZES.has(size)) return { error: json({ ok: false, error: "size not allowed" }, 400) };
  let imgUrl;
  try { imgUrl = new URL(String(body.image_url || "")); }
  catch { return { error: json({ ok: false, error: "invalid image_url" }, 400) }; }
  if (imgUrl.protocol !== "https:" || imgUrl.hostname !== ALLOWED_HOST
    || imgUrl.username || imgUrl.password) {
    return { error: json({ ok: false, error: `image_url must be on ${ALLOWED_HOST}` }, 403) };
  }
  if (!/\.(png|jpe?g|webp)$/i.test(imgUrl.pathname)) {
    return { error: json({ ok: false, error: "image_url must end with .png/.jpg/.webp" }, 400) };
  }
  return { prompt, size, image_url: imgUrl.toString() };
}

export default async (req) => {
  try {
    if (req.method === "GET") {
      const jobId = new URL(req.url).searchParams.get("job_id") || "";
      if (!JOB_RE.test(jobId)) return json({ ok: false, error: "invalid job_id" }, 400);
      const st = await getStatus(jobId);
      if (!st) return json({ ok: false, job_id: jobId, error: "job not found" }, 404);
      if (st.status === "done") {
        return json({
          ok: true, job_id: jobId, status: "done",
          mime: st.mime || "image/png", bytes: st.bytes ?? null,
          provider: st.provider ?? null, model: st.model ?? null,
          signed_url: await signedUrl(st.image_path || `relay-jobs/${jobId}.png`),
        });
      }
      if (st.status === "failed") {
        return json({ ok: false, job_id: jobId, status: "failed", error: st.error || "failed" });
      }
      return json({ ok: true, job_id: jobId, status: st.status || "pending" });
    }

    if (req.method !== "POST") return json({ ok: false, error: "POST or GET required" }, 405);

    const internalKey = process.env.INTERNAL_KEY || "";
    if (!internalKey) return json({ ok: false, error: "INTERNAL_KEY not set" }, 500);

    const body = await req.json().catch(() => null);
    if (!body) return json({ ok: false, error: "invalid JSON body" }, 400);
    const v = validate(body);
    if (v.error) return v.error;

    const jobId = crypto.randomUUID();
    await putStatus(jobId, { status: "pending", size: v.size });

    // 觸發背景函數：平台對 -background 函數立即回 202，不等生成完成
    const origin = new URL(req.url).origin;
    const trig = await fetch(`${origin}/.netlify/functions/relay-generate-background`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-internal-key": internalKey },
      body: JSON.stringify({ job_id: jobId, prompt: v.prompt, image_url: v.image_url, size: v.size }),
    });
    if (trig.status !== 202 && !trig.ok) {
      const detail = (await trig.text()).slice(0, 200);
      await putStatus(jobId, { status: "failed", error: `trigger background ${trig.status}: ${detail}` })
        .catch(() => {});
      return json({ ok: false, job_id: jobId, error: `trigger background ${trig.status}` }, 502);
    }
    console.log("[relay-generate] job created", jobId, v.size);
    return json({ ok: true, job_id: jobId, status: "pending" }, 202);
  } catch (err) {
    console.log(`[relay-generate] error ${err?.message ?? err}`);
    return json({ ok: false, error: String(err?.message ?? err) }, 500);
  }
};
