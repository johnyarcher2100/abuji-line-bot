// 阿布吉貼圖生成（Netlify Background Function，檔名 -background 後綴）
// 為什麼需要它：一般同步函式會在約 30 秒被切斷（2026-12-18 05:44 日誌 Duration: 30000 ms），
// 生圖常常超過這個時間，圖還沒存進 Supabase 就被砍掉。
// Background Function 可跑最長 15 分鐘，結果存 Supabase，用戶點「🖼️ 我的貼圖」取回，不用推播。
// 只接受 webhook 帶正確內部金鑰的呼叫；任何錯誤都只把該組標記 failed，
// 絕不 throw——Netlify 對失敗的 background function 會自動重試，throw 會造成重複生圖、重複扣費。
import crypto from "node:crypto";
import { getClient } from "./lib/coupon.mjs";
import { generateStickers, generateStickerSheet, sliceStickerSheet, storeStickerImage, photoSafeSubject, getState, setState, assertStyleForMode, assertSubjectPresent } from "./lib/sticker.mjs";

function keyOk(given) {
  const expected = process.env.ADMIN_PASSWORD || "";
  if (!expected || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async (req) => {
  let setId = null;
  let claimToken = null;
  try {
    if (!keyOk(req.headers.get("x-internal-key"))) {
      console.error("sticker background: unauthorized");
      return new Response("unauthorized", { status: 401 });
    }
    const body = await req.json().catch(() => ({}));
    setId = body.setId;
    const { userId, style, mode } = body;
    // 生成閘門第二層（2026-12-24 audit）：模式/主角/風格家族完整性，
    // 照片配卡通風格、真人風格缺照片、未知風格、subject 只剩場景一律停止，
    // 絕不降級、絕不自動轉換成未選的卡通化、絕不用預設風格硬生。
    if (!["set", "single", "animate"].includes(mode || "single"))
      throw new Error(`未知生成模式（${mode}），已停止生成`);
    assertSubjectPresent(body.subject);
    const finalStyle = assertStyleForMode(style, body.photoUrl || null);
    const subject = body.photoUrl ? photoSafeSubject(body.subject) : body.subject;
    if (!setId || !userId || !subject) return new Response("bad request", { status: 400 });

    const db = getClient();
    const sets = await db.select("sticker_sets", `id=eq.${encodeURIComponent(setId)}`);
    const set = sets?.[0];
    if (!set) return new Response("set not found", { status: 404 });
    if (set.line_user_id !== userId) throw new Error("set 擁有者不符，已停止生成");
    // 已完成/已失敗就跳過，避免 Netlify 重試造成重複生圖扣費
    if (set.status === "done" || set.status === "failed") {
      return new Response("already finished", { status: 200 });
    }
    // 原子 claim：同一 set 被重複觸發/Netlify 重試時，只有搶到 claim 的那次能生圖。
    // 用 error 欄位當 claim 標記（完成時清掉）；條件式 PATCH 只有一個請求會成功。
    // claim 超過 13 分鐘（背景上限 15 分鐘、疑似已死）才允許接手，避免永久卡住。
    const claim = `claim:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
    claimToken = claim;
    let claimed = await db.update("sticker_sets",
      `id=eq.${encodeURIComponent(setId)}&status=in.(generating,pending)&error=is.null`,
      { error: claim, updated_at: new Date().toISOString() }).catch(() => []);
    if (!claimed?.length && /^claim:\d+:/.test(set.error || "")
        && Date.now() - Number(set.error.split(":")[1]) > 13 * 60 * 1000) {
      claimed = await db.update("sticker_sets",
        `id=eq.${encodeURIComponent(setId)}&status=eq.generating&error=eq.${encodeURIComponent(set.error)}`,
        { error: claim, updated_at: new Date().toISOString() }).catch(() => []);
    }
    if (!claimed?.length) {
      console.log("[sticker-bg] duplicate trigger skipped (already claimed)", setId);
      return new Response("already claimed", { status: 200 });
    }

    console.log("[sticker-bg] start", setId, style, subject, mode || "single", "photoMode=", !!body.photoUrl);
    let urls;
    if (mode === "animate") {
      // 洗歌規則：做貼圖不用 MiniMax；動態暫停，舊卡觸發也明示失敗，不默默生成。
      throw new Error("動態貼圖暫停中（做貼圖不使用 MiniMax），請改做靜態貼圖");
    } else if (mode === "set") {
      const prevState = await getState(db, userId).catch(() => null);
      const recentTexts = prevState?.data?.recentMemeTexts || [];
      const recentPoses = prevState?.data?.recentPoseIds || [];
      const recentFingerprints = prevState?.data?.recentCellFingerprints || [];
      let usedTexts = [], usedPoses = [], usedFingerprints = [];
      const sheet = await generateStickerSheet({ style: finalStyle, subject, photoUrl: body.photoUrl || null,
        recentTexts, onTexts: (t) => { usedTexts = t; }, recentPoses, onPoses: (x) => { usedPoses = x; },
        recentFingerprints, onFingerprints: (x) => { usedFingerprints = x; } });
      // 跨組避重：梗話最近 120 個（約 10 組）、動作最近 48 個（約 4 組）、
      // 整格組合指紋最近 240 格（約 20 組），setState 會保留其他欄位
      // 背景生成耗時 1-2 分鐘，期間用戶可能已開始新一組引導（選照片/風格/裝扮）。
      // 寫 recent 時必須重讀「現在」的狀態合併，絕不能用生成開始時的舊快照整列覆蓋，
      // 否則新流程的主角/照片/風格/裝扮會被洗掉、只剩場景（2026-12-24 綠恐龍事件）。
      // 重讀失敗就跳過 recent 更新，絕不用生成開始的舊快照整列覆蓋新流程
      const curState = await getState(db, userId).catch(() => undefined);
      if (curState !== undefined) {
        const cur = curState?.data || {};
        await setState(db, userId, curState?.step ?? "idle",
          { ...cur,
            recentMemeTexts: [...usedTexts, ...(cur.recentMemeTexts || recentTexts)].slice(0, 120),
            recentPoseIds: [...usedPoses, ...(cur.recentPoseIds || recentPoses)].slice(0, 48),
            recentCellFingerprints: [...usedFingerprints, ...(cur.recentCellFingerprints || recentFingerprints)].slice(0, 240) },
          curState).catch((e) => console.error("[sticker-bg] recent merge skipped", e.message));
      } else console.error("[sticker-bg] recent merge skipped: state read failed");
      console.log("[sticker-bg] sheet generated, slicing 12");
      const cells = await sliceStickerSheet(sheet);
      urls = cells.map((c) => `data:image/png;base64,${c.toString("base64")}`);
    } else {
      urls = await generateStickers({ style: finalStyle, subject, photoUrl: body.photoUrl || null });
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
    await db.update("sticker_sets",
      `id=eq.${encodeURIComponent(setId)}&error=eq.${encodeURIComponent(claim)}`,
      { status: "done", image_count: storedPaths.length, error: null, updated_at: new Date().toISOString() });
    console.log("[sticker-bg] done", subject, storedPaths.length);
    // 「我的貼圖」上限 12 張（洗歌 2026-12-22 定案，取代舊 48）：
    // 新一組完成就直接換掉舊的未入選，不用用戶自己刪除作業。
    // 只留最新 12 張；已入選打包區的是 pack/ 複製份（不在 sticker_images），
    // 天然不受影響。舊版打包區若還留原圖路徑、或已捐扭蛋還在獎品池的，
    // 一律保護不刪，免得打包區/獎品池指向不存在的檔案。
    try {
      const allSets = await db.select("sticker_sets",
        `line_user_id=eq.${encodeURIComponent(userId)}&status=eq.done&order=created_at.desc&limit=100`);
      const [packState, donated] = await Promise.all([
        db.select("sticker_state", `line_user_id=eq.${encodeURIComponent(userId)}`).catch(() => []),
        db.select("gacha_prizes",
          `donor_id=eq.${encodeURIComponent(userId)}&status=eq.available&select=source_path&limit=20`).catch(() => []),
      ]);
      const stData = packState?.[0]?.data || {};
      const packData = stData.pack || (packState?.[0]?.step === "pack" ? stData : {});
      const protectedPaths = new Set([
        ...(packData.selected || []), packData.main, packData.tab,
        ...(donated || []).map((r) => r.source_path),
      ].filter(Boolean));
      const supaBase = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
      const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
      let count = 0, replaced = 0;
      for (const set of allSets || []) {
        const imgs = await db.select("sticker_images", `set_id=eq.${set.id}&order=idx.asc`);
        for (const im of imgs || []) {
          count++;
          if (count > 12 && !protectedPaths.has(im.storage_path)
              && !im.storage_path.includes("/pack/")) {
            await fetch(`${supaBase}/storage/v1/object/sticker-images/${im.storage_path}`,
              { method: "DELETE", headers }).catch(() => {});
            await db.rest(`sticker_images?id=eq.${im.id}`, { method: "DELETE" }).catch(() => {});
            replaced++;
            console.log("[sticker-bg] replaced old unselected", im.storage_path);
          }
        }
      }
      console.log(`[sticker-bg] my-stickers cap12 kept=${Math.min(count, 12)} replaced=${replaced}`);
    } catch (e) { console.error("[sticker-bg] cleanup failed", e.message); }
  } catch (err) {
    console.error("[sticker-bg] FAILED", err.message, err.stack);
    if (setId) {
      try {
        await getClient().update("sticker_sets",
          `id=eq.${encodeURIComponent(setId)}${claimToken ? `&error=eq.${encodeURIComponent(claimToken)}` : ""}`,
          { status: "failed", image_count: 0, error: String(err.message).slice(0, 500),
            updated_at: new Date().toISOString() });
      } catch {}
    }
    // 不 throw，避免 Netlify 自動重試重複生圖
  }
  return new Response("ok", { status: 200 });
};
