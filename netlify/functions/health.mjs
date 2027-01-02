export default async () => {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  async function list(bucket, prefix) {
    const r = await fetch(`${base}/storage/v1/object/list/${bucket}`, { method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix, limit: 1000 }) });
    const items = await r.json().catch(() => []);
    return Array.isArray(items) ? items : [];
  }
  const buckets = {};
  for (const bucket of ["sticker-images", "coupons", "flight-videos"]) {
    let count = 0, bytes = 0; const byTop = {};
    async function walk(prefix, top) {
      for (const i of await list(bucket, prefix)) {
        const p = prefix ? `${prefix}/${i.name}` : i.name;
        if (i.id) { count++; const sz = i.metadata?.size || 0; bytes += sz;
          const t = top || i.name.split("-")[0];
          byTop[t] = byTop[t] || { count: 0, bytes: 0 }; byTop[t].count++; byTop[t].bytes += sz;
        } else await walk(p, top || i.name);
      }
    }
    await walk("", null);
    buckets[bucket] = { count, mb: +(bytes / 1048576).toFixed(1),
      top: Object.entries(byTop).sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 8)
        .map(([k, v]) => [k.slice(0, 24), v.count, +(v.bytes / 1048576).toFixed(1)]) };
  }
  return new Response(JSON.stringify(buckets), { headers: { "Content-Type": "application/json" } });
};
