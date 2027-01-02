export default async (req) => {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const url = new URL(req.url);
  async function list(prefix) {
    const r = await fetch(`${base}/storage/v1/object/list/sticker-images`, { method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix, limit: 1000 }) });
    const items = await r.json().catch(() => []);
    return Array.isArray(items) ? items : [];
  }
  const files = [];
  async function walk(prefix) {
    for (const i of await list(prefix)) {
      const p = prefix ? `${prefix}/${i.name}` : i.name;
      if (i.id) files.push({ path: p, size: i.metadata?.size || 0 }); else await walk(p);
    }
  }
  if (url.searchParams.get("clean") === "relay") {
    await walk("relay-jobs");
    let deleted = 0;
    for (let i = 0; i < files.length; i += 100) {
      const chunk = files.slice(i, i + 100).map((f) => f.path);
      const d = await fetch(`${base}/storage/v1/object/sticker-images`, { method: "DELETE",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: chunk }) });
      if (d.ok) deleted += chunk.length;
    }
    return Response.json({ relayFiles: files.length, deleted });
  }
  if (url.searchParams.get("sign") === "1") {
    const prefix = url.searchParams.get("prefix") || "";
    await walk(prefix);
    const signed = [];
    for (let i = 0; i < files.length; i += 100) {
      const chunk = files.slice(i, i + 100);
      const r = await fetch(`${base}/storage/v1/object/sign/sticker-images`, { method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 3600, paths: chunk.map((f) => f.path) }) });
      const arr = await r.json().catch(() => []); if(!signed.length) signed.push({debug:r.status,body:JSON.stringify(arr).slice(0,300)});
      for (const [j, s] of (Array.isArray(arr) ? arr : []).entries())
        if (s.signedURL) signed.push({ path: chunk[j].path, size: chunk[j].size, url: base + "/storage/v1" + s.signedURL });
    }
    return Response.json({ count: files.length, signed: signed.length, files: signed });
  }
  if (req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    const paths = Array.isArray(body.paths) ? body.paths.slice(0, 500) : [];
    let deleted = 0;
    for (let i = 0; i < paths.length; i += 100) {
      const chunk = paths.slice(i, i + 100);
      const d = await fetch(`${base}/storage/v1/object/sticker-images`, { method: "DELETE",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: chunk }) });
      if (d.ok) deleted += chunk.length;
    }
    return Response.json({ deleted });
  }
  return Response.json({ ok: true });
};
