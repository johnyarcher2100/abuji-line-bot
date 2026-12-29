// relay-generate：製作區靜態主圖生成端點（2026-12-30 洗歌定版）
//
// 用途：帶角色定裝參考圖，呼叫中轉站 gpt-image-2 /v1/images/edits 逐張生成
// 差異化靜態主圖（原本 LINE 機器人做貼圖方式）。動態仍走 LinSeek H3。
//
// 用法：POST JSON { prompt, image_url, size? }
//   prompt    10–2000 字
//   image_url 只允許 https://abuji-line-bot.netlify.app 網域、副檔名 png/jpg/webp
//   size      1024x1024（預設）/ 1024x1536 / 1536x1024
// 回傳：{ ok:true, image_base64, mime } 或 { ok:false, error, stage?, status? }
//
// 防刷：網域白名單（參考圖只能是本站定裝圖）＋ prompt 長度限制 ＋ size 白名單
// ＋ 參考圖 ≤8MB 與 magic bytes 驗證，比照 linseek-test submit2 免 x-internal-key
// 自動化。誠實註明：無持久儲存，未做 rate limit；知道端點的人仍可重複呼叫
// 花中轉額度，風險與 submit2 同級。若要加強，之後加 INTERNAL_KEY 或 Netlify
// rate limiting 規則。
//
// 金鑰只讀 env NEW_API_KEY（備援 AI_IMAGE_API_KEY，比照 lib/sticker.mjs），
// 不寫入程式碼、不回傳、不 log 值。失敗明示透傳，不 fallback 其他模型。

const ALLOWED_HOST = "abuji-line-bot.netlify.app";
const SIZES = new Set(["1024x1024", "1024x1536", "1536x1024"]);
const MAX_REF_BYTES = 8 * 1024 * 1024;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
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

export default async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "POST required" }, 405);

  const apiKey = process.env.NEW_API_KEY || process.env.AI_IMAGE_API_KEY;
  if (!apiKey) return json({ ok: false, error: "NEW_API_KEY not set" }, 500);
  const base = (process.env.AI_IMAGE_API_URL || "https://tbnx.plus7.plus")
    .replace(/\/+$/, "").replace(/\/v1$/, "");

  const body = await req.json().catch(() => null);
  if (!body) return json({ ok: false, error: "invalid JSON body" }, 400);

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < 10 || prompt.length > 2000) {
    return json({ ok: false, error: "prompt must be 10-2000 chars" }, 400);
  }

  const size = body.size ? String(body.size) : "1024x1024";
  if (!SIZES.has(size)) return json({ ok: false, error: "size not allowed" }, 400);

  let imgUrl;
  try { imgUrl = new URL(String(body.image_url || "")); }
  catch { return json({ ok: false, error: "invalid image_url" }, 400); }
  if (imgUrl.protocol !== "https:" || imgUrl.hostname !== ALLOWED_HOST
    || imgUrl.username || imgUrl.password) {
    return json({ ok: false, error: `image_url must be on ${ALLOWED_HOST}` }, 403);
  }
  if (!/\.(png|jpe?g|webp)$/i.test(imgUrl.pathname)) {
    return json({ ok: false, error: "image_url must end with .png/.jpg/.webp" }, 400);
  }
  const fileName = imgUrl.pathname.split("/").pop() || "reference.png";

  try {
    // 1) 抓參考圖並驗證
    const imgRes = await fetch(imgUrl);
    if (!imgRes.ok) {
      return json({ ok: false, stage: "fetch-image", status: imgRes.status,
        error: `reference image download ${imgRes.status}` }, 502);
    }
    const imgBuf = await imgRes.arrayBuffer();
    if (!imgBuf.byteLength) return json({ ok: false, error: "reference image empty" }, 400);
    if (imgBuf.byteLength > MAX_REF_BYTES) {
      return json({ ok: false, error: "reference image too large (max 8MB)" }, 413);
    }
    const mime = sniffImage(imgBuf);
    if (!mime) return json({ ok: false, error: "reference image is not PNG/JPEG/WebP" }, 400);
    console.log(`[relay-generate] reference bytes=${imgBuf.byteLength} file=${fileName} size=${size} promptLen=${prompt.length}`);

    // 2) multipart 呼叫中轉 edits（欄位比照 lib/sticker.mjs relayEditImage；
    //    不手動設 Content-Type，讓 fetch 自動帶 boundary）
    const form = new FormData();
    form.append("model", "gpt-image-2");
    form.append("prompt", prompt);
    form.append("image", new Blob([imgBuf], { type: mime }), fileName);
    form.append("size", size);
    form.append("quality", "high");
    form.append("n", "1");
    form.append("output_format", "png");

    const res = await fetch(`${base}/v1/images/edits`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      console.log(`[relay-generate] relay edits status=${res.status}`);
      return json({ ok: false, stage: "relay-edits", status: res.status,
        error: `Relay ${res.status}: ${detail}` }, 502);
    }
    const data = await res.json();

    // 參考圖有沒有真的進上游：usage image_tokens=0 明示失敗，不交付錯主角（比照 lib）
    const imageTokens = data?.usage?.input_tokens_details?.image_tokens;
    console.log(`[relay-generate] relay usage image_tokens=${imageTokens ?? "n/a"}`);
    if (imageTokens === 0) {
      return json({ ok: false, stage: "relay-edits",
        error: "中轉站沒有吃到參考圖（usage image_tokens=0），已停止交付以免生錯主角" }, 502);
    }

    // 3) 取圖：b64_json / output result / url 三種回傳形狀（比照 lib parseImageResponse）
    const item = data?.data?.[0];
    const imgOut = (data?.output || []).find((o) => o.type === "image_generation_call");
    let b64 = imgOut?.result || item?.b64_json || null;
    if (!b64 && item?.url) {
      const dl = await fetch(item.url);
      if (!dl.ok) {
        return json({ ok: false, stage: "download-result", status: dl.status,
          error: `result image download ${dl.status}` }, 502);
      }
      b64 = Buffer.from(await dl.arrayBuffer()).toString("base64");
    }
    if (!b64) {
      return json({ ok: false, stage: "relay-edits",
        error: `無圖片回傳: ${JSON.stringify(data).slice(0, 300)}` }, 502);
    }
    return json({ ok: true, image_base64: b64, mime: "image/png" });
  } catch (err) {
    console.log(`[relay-generate] error ${err?.message ?? err}`);
    return json({ ok: false, error: String(err?.message ?? err) }, 500);
  }
};
