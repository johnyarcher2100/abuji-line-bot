// 阿布吉貼圖生成（Netlify Background Function，檔名 -background 後綴）
// 為什麼需要它：一般同步函式會在約 30 秒被切斷（2026-12-18 05:44 日誌 Duration: 30000 ms），
// 生圖常常超過這個時間，圖還沒存進 Supabase 就被砍掉。
// Background Function 可跑最長 15 分鐘，結果存 Supabase，用戶點「🖼️ 我的貼圖」取回，不用推播。
// 只接受 webhook 帶正確內部金鑰的呼叫；任何錯誤都只把該組標記 failed，
// 絕不 throw——Netlify 對失敗的 background function 會自動重試，throw 會造成重複生圖、重複扣費。
import crypto from "node:crypto";
import { getClient } from "./lib/coupon.mjs";
import { generateStickers, generateStickerSheet, sliceStickerSheet, storeStickerImage, makeBounceApng, animateViaHailuo } from "./lib/sticker.mjs";

function keyOk(given) {
  const expected = process.env.ADMIN_PASSWORD || "";
  if (!expected || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async (req) => {
  let setId = null;
  try {
    if (!keyOk(req.headers.get("x-internal-key"))) {
      console.error("sticker background: unauthorized");
      return new Response("unauthorized", { status: 401 });
    }
    const body = await req.json().catch(() => ({}));
    setId = body.setId;
    const { userId, style, subject, mode } = body;
    if (!setId || !userId || !subject) return new Response("bad request", { status: 400 });

    const db = getClient();
    const sets = await db.select("sticker_sets", `id=eq.${encodeURIComponent(setId)}`);
    const set = sets?.[0];
    if (!set) return new Response("set not found", { status: 404 });
    // 已完成/已失敗就跳過，避免 Netlify 重試造成重複生圖扣費
    if (set.status === "done" || set.status === "failed") {
      return new Response("already finished", { status: 200 });
    }

    console.log("[sticker-bg] start", setId, style, subject, mode || "single");
    let urls;
    if (mode === "animate") {
      // 下載原圖 → 程式彈跳 APNG → 存回 Supabase
      const supaBase = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
      const headers = key.startsWith("sb_") ? { apikey: key }
        : { apikey: key, Authorization: `Bearer ${key}` };
      const dl = await fetch(`${supaBase}/storage/v1/object/sticker-images/${body.path}`, { headers });
      if (!dl.ok) throw new Error(`animate download ${dl.status}`);
      const apng = await animateViaHailuo(Buffer.from(await dl.arrayBuffer()));
      console.log("[sticker-bg] apng made", apng.length, "bytes");
      urls = [`data:image/png;base64,${apng.toString("base64")}`];
    } else if (mode === "set") {
      const sheet = await generateStickerSheet({ style: style || set.style || "korean", subject, photoUrl: body.photoUrl || null });
      console.log("[sticker-bg] sheet generated, slicing 12");
      const cells = await sliceStickerSheet(sheet);
      urls = cells.map((c) => `data:image/png;base64,${c.toString("base64")}`);
    } else {
      urls = await generateStickers({ style: style || set.style || "korean", subject, photoUrl: body.photoUrl || null });
    }
    console.log("[sticker-bg] generated", urls.length);
    const stamp = Date.now();
    // 逐張存進 Supabase；只有真的存成功的才寫進 sticker_images，
    // 不然「我的貼圖」會指向不存在的檔案、簽不出連結。
    const storedPaths = [];
    await Promise.all(urls.map(async (u, i) => {
      const path = `${userId}/${stamp}-${i}.png`;
      try {
        await storeStickerImage(u, path, mode === "animate");
        storedPaths.push({ idx: i, storage_path: path });
      } catch (e) {
        console.error("[sticker-bg] store failed", i, e.message);
      }
    }));
    if (!storedPaths.length) throw new Error("生成成功但存進 Supabase 失敗");

    for (const p of storedPaths.sort((a, b) => a.idx - b.idx)) {
      await db.insert("sticker_images", { set_id: setId, idx: p.idx, storage_path: p.storage_path });
    }
    await db.update("sticker_sets", `id=eq.${encodeURIComponent(setId)}`,
      { status: "done", image_count: storedPaths.length, updated_at: new Date().toISOString() });
    console.log("[sticker-bg] done", subject, storedPaths.length);
    // 超過 48 張自動刪除最舊的（檔案+紀錄）
    try {
      const allSets = await db.select("sticker_sets",
        `line_user_id=eq.${encodeURIComponent(userId)}&status=eq.done&order=created_at.desc&limit=100`);
      let count = 0;
      const packState = await db.select("sticker_state",
        `line_user_id=eq.${encodeURIComponent(userId)}`).catch(() => []);
      const packData = packState?.[0]?.step === "pack" ? packState[0].data : {};
      const protectedPaths = new Set([...(packData.selected || []), packData.main, packData.tab].filter(Boolean)); const supaBase = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
      const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
      for (const set of allSets || []) {
        const imgs = await db.select("sticker_images", `set_id=eq.${set.id}&order=idx.asc`);
        for (const im of imgs || []) {
          count++;
          if (count > 48 && !protectedPaths.has(im.storage_path)) {
            await fetch(`${supaBase}/storage/v1/object/sticker-images/${im.storage_path}`,
              { method: "DELETE", headers }).catch(() => {});
            await db.rest(`sticker_images?id=eq.${im.id}`, { method: "DELETE" }).catch(() => {});
            console.log("[sticker-bg] auto-deleted old", im.storage_path);
          }
        }
      }
    } catch (e) { console.error("[sticker-bg] cleanup failed", e.message); }
  } catch (err) {
    console.error("[sticker-bg] FAILED", err.message, err.stack);
    if (setId) {
      try {
        await getClient().update("sticker_sets", `id=eq.${encodeURIComponent(setId)}`,
          { status: "failed", image_count: 0, error: String(err.message).slice(0, 500),
            updated_at: new Date().toISOString() });
      } catch {}
    }
    // 不 throw，避免 Netlify 自動重試重複生圖
  }
  return new Response("ok", { status: 200 });
};
