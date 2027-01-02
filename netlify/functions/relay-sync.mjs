// relay-sync：不經 Supabase 的 Pockgo 同步生圖端點（杭州之旅漫畫用，2027-01-02）
// POST JSON { prompt, image_url, size? } → 直接呼叫中轉 edits（帶參考圖），
// 同步回傳圖片 binary（image/png），header x-relay-provider / x-relay-model。
// image_url 限 abuji-line-bot.netlify.app 網域 png/jpg/webp 防濫用；
// 金鑰只讀 Netlify env（lib/relay.mjs），不回傳、不 log 值。
import { relayProviders } from "./lib/relay.mjs";

const SIZES = new Set(["1024x1024", "1024x1536", "1536x1024"]);
const MAX_REF_BYTES = 8 * 1024 * 1024;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function sniffImage(buf) {
  const b = new Uint8Array(buf.slice(0, 12));
  if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF") return "image/webp";
  return null;
}

export default async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid JSON" }, 400); }
  const prompt = String(body?.prompt || "").trim();
  if (prompt.length < 10 || prompt.length > 2000) return json({ ok: false, error: "prompt 10-2000 chars" }, 400);
  const size = SIZES.has(body?.size) ? body.size : "1024x1024";
  let imgUrl;
  try { imgUrl = new URL(String(body?.image_url || "")); } catch { return json({ ok: false, error: "invalid image_url" }, 400); }
  if (imgUrl.hostname !== "abuji-line-bot.netlify.app") return json({ ok: false, error: "image_url must be on abuji-line-bot.netlify.app" }, 403);
  if (!/\.(png|jpe?g|webp)$/i.test(imgUrl.pathname)) return json({ ok: false, error: "image_url must end with .png/.jpg/.webp" }, 400);

  const providers = relayProviders();
  if (!providers.length) return json({ ok: false, error: "中轉站金鑰未設定" }, 500);

  const imgRes = await fetch(imgUrl);
  if (!imgRes.ok) return json({ ok: false, error: `reference image download ${imgRes.status}` }, 502);
  const imgBuf = await imgRes.arrayBuffer();
  if (!imgBuf.byteLength || imgBuf.byteLength > MAX_REF_BYTES) return json({ ok: false, error: "reference image empty or too large" }, 400);
  const mime = sniffImage(imgBuf);
  if (!mime) return json({ ok: false, error: "reference image is not PNG/JPEG/WebP" }, 400);
  const fileName = imgUrl.pathname.split("/").pop() || "ref.png";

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
      return json({ ok: false, error: `${provider.name} network error: ${e.message}` }, 502);
    }
    if (!res.ok) {
      failures.push(`${provider.name} Relay ${res.status}: ${(await res.text()).slice(0, 300)}`);
      continue;
    }
    const data = await res.json();
    const imageTokens = data?.usage?.input_tokens_details?.image_tokens;
    if (imageTokens === 0) return json({ ok: false, error: "中轉站沒有吃到參考圖（image_tokens=0），停止交付" }, 502);
    const item = data?.data?.[0];
    const imgOut = (data?.output || []).find((o) => o.type === "image_generation_call");
    const b64 = imgOut?.result || item?.b64_json || null;
    let buf = null;
    if (b64) buf = Buffer.from(b64, "base64");
    else if (item?.url) {
      const dl = await fetch(item.url);
      if (dl.ok) buf = Buffer.from(await dl.arrayBuffer());
    }
    if (!buf?.length) return json({ ok: false, error: "無圖片回傳" }, 502);
    return new Response(buf, {
      status: 200,
      headers: {
        "content-type": "image/png",
        "x-relay-provider": provider.name,
        "x-relay-model": provider.model || "",
        "cache-control": "private, no-store",
      },
    });
  }
  return json({ ok: false, error: failures.join(" | ") || "中轉站無回應" }, 502);
};
