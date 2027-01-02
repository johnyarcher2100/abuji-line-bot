export default async (req) => {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  async function list(prefix) {
    const r = await fetch(`${base}/storage/v1/object/list/flight-videos`, { method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix, limit: 1000 }) });
    const items = await r.json().catch(() => []);
    return Array.isArray(items) ? items : [];
  }
  const files = [];
  async function walk(prefix) {
    for (const i of await list(prefix)) {
      const p = prefix ? `${prefix}/${i.name}` : i.name;
      if (i.id) files.push(p); else await walk(p);
    }
  }
  await walk("");
  const out = { count: files.length };
  if (new URL(req.url).searchParams.get("clean") === "1" && files.length) {
    const d = await fetch(`${base}/storage/v1/object/flight-videos`, { method: "DELETE",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: files }) });
    out.deleteStatus = d.status; out.deleted = files.length;
  }
  return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
};
