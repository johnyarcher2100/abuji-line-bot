// relay-sync：不經 Supabase 的 Pockgo 生圖端點（杭州之旅漫畫用，2027-01-02）
// POST JSON { prompt, image_url 或 image_base64, size? }（base64直傳免上傳GitHub） → 建 job_id，觸發 background function，
//   立即回 { ok:true, job_id, status:"pending" }（同步生成 >31 秒會被 Netlify 切斷）
// GET ?job_id=<uuid> → 未好回 { ok:true, job_id, status:"pending" }；
//   好了回 PNG binary（header x-relay-provider / x-relay-model）；
//   失敗回 { ok:false, job_id, status:"failed", error }
// 結果存 Netlify Blobs store "relay-sync-jobs"（<job>.png / <job>.json）。
// image_url 限 abuji-line-bot.netlify.app 網域 png/jpg/webp 防濫用；
// 金鑰只讀 Netlify env，不回傳、不 log 值。
import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";

const SIZES = new Set(["1024x1024", "1024x1536", "1536x1024"]);
const JOB_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export default async (req) => {
  const url = new URL(req.url);
  const store = getStore({ name: "relay-sync-jobs", consistency: "strong" });

  if (req.method === "GET") {
    const jobId = url.searchParams.get("job_id") || "";
    if (!JOB_RE.test(jobId)) return json({ ok: false, error: "invalid job_id" }, 400);
    const png = await store.getWithMetadata(`${jobId}.png`, { type: "arrayBuffer" });
    if (png?.data) {
      return new Response(png.data, {
        status: 200,
        headers: {
          "content-type": "image/png",
          "x-relay-provider": png.metadata?.provider || "",
          "x-relay-model": png.metadata?.model || "",
          "cache-control": "private, no-store",
        },
      });
    }
    const status = await store.get(`${jobId}.json`, { type: "json" });
    if (status?.status === "failed") {
      return json({ ok: false, job_id: jobId, status: "failed", error: status.error || "failed" }, 502);
    }
    return json({ ok: true, job_id: jobId, status: "pending" });
  }

  if (req.method !== "POST") return json({ ok: false, error: "POST or GET only" }, 405);
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid JSON" }, 400); }
  const prompt = String(body?.prompt || "").trim();
  if (prompt.length < 10 || prompt.length > 2000) return json({ ok: false, error: "prompt 10-2000 chars" }, 400);
  const size = SIZES.has(body?.size) ? body.size : "1024x1024";
  const jobId = crypto.randomUUID();
  let imgUrl = null;
  if (body?.image_base64) {
    let b64 = String(body.image_base64).trim();
    const m = b64.match(/^data:image\/(png|jpe?g|webp);base64,(.+)$/is);
    if (m) b64 = m[2];
    b64 = b64.replace(/\s/g, "");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return json({ ok: false, error: "invalid image_base64" }, 400);
    const buf = Buffer.from(b64, "base64");
    if (!buf.length || buf.length > 3 * 1024 * 1024) return json({ ok: false, error: "image_base64 must be <3MB" }, 400);
    const isPng = buf[0] === 0x89 && buf[1] === 0x50;
    const isJpg = buf[0] === 0xff && buf[1] === 0xd8;
    const isWebp = buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP";
    if (!isPng && !isJpg && !isWebp) return json({ ok: false, error: "image_base64 must be png/jpg/webp" }, 400);
    const mime = isPng ? "image/png" : isJpg ? "image/jpeg" : "image/webp";
    await store.set(`${jobId}.ref`, buf, { metadata: { mime } });
  } else {
    try { imgUrl = new URL(String(body?.image_url || "")); } catch { return json({ ok: false, error: "invalid image_url" }, 400); }
    if (imgUrl.hostname !== "abuji-line-bot.netlify.app") return json({ ok: false, error: "image_url must be on abuji-line-bot.netlify.app" }, 403);
    if (!/\.(png|jpe?g|webp)$/i.test(imgUrl.pathname)) return json({ ok: false, error: "image_url must end with .png/.jpg/.webp" }, 400);
  }
  await store.setJSON(`${jobId}.json`, { job_id: jobId, status: "pending", updated_at: new Date().toISOString() });
  const trigger = await fetch(new URL("/.netlify/functions/relay-sync-background", url.origin), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-internal-key": process.env.INTERNAL_KEY || "",
    },
    body: JSON.stringify({ job_id: jobId, prompt, image_url: imgUrl?.href || null, size }),
  });
  if (!trigger.ok && trigger.status !== 202) {
    await store.setJSON(`${jobId}.json`, { job_id: jobId, status: "failed", error: `background trigger ${trigger.status}` });
    return json({ ok: false, job_id: jobId, status: "failed", error: `background trigger ${trigger.status}` }, 502);
  }
  return json({ ok: true, job_id: jobId, status: "pending" }, 202);
};
