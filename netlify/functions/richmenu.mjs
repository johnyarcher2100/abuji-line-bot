const TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;
async function api(path, opts = {}) {
  const r = await fetch(`https://api.line.me${path}`, {
    ...opts, headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", ...(opts.headers || {}) } });
  const t = await r.text();
  try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
}
export default async (req) => {
  if (req.headers.get("x-admin-password") !== process.env.ADMIN_PASSWORD)
    return Response.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  if (url.searchParams.get("list")) {
    const menus = await api("/v2/bot/richmenu/list");
    const alias = await api("/v2/bot/richmenu/alias/list");
    return Response.json({ menus: menus.body, alias: alias.body });
  }
  return Response.json({ error: "no action" }, { status: 400 });
};
