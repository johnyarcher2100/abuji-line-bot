// LinSeek MiniMax H3 圖生影片測試端點（2026-12-27）
// 防公開濫用：action=submit 必須帶 header x-internal-key 等於 env INTERNAL_KEY。
// action=status/video 為唯讀，request_id 本身即憑證，不需 x-internal-key。
// 用法：
//   ?action=submit            上傳本站 /test-huifuwo.png 素材，fl2v 首尾同圖提交，回 request_id（需 x-internal-key）
//   ?action=submit2&image_url=<本站圖片網址>&prompt=<提示詞>  通用佇列提交（免 x-internal-key；image_url 只允許 abuji-line-bot.netlify.app 網域防濫用；亦可 POST JSON {image_url,prompt}）
//   ?action=upload-seed&filename=ip-asu-01.png  POST 圖片本體（raw 或 multipart file），驗 internal key＋檔名白名單＋magic bytes＋≤5MB，直接轉交 LinSeek assets，回 asset_id（需 x-internal-key）
//   ?action=submit-seed&filename=ip-asu-01.png&prompt=<提示詞>  同上傳並立刻 fl2v 首尾同圖提交，回 request_id＋asset_id（需 x-internal-key）
//   ?action=submit-asset  POST JSON {asset_id,prompt} 用已上傳種子再提交（需 x-internal-key）
//   ?action=status&id=<id>    輪詢狀態與 video_url（免 x-internal-key）
//   ?action=video&id=<id>     代理下載 mp4（server 帶 Bearer 金鑰抓上游；免 x-internal-key）
// 金鑰只讀 env LINSEEK_API_KEY / INTERNAL_KEY，不寫入程式碼、不回傳、不 log 值。

import { timingSafeEqual } from "node:crypto";

const LINSEEK_BASE = "https://www.linseekai.com/v1";

