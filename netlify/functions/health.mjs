export default async (req) => {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const out = {};
  try {
    const r = await fetch(`${base}/storage/v1/object/list/flight-videos`, { method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix: "", limit: 1000 }) });
    const items = await r.json().catch(() => []);
    out.listStatus = r.status; out.count = Array.isArray(items) ? items.length : items;
    if (new URL(req.url).searchParams.get("clean") === "1" && Array.isArray(items) && items.length) {
      const names = items.map((i) => i.name).filter(Boolean);
      const d = await fetch(`${base}/storage/v1/object/flight-videos`, { method: "DELETE",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: names }) });
      out.deleteStatus = d.status; out.deleted = names.length;
      out.deleteBody = (await d.text()).slice(0, 200);
    }
  } catch (e) { out.err = e.message; }
  return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
};
