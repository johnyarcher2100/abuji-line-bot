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
  if (url.searchParams.get("image")) {
    const r = await fetch(`https://api-data.line.me/v2/bot/richmenu/${url.searchParams.get("image")}/content`,
      { headers: { Authorization: `Bearer ${TOKEN}` } });
    return new Response(await r.arrayBuffer(), { headers: { "Content-Type": r.headers.get("content-type") || "image/jpeg" } });
  }
  if (url.searchParams.get("list")) {
    const menus = await api("/v2/bot/richmenu/list");
    const alias = await api("/v2/bot/richmenu/alias/list");
    return Response.json({ menus: menus.body, alias: alias.body });
  }
  if (url.searchParams.get("create") === "life6") {
    const tabs = ["sticker", "life", "travel"].map((a, i) => ({
      bounds: { x: i * 833, y: 0, width: i === 2 ? 834 : 833, height: 202 },
      action: { label: ["貼圖專區", "生活助手", "旅遊頻道"][i], type: "richmenuswitch",
        data: ["切換到貼圖專區", "切換到生活助手", "切換到旅遊頻道"][i], richMenuAliasId: a } }));
    const cells = ["今日限免", "找股票", "找停車", "找景點", "垃圾車", "法拍屋"].map((t, i) => ({
      bounds: { x: (i % 3) * 833, y: 202 + Math.floor(i / 3) * 742, width: i % 3 === 2 ? 834 : 833, height: 742 },
      action: { label: t, type: "message", text: t } }));
    const created = await api("/v2/bot/richmenu", { method: "POST", body: JSON.stringify({
      size: { width: 2500, height: 1686 }, selected: true, name: "阿布吉生活助手 v7 今日限免6格 阿布吉選單",
      chatBarText: "阿布吉選單", areas: [...tabs, ...cells] }) });
    const id = created.body.richMenuId;
    if (!id) return Response.json({ step: "create", created }, { status: 500 });
    const img = await (await fetch("https://abuji-line-bot.netlify.app/life-menu.jpg")).arrayBuffer();
    const up = await fetch(`https://api-data.line.me/v2/bot/richmenu/${id}/content`, {
      method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "image/jpeg" }, body: img });
    if (!up.ok) return Response.json({ step: "upload", status: up.status, id }, { status: 500 });
    const alias = await api("/v2/bot/richmenu/alias/life", { method: "POST",
      body: JSON.stringify({ richMenuId: id }) });
    return Response.json({ ok: true, id, alias: alias.body });
  }
  return Response.json({ error: "no action" }, { status: 400 });
};
// create life 6-grid handled in default export via ?create=life6
