// relay-image: 以本站網域代理 relay-generate 結果圖,供 linseek submit2(限本站網域)抓圖。
// GET /.netlify/functions/relay-image/<job_id>.png -> private bucket sticker-images relay-jobs/<job_id>.png
// ?w=270 經 Netlify Image CDN 縮小(原圖約1.7MB,linseek submit2 上傳會逾時;縮圖約120KB)。
// job_id 為 UUID 不可猜,與 relay-generate GET 回 signed_url 的存取模型同級;金鑰只讀 env 不回傳。
const JOB_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.png$/i;
export default async (req) => {
  const u = new URL(req.url);
  const m = u.pathname.match(JOB_RE);
  if (m && u.searchParams.get("w") === "270") {
    const cdn = new URL("/.netlify/images", u.origin);
    cdn.searchParams.set("url", `/.netlify/functions/relay-image/${m[1]}.png`);
    cdn.searchParams.set("w", "270"); cdn.searchParams.set("h", "270"); cdn.searchParams.set("fit", "contain");
    const r = await fetch(cdn).catch(() => null);
    if (r && r.ok) return new Response(r.body, { status: 200, headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" } });
    // CDN 失敗落回原圖路徑
  }
  if (!m) return new Response(JSON.stringify({ ok: false, error: "invalid job png path" }), { status: 400, headers: { "content-type": "application/json" } });
  const base = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!base || !key) return new Response(JSON.stringify({ ok: false, error: "supabase env missing" }), { status: 500, headers: { "content-type": "application/json" } });
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  const res = await fetch(`${base}/storage/v1/object/sticker-images/relay-jobs/${m[1]}.png`, {
    headers: { apikey: key, ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) },
  });
  if (!res.ok) return new Response(JSON.stringify({ ok: false, error: `storage ${res.status}` }), { status: 502, headers: { "content-type": "application/json" } });
  return new Response(res.body, { status: 200, headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" } });
};