// 抽卡 A（抬頭揮手）：workspace/proactivity/2026-12-27-afternoon/README.md
const PROMPT_A =
  "圖生影片，固定鏡頭不運鏡。女孩保持蹲姿與位置大小完全不變，臉型髮型服裝一致；她抬頭看向鏡頭，露出大笑容，右手大幅度向鏡頭揮手三下（預備—揮動—回彈，動作誇張有慣性），左手仍扶著鞋子，身體只輕微晃動。左邊黃色對話框與「回覆我」三個字、右上粉紅裝飾線全程固定不變形不移動。純白背景。最後回到起始姿勢，方便循環。";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function keyMatches(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function readJsonSafe(res) {
  const text = await res.text();
  try {
    return { data: JSON.parse(text), text };
  } catch {
    return { data: null, text };
  }
}

function pick(obj, paths) {
  for (const p of paths) {
    let cur = obj;
    for (const k of p.split(".")) cur = cur?.[k];
    if (cur !== undefined && cur !== null && cur !== "") return cur;
  }
  return null;
}

const SEED_MAX_BYTES = 5 * 1024 * 1024;
const SEED_NAME_RE = /^ip-[a-z0-9][a-z0-9-]*\.(png|jpe?g)$/;

function sniffImage(buf) {
  const b = new Uint8Array(buf);
  if (b.length >= 8 && b[0]===0x89 && b[1]===0x50 && b[2]===0x4e && b[3]===0x47 && b[4]===0x0d && b[5]===0x0a && b[6]===0x1a && b[7]===0x0a) return "image/png";
  if (b.length >= 3 && b[0]===0xff && b[1]===0xd8 && b[2]===0xff) return "image/jpeg";
  return null;
}

async function readSeed(req, url) {
  const ctype = (req.headers.get("content-type") || "").toLowerCase();
  let buf, fileName, prompt;
  if (ctype.startsWith("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file.arrayBuffer !== "function") return { error: "missing file field" };
    buf = await file.arrayBuffer();
    fileName = String(form.get("filename") || file.name || "");
    prompt = form.get("prompt") ? String(form.get("prompt")) : null;
  } else {
    buf = await req.arrayBuffer();
    fileName = url.searchParams.get("filename") || req.headers.get("x-file-name") || "";
    prompt = url.searchParams.get("prompt");
  }
  fileName = String(fileName).trim().toLowerCase();
  if (!SEED_NAME_RE.test(fileName)) return { error: "filename must match ip-<name>.png/.jpg" };
  if (!buf || buf.byteLength === 0) return { error: "empty image body" };
  if (buf.byteLength > SEED_MAX_BYTES) return { error: "image too large (max 5MB)", status: 413 };
  const mime = sniffImage(buf);
  if (!mime) return { error: "only PNG/JPEG images allowed" };
  const extJpeg = /\.jpe?g$/.test(fileName);
  if ((mime === "image/jpeg") !== extJpeg) return { error: "filename extension does not match image type" };
  return { buf, fileName, mime, prompt: prompt ? String(prompt).slice(0, 2000) : null };
}

async function uploadAsset(auth, buf, mime, fileName) {
  const form = new FormData();
  form.append("file", new Blob([buf], { type: mime }), fileName);
  const res = await fetch(`${LINSEEK_BASE}/assets?kind=image&profile=h3`, { method: "POST", headers: auth, body: form });
  const body = await readJsonSafe(res);
  const assetId = pick(body.data, ["asset.id","asset.asset_id","asset_id","id","data.asset_id","data.id","data.asset.id"]);
  console.log(`[linseek-test] asset upload status=${res.status} asset_id=${assetId ? "ok" : "missing"}`);
  return { res, body, assetId };
}

async function submitFl2v(auth, assetId, prompt) {
  const res = await fetch(`${LINSEEK_BASE}/queue/minimax-h3`, {
    method: "POST",
    headers: { ...auth, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ billing_mode: "monthly", monthly_plan_id: "entry",
      input: { mode: "fl2v", prompt, first_frame: assetId, last_frame: assetId, resolution: "480p", duration: 5, aspect_ratio: "1:1" } }),
  });
  const body = await readJsonSafe(res);
  const requestId = pick(body.data, ["request.id","request.request_id","request_id","id","data.request_id","data.id","data.request.id"]);
  console.log(`[linseek-test] submit status=${res.status} request_id=${requestId ?? "missing"}`);
  return { res, body, requestId };
}

export default async (req) => {
  const url = new URL(req.url);
  const action = url.searchParams.get("action");

  // status/video 唯讀免金鑰（request_id 即憑證）；submit2 免金鑰但 image_url 限本站網域；submit 仍需 internal key。
  if (action !== "status" && action !== "video" && action !== "submit2") {
    const internalKey = process.env.INTERNAL_KEY;
    if (!internalKey) return json({ ok: false, error: "INTERNAL_KEY not set" }, 500);
    if (!keyMatches(req.headers.get("x-internal-key"), internalKey)) {
      return json({ ok: false, error: "unauthorized" }, 401);
    }
  }

  const apiKey = process.env.LINSEEK_API_KEY;
  if (!apiKey) return json({ ok: false, error: "LINSEEK_API_KEY not set" }, 500);
  const auth = { authorization: `Bearer ${apiKey}` };

  try {
    if (action === "upload-seed" || action === "submit-seed") {
      if (req.method !== "POST") return json({ ok: false, error: "POST required" }, 405);
      const seed = await readSeed(req, url);
      if (seed.error) return json({ ok: false, error: seed.error }, seed.status || 400);
      console.log(`[linseek-test] seed received bytes=${seed.buf.byteLength} file=${seed.fileName}`);
      const up = await uploadAsset(auth, seed.buf, seed.mime, seed.fileName);
      if (!up.res.ok || !up.assetId) {
        return json({ ok: false, stage: "upload-asset", status: up.res.status, detail: up.body.data ?? up.body.text.slice(0, 500) }, 502);
      }
      if (action === "upload-seed") return json({ ok: true, asset_id: up.assetId, filename: seed.fileName, bytes: seed.buf.byteLength });
      const sub = await submitFl2v(auth, up.assetId, seed.prompt || PROMPT_A);
      if (!sub.res.ok || !sub.requestId) {
        return json({ ok: false, stage: "submit", status: sub.res.status, asset_id: up.assetId, detail: sub.body.data ?? sub.body.text.slice(0, 500) }, 502);
      }
      return json({ ok: true, request_id: sub.requestId, asset_id: up.assetId, filename: seed.fileName, raw: sub.body.data });
    }

    if (action === "submit-asset") {
      if (req.method !== "POST") return json({ ok: false, error: "POST required" }, 405);
      const body = await req.json().catch(() => null);
      const assetId = body?.asset_id ? String(body.asset_id) : "";
      if (!/^[A-Za-z0-9_-]+$/.test(assetId)) return json({ ok: false, error: "missing or invalid asset_id" }, 400);
      const prompt = body?.prompt ? String(body.prompt).slice(0, 2000) : PROMPT_A;
      const sub = await submitFl2v(auth, assetId, prompt);
      if (!sub.res.ok || !sub.requestId) {
        return json({ ok: false, stage: "submit", status: sub.res.status, asset_id: assetId, detail: sub.body.data ?? sub.body.text.slice(0, 500) }, 502);
      }
      return json({ ok: true, request_id: sub.requestId, asset_id: assetId, raw: sub.body.data });
    }
    if (action === "submit" || action === "submit2") {
      // submit：本站 /test-huifuwo.png + 抽卡 A；submit2：參數 image_url（限本站網域）+ prompt
      let imgUrl = new URL("/test-huifuwo.png", url.origin);
      let prompt = PROMPT_A;
      let fileName = "test-huifuwo.png";
      if (action === "submit2") {
        let imageUrlParam = url.searchParams.get("image_url");
        let promptParam = url.searchParams.get("prompt");
        if (req.method === "POST") {
          const body = await req.json().catch(() => null);
          imageUrlParam = body?.image_url ?? imageUrlParam;
          promptParam = body?.prompt ?? promptParam;
        }
        if (!imageUrlParam) return json({ ok: false, error: "missing image_url" }, 400);
        let parsed;
        try { parsed = new URL(imageUrlParam); } catch { return json({ ok: false, error: "invalid image_url" }, 400); }
        if (parsed.protocol !== "https:" || parsed.hostname !== "abuji-line-bot.netlify.app" || parsed.username || parsed.password) {
          return json({ ok: false, error: "image_url must be on abuji-line-bot.netlify.app" }, 403);
        }
        if (!/\.(png|jpe?g|webp)$/i.test(parsed.pathname)) {
          return json({ ok: false, error: "image_url must end with .png/.jpg/.webp" }, 400);
        }
        imgUrl = parsed;
        fileName = parsed.pathname.split("/").pop() || "queue.png";
        if (promptParam) prompt = String(promptParam).slice(0, 2000);
      }
      // 1) 抓圖
      const imgRes = await fetch(imgUrl);
      if (!imgRes.ok) {
        return json({ ok: false, stage: "fetch-image", status: imgRes.status }, 502);
      }
      const imgBuf = await imgRes.arrayBuffer();
      console.log(`[linseek-test] image fetched bytes=${imgBuf.byteLength} file=${fileName}`);

      // 2) 上傳素材
      const form = new FormData();
      form.append("file", new Blob([imgBuf], { type: "image/png" }), fileName);
      const assetRes = await fetch(`${LINSEEK_BASE}/assets?kind=image&profile=h3`, {
        method: "POST",
        headers: auth,
        body: form,
      });
      const asset = await readJsonSafe(assetRes);
      const assetId = pick(asset.data, ["asset.id", "asset.asset_id", "asset_id", "id", "data.asset_id", "data.id", "data.asset.id"]);
      console.log(`[linseek-test] asset upload status=${assetRes.status} asset_id=${assetId ? "ok" : "missing"}`);
      if (!assetRes.ok || !assetId) {
        return json(
          { ok: false, stage: "upload-asset", status: assetRes.status, detail: asset.data ?? asset.text.slice(0, 500) },
          502,
        );
      }

      // 3) 提交 fl2v 首尾同圖
      const submitRes = await fetch(`${LINSEEK_BASE}/queue/minimax-h3`, {
        method: "POST",
        headers: {
          ...auth,
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          billing_mode: "monthly",
          monthly_plan_id: "entry",
          input: {
            mode: "fl2v",
            prompt,
            first_frame: assetId,
            last_frame: assetId,
            resolution: "480p",
            duration: 5,
            aspect_ratio: "1:1",
          },
        }),
      });
      const submit = await readJsonSafe(submitRes);
      const requestId = pick(submit.data, ["request.id", "request.request_id", "request_id", "id", "data.request_id", "data.id", "data.request.id"]);
      console.log(`[linseek-test] submit status=${submitRes.status} request_id=${requestId ?? "missing"}`);
      if (!submitRes.ok || !requestId) {
        return json(
          { ok: false, stage: "submit", status: submitRes.status, asset_id: assetId, detail: submit.data ?? submit.text.slice(0, 500) },
          502,
        );
      }
      return json({ ok: true, request_id: requestId, asset_id: assetId, raw: submit.data });
    }

    if (action === "status") {
      const id = url.searchParams.get("id");
      if (!id) return json({ ok: false, error: "missing id" }, 400);
      const res = await fetch(`${LINSEEK_BASE}/requests/${encodeURIComponent(id)}`, {
        headers: auth,
      });
      const body = await readJsonSafe(res);
      const status = pick(body.data, ["request.status", "status", "data.status", "state", "data.state", "data.request.status"]);
      const videoUrl = pick(body.data, [
        "request.output.video_url",
        "output.video_url",
        "data.output.video_url",
        "video_url",
        "data.video_url",
        "output.url",
        "data.request.output.video_url",
      ]);
      console.log(`[linseek-test] status poll http=${res.status} status=${status ?? "?"} video=${videoUrl ? "yes" : "no"}`);
      return json(
        { ok: res.ok, request_id: id, status, video_url: videoUrl, raw: body.data ?? body.text.slice(0, 500) },
        res.ok ? 200 : 502,
      );
    }

    if (action === "video") {
      const id = url.searchParams.get("id");
      if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) {
        return json({ ok: false, error: "missing or invalid id" }, 400);
      }
      const res = await fetch(`${LINSEEK_BASE}/requests/${encodeURIComponent(id)}/video`, {
        headers: auth,
      });
      console.log(`[linseek-test] video proxy http=${res.status} id=${id}`);
      if (!res.ok || !res.body) {
        const body = await readJsonSafe(res);
        return json(
          { ok: false, stage: "video", status: res.status, detail: body.data ?? body.text.slice(0, 500) },
          502,
        );
      }
      const headers = {
        "content-type": res.headers.get("content-type") || "video/mp4",
        "content-disposition": `attachment; filename="${id}.mp4"`,
        "cache-control": "private, max-age=3600",
      };
      const len = res.headers.get("content-length");
      if (len) headers["content-length"] = len;
      return new Response(res.body, { status: 200, headers });
    }

    return json({ ok: false, error: "action must be submit, submit2, upload-seed, submit-seed, submit-asset, status or video" }, 400);
  } catch (err) {
    console.log(`[linseek-test] error ${err?.message ?? err}`);
    return json({ ok: false, error: String(err?.message ?? err) }, 500);
  }
};
