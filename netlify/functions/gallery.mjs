// 我的貼圖＋打包區 LIFF 畫廊後端
// 身分：LIFF ID token 向 LINE 驗證，sub 即 line_user_id，不信任前端傳的 userId
import { getClient } from "./lib/coupon.mjs";
import { getState, setState, signStickerImages } from "./lib/sticker.mjs";

const LIFF_CHANNEL_ID = "2013509318";
const json = (status, body) => new Response(JSON.stringify(body),
  { status, headers: { "Content-Type": "application/json" } });

async function verifyUser(idToken) {
  if (!idToken) return null;
  const res = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: idToken, client_id: LIFF_CHANNEL_ID }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.sub || null;
}

async function loadGallery(db, userId) {
  const st = await getState(db, userId);
  const pack = st?.data?.pack || { selected: [], main: null, tab: null };
  const sets = await db.select("sticker_sets",
    `line_user_id=eq.${encodeURIComponent(userId)}&status=eq.done&select=id,created_at&order=created_at.desc&limit=100`);
  const imgs = sets?.length ? await db.select("sticker_images",
    `set_id=in.(${sets.map((x) => x.id).join(",")})&select=storage_path&order=created_at.desc&limit=1000`) : [];
  const mine = (imgs || []).slice(0, 12).map((x) => x.storage_path);
  const allPaths = [...new Set([...mine, ...(pack.selected || [])])];
  const urls = await signStickerImages(allPaths);
  const urlOf = Object.fromEntries(allPaths.map((p, i) => [p, urls[i]]));
  return { st, pack,
    mine: mine.map((p) => ({ path: p, url: urlOf[p] })).filter((x) => x.url),
    selected: (pack.selected || []).map((p) => ({ path: p, url: urlOf[p] })).filter((x) => x.url),
    main: pack.main || null, tab: pack.tab || null };
}

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "method" });
  let body; try { body = await req.json(); } catch { return json(400, { error: "bad json" }); }
  const userId = await verifyUser(body.idToken).catch(() => null);
  if (!userId) return json(401, { error: "unauthorized" });
  const db = getClient();
  try {
    if (body.action === "list") {
      const g = await loadGallery(db, userId);
      return json(200, { mine: g.mine, selected: g.selected, main: g.main, tab: g.tab });
    }
    const g = await loadGallery(db, userId);
    const pack = { selected: [...(g.pack.selected || [])], main: g.pack.main || null,
      tab: g.pack.tab || null, removed: g.pack.removed || [], rescueDone: true };
    if (body.action === "toggle") {
      const path = String(body.path || "");
      if (!path.startsWith(userId + "/") || path.includes("..")) return json(400, { error: "bad path" });
      if (pack.selected.includes(path)) {
        pack.selected = pack.selected.filter((x) => x !== path);
        pack.removed = [...new Set([...pack.removed, path])];
        if (pack.main === path) pack.main = null;
        if (pack.tab === path) pack.tab = null;
      } else {
        if (pack.selected.length >= 40) return json(400, { error: "打包區已滿 40 張" });
        pack.selected.push(path);
        pack.removed = pack.removed.filter((x) => x !== path);
      }
    } else if (body.action === "delete") {
      const paths = [...new Set(body.paths || [])].filter((x) =>
        typeof x === "string" && x.startsWith(userId + "/") && !x.includes("..")
        && !pack.selected.includes(x));
      const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
      const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
      for (const path of paths) {
        const r = await fetch(`${base}/storage/v1/object/sticker-images/${path}`,
          { method: "DELETE", headers, signal: AbortSignal.timeout(8000) });
        if (r.ok || r.status === 404)
          await db.rest(`sticker_images?storage_path=eq.${encodeURIComponent(path)}`, { method: "DELETE" });
      }
    } else if (body.action === "reorder") {
      const order = (body.selected || []).filter((x) => pack.selected.includes(x));
      if (order.length !== pack.selected.length) return json(400, { error: "order mismatch" });
      pack.selected = order;
    } else if (body.action === "mainTab") {
      if (body.main && pack.selected.includes(body.main)) pack.main = body.main;
      if (body.tab && pack.selected.includes(body.tab)) pack.tab = body.tab;
    } else return json(400, { error: "unknown action" });
    await setState(db, userId, g.st?.step || "idle", { ...(g.st?.data || {}), pack }, g.st);
    const after = await loadGallery(db, userId);
    return json(200, { mine: after.mine, selected: after.selected, main: after.main, tab: after.tab });
  } catch (e) {
    console.error("gallery failed", e.message);
    return json(500, { error: "暫時無法讀取，請稍後再試" });
  }
};
