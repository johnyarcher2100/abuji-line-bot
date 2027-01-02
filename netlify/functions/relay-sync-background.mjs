// relay-sync-background：背景生成（上限 15 分鐘），結果存 Netlify Blobs。
// 只接受 relay-sync 帶 x-internal-key 的觸發；金鑰只讀 Netlify env。
import { getStore } from "@netlify/blobs";
import { relayProviders } from "./lib/relay.mjs";

const MAX_REF_BYTES = 8 * 1024 * 1024;

function sniffImage(buf) {
  const b = new Uint8Array(buf.slice(0, 12));
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF") return "image/webp";
  return null;
}

export default async (req) => {
  const store = getStore({ name: "relay-sync-jobs", consistency: "strong" });
  let jobId = "";
  const fail = async (error) => {
    if (jobId) await store.setJSON(`${jobId}.json`, { job_id: jobId, status: "failed", error, updated_at: new Date().toISOString() });
  };
  try {
    if (!process.env.INTERNAL_KEY || req.headers.get("x-internal-key") !== process.env.INTERNAL_KEY) {
      return new Response("forbidden", { status: 403 });
    }
    const body = await req.json();
    jobId = String(body?.job_id || "");
    const prompt = String(body?.prompt || "").trim();
    const size = String(body?.size || "1024x1024");
    const providers = relayProviders();
    if (!providers.length) throw new Error("中轉站金鑰未設定");
    let imgBuf, fileName = "ref.png";
    if (body?.image_url) {
      const imgUrl = new URL(String(body.image_url));
      if (imgUrl.hostname !== "abuji-line-bot.netlify.app") throw new Error("image_url host not allowed");
      const imgRes = await fetch(imgUrl);
      if (!imgRes.ok) throw new Error(`reference image download ${imgRes.status}`);
      imgBuf = await imgRes.arrayBuffer();
      fileName = imgUrl.pathname.split("/").pop() || "ref.png";
    } else {
      const ref = await store.getWithMetadata(`${jobId}.ref`, { type: "arrayBuffer" });
      if (!ref?.data) throw new Error("reference image missing (no image_url / image_base64)");
      imgBuf = ref.data;
    }
    if (!imgBuf.byteLength || imgBuf.byteLength > MAX_REF_BYTES) throw new Error("reference image empty or too large");
    const mime = sniffImage(imgBuf);
    if (!mime) throw new Error("reference image is not PNG/JPEG/WebP");
    if (mime === "image/jpeg") fileName = "ref.jpg"; else if (mime === "image/webp") fileName = "ref.webp";

    const failures = [];
    for (const provider of providers) {
      const form = new FormData();
      form.append("model", provider.model || "gpt-image-2");
      form.append("prompt", prompt);
      form.append("image", new Blob([imgBuf], { type: mime }), fileName);
      form.append("size", size);
      form.append("quality", "medium");
      form.append("n", "1");
      form.append("output_format", "png");
      let res;
      try {
        res = await fetch(`${provider.base}/v1/images/edits`, {
          method: "POST",
          headers: { Authorization: `Bearer ${provider.apiKey}` },
          body: form,
        });
      } catch (e) {
        // 網路層結果不明，不退站避免重複扣費
        throw new Error(`${provider.name} network error: ${e.message}`);
      }
      if (!res.ok) {
        failures.push(`${provider.name} Relay ${res.status}: ${(await res.text()).slice(0, 300)}`);
        continue;
      }
      const data = await res.json();
      const imageTokens = data?.usage?.input_tokens_details?.image_tokens;
      if (imageTokens === 0) throw new Error("中轉站沒有吃到參考圖（image_tokens=0），停止交付");
      const item = data?.data?.[0];
      const imgOut = (data?.output || []).find((o) => o.type === "image_generation_call");
      const b64 = imgOut?.result || item?.b64_json || null;
      let buf = null;
      if (b64) buf = Buffer.from(b64, "base64");
      else if (item?.url) {
        const dl = await fetch(item.url);
        if (dl.ok) buf = Buffer.from(await dl.arrayBuffer());
      }
      if (!buf?.length) throw new Error("無圖片回傳");
      await store.set(`${jobId}.png`, buf, {
        metadata: { provider: provider.name, model: provider.model || "" },
      });
      await store.setJSON(`${jobId}.json`, {
        job_id: jobId, status: "done", provider: provider.name,
        model: provider.model || "", bytes: buf.length, updated_at: new Date().toISOString(),
      });
      return new Response("done", { status: 200 });
    }
    throw new Error(failures.join(" | ") || "中轉站無回應");
  } catch (e) {
    await fail(e.message);
    return new Response("failed", { status: 200 });
  }
};
