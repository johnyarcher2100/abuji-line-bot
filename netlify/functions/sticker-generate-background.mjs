// 阿布吉貼圖生成（Netlify Background Function，檔名 -background 後綴）
// 為什麼需要它：一般同步函式會在約 30 秒被切斷（2026-12-18 05:44 日誌 Duration: 30000 ms），
// 生圖常常超過這個時間，圖還沒存進 Supabase 就被砍掉。
// Background Function 可跑最長 15 分鐘，結果存 Supabase，用戶點「🖼️ 我的貼圖」取回，不用推播。
// 只接受 webhook 帶正確內部金鑰的呼叫；任何錯誤都只把該組標記 failed，
// 絕不 throw——Netlify 對失敗的 background function 會自動重試，throw 會造成重複生圖、重複扣費。
import crypto from "node:crypto";
import { getClient } from "./lib/coupon.mjs";
import { generateStickers, generateStickerSheet, sliceStickerSheet, storeStickerImage, photoSafeSubject, getState, setState, assertStyleForMode, assertSubjectPresent, assertSceneMode, assertPhotoVignetteGeneration, mergeMemeCycle, buildPackZip, pack40Batches } from "./lib/sticker.mjs";

function keyOk(given) {
  // 三密碼分開：背景生成只認 INTERNAL_KEY，不再兼用 ADMIN_PASSWORD；
  // 未設 INTERNAL_KEY 一律 fail-closed（明示 log），不默默放行/不退回管理密碼
  const expected = process.env.INTERNAL_KEY || "";
  if (!expected) console.error("sticker background: INTERNAL_KEY not set, refusing (fail-closed)");
  if (!expected || !given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async (req) => {
  let setId = null;
  let claimToken = null;
  let pack40UserId = null;
  try {
    if (!keyOk(req.headers.get("x-internal-key"))) {
      console.error("sticker background: unauthorized");
      return new Response("unauthorized", { status: 401 });
    }
    const body = await req.json().catch(() => ({}));
    setId = body.setId;
    const { userId, style, mode } = body;
    if (mode === "pack40") pack40UserId = userId;
    if (!setId || !userId) return new Response("bad request", { status: 400 });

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
    let claimed = await db.update("sticker_sets",
      `id=eq.${encodeURIComponent(setId)}&status=in.(generating,pending)&error=is.null`,
      { error: claim, updated_at: new Date().toISOString() });
    if (!claimed?.length) {
      // 接手判定用重讀的最新列（不用進門時的舊快照）；claim 逾 13 分鐘才接手，
      // 條件式 update 保證接手冪等：只有一個請求能把舊 claim 換成自己的
      const fresh = (await db.select("sticker_sets", `id=eq.${encodeURIComponent(setId)}`))?.[0];
      if (fresh?.status === "done" || fresh?.status === "failed")
        return new Response("already finished", { status: 200 });
      const m = /^claim:(\d+):/.exec(fresh?.error || "");
      if (m && Date.now() - Number(m[1]) > 13 * 60 * 1000) {
        claimed = await db.update("sticker_sets",
          `id=eq.${encodeURIComponent(setId)}&status=eq.generating&error=eq.${encodeURIComponent(fresh.error)}`,
          { error: claim, updated_at: new Date().toISOString() });
      }
    }
    if (!claimed?.length) {
      console.log("[sticker-bg] duplicate trigger skipped (already claimed)", setId);
      return new Response("already claimed", { status: 200 });
    }
    claimToken = claim;
    // 生成閘門第二層（2026-12-24 audit）在 claim 之後才 assert：
    // 未搶到 claim 的重複觸發不重複驗證/不把別人進行中的組標 failed；
    // 搶到後 assert 失敗由 catch 以 claim 條件標 failed，明示不降級生成。
    if (!["set", "pack40", "single", "animate"].includes(mode || "single"))
      throw new Error(`未知生成模式（${mode}），已停止生成`);
    // 生成端 assert（2026-12-30 照片-only＋5 小景）：有照片＋真人風格＋
    // 場景屬於 5 種之一＋sceneMode=vignette，缺任一標 failed 不降級生成
    assertPhotoVignetteGeneration({ photoUrl: body.photoUrl || null, style,
      scene: body.scene || null, sceneMode: body.sceneMode || null });
    const sceneMode = "vignette";
    assertSubjectPresent(body.subject);
    const finalStyle = assertStyleForMode(style, body.photoUrl || null);
    const subject = photoSafeSubject(body.subject);
    if (!subject) throw new Error("主角遺失，已停止生成");

    console.log("[sticker-bg] start", setId, style, mode || "single", "photoMode=", !!body.photoUrl, "sceneMode=", sceneMode);
    let urls;
    if (mode === "animate") {
      // 洗歌規則：做貼圖不用 MiniMax；動態暫停，舊卡觸發也明示失敗，不默默生成。
      throw new Error("動態貼圖暫停中（做貼圖不使用 MiniMax），請改做靜態貼圖");
    } else if (mode === "set" || mode === "pack40") {
      const prevState = await getState(db, userId);
      let recentTexts = prevState?.data?.recentMemeTexts || [];
      let recentPoses = prevState?.data?.recentPoseIds || [];
      let recentFingerprints = prevState?.data?.recentCellFingerprints || [];
      let memeCycle = prevState?.data?.memeCycle || null;
      let allUsedTexts = [], allUsedPoses = [], allUsedFingerprints = [], nextMemeCycle = null;
      const batches = mode === "pack40" ? pack40Batches() : [12];
      const allCells = [];
      const setProgress = async (batch, done, stage = "generating") => {
        if (mode !== "pack40") return;
        try {
          const curS = await getState(db, userId);
          await setState(db, userId, curS?.step || "idle",
            { ...(curS?.data || {}), autoPackProgress: { setId, batch, batches: batches.length, done, total: 40, stage, updatedAt: Date.now() } }, curS);
        } catch (e) { console.error("[sticker-bg] pack40 progress skipped", e.message); }
      };
      await setProgress(1, 0);
      for (let b = 0; b < batches.length; b++) {
        let cells = null, lastErr = null;
        for (let attempt = 0; attempt < 2 && !cells; attempt++) {
          try {
            let usedTexts = [], usedPoses = [], usedFingerprints = [], cyc = null;
            const sheet = await generateStickerSheet({ style: finalStyle, subject, photoUrl: body.photoUrl || null, scene: body.scene, sceneMode,
              recentTexts, onTexts: (t) => { usedTexts = t; }, memeCycle, onMemeCycle: (c) => { cyc = c; },
              recentPoses, onPoses: (x) => { usedPoses = x; },
              recentFingerprints, onFingerprints: (x) => { usedFingerprints = x; } });
            const sliced = await sliceStickerSheet(sheet, fetch, sceneMode);
            if (sliced.length !== 12) throw new Error(`sheet slice ${sliced.length}/12`);
            cells = sliced.slice(0, batches[b]);
            // 批次間串接避重/梗字輪替：下一批不出本批出過的
            allUsedTexts.push(...usedTexts); allUsedPoses.push(...usedPoses); allUsedFingerprints.push(...usedFingerprints);
            recentTexts = [...usedTexts, ...recentTexts].slice(0, 120);
            recentPoses = [...usedPoses, ...recentPoses].slice(0, 48);
            recentFingerprints = [...usedFingerprints, ...recentFingerprints].slice(0, 240);
            if (cyc) { memeCycle = cyc; nextMemeCycle = cyc; }
          } catch (e) { lastErr = e; console.error(`[sticker-bg] batch ${b + 1} attempt ${attempt + 1} failed`, e.message); }
        }
        if (!cells) throw new Error(`一次打包第 ${b + 1}/${batches.length} 批生成失敗（已重試）：${lastErr?.message || "unknown"}`);
        allCells.push(...cells);
        console.log(`[sticker-bg] batch ${b + 1}/${batches.length} done cells=${allCells.length}`);
        await setProgress(Math.min(b + 2, batches.length), allCells.length);
      }
      const curState = await getState(db, userId).catch(() => undefined);
      if (curState !== undefined) {
        const cur = curState?.data || {};
        await setState(db, userId, curState?.step ?? "idle",
          { ...cur,
            recentMemeTexts: [...allUsedTexts, ...(cur.recentMemeTexts || [])].slice(0, 120),
            memeCycle: mergeMemeCycle(cur.memeCycle, nextMemeCycle),
            recentPoseIds: [...allUsedPoses, ...(cur.recentPoseIds || [])].slice(0, 48),
            recentCellFingerprints: [...allUsedFingerprints, ...(cur.recentCellFingerprints || [])].slice(0, 240) },
          curState).catch((e) => console.error("[sticker-bg] recent merge skipped", e.message));
      } else console.error("[sticker-bg] recent merge skipped: state read failed");
      urls = allCells.map((c) => `data:image/png;base64,${c.toString("base64")}`);
    } else {
      urls = await generateStickers({ style: finalStyle, subject, photoUrl: body.photoUrl || null, scene: body.scene, sceneMode });
    }
    console.log("[sticker-bg] generated", urls.length);
    const expected = mode === "pack40" ? 40 : mode === "set" ? 12 : urls.length;
    if (urls.length !== expected)
      throw new Error(`生成張數不齊 ${urls.length}/${expected}，不標 done`);
    // 逐張存進 Supabase；只有真的存成功的才寫進 sticker_images，
    // 不然「我的貼圖」會指向不存在的檔案、簽不出連結。
    const storedPaths = [];
    await Promise.all(urls.map(async (u, i) => {
      // 確定性路徑（setId+序號）+ x-upsert：claim 接手重跑覆蓋同一檔，不產生重複圖
      const path = mode === "pack40" ? `${userId}/pack/auto40-${setId}-${String(i).padStart(2, "0")}.png` : `${userId}/${setId}-${i}.png`;
      try {
        await storeStickerImage(u, path, mode === "animate", fetch, sceneMode);
        storedPaths.push({ idx: i, storage_path: path });
      } catch (e) {
        console.error("[sticker-bg] store failed", i, e.message);
      }
    }));
    // 部分成功不標 done：張數齊全才進完成路徑，否則標 failed 讓用戶用原選擇重生
    if (storedPaths.length !== expected)
      throw new Error(`存圖不齊 ${storedPaths.length}/${expected}，不標 done`);
    // 接手重跑冪等：先清本組舊 image 列再 insert，不重複累積
    await db.rest(`sticker_images?set_id=eq.${encodeURIComponent(setId)}`, { method: "DELETE" });
    for (const p of storedPaths.sort((a, b) => a.idx - b.idx)) {
      await db.insert("sticker_images", { set_id: setId, idx: p.idx, storage_path: p.storage_path });
    }
    const finalRows = await db.update("sticker_sets",
      `id=eq.${encodeURIComponent(setId)}&error=eq.${encodeURIComponent(claim)}`,
      { status: "done", image_count: storedPaths.length, error: null, updated_at: new Date().toISOString() });
    if (!finalRows?.length) throw new Error("final update lost claim, not marked done by this worker");
    console.log("[sticker-bg] done", setId, storedPaths.length);
    // 成功後清 lastGen（重生入口只留給失敗組）；只清與本組 subject/style 相符的那筆
    try {
      const stDone = await getState(db, userId);
      const lg = stDone?.data?.lastGen;
      if (lg && lg.subject === body.subject && lg.style === style) {
        const { lastGen: _lg, ...restDone } = stDone.data || {};
        await setState(db, userId, stDone.step || "idle", restDone, stDone);
      }
    } catch (e) { console.error("[sticker-bg] lastGen clear skipped", e.message); }
    if (mode === "pack40") {
      // 40 張全存好才取代打包區（失敗時原清單不動）；主圖第1張、標籤第2張自動選好
      const selected = storedPaths.sort((a, b) => a.idx - b.idx).map((x) => x.storage_path);
      const main = selected[0], tab = selected[1];
      let zipUrl = null;
      try { zipUrl = await buildPackZip(userId, selected, main, tab); }
      catch (e) { console.error("[sticker-bg] pack40 zip failed, pack kept for manual download", e.message); }
      const curS = await getState(db, userId);
      await setState(db, userId, curS?.step || "idle",
        { ...(curS?.data || {}),
          pack: { selected, main, tab, rescueDone: true, removed: curS?.data?.pack?.removed || [] },
          autoPack: { setId, selected, main, tab, url: zipUrl, at: Date.now(), expiresAt: Date.now() + 7 * 24 * 3600 * 1000 },
          autoPackProgress: { setId, batch: 4, batches: 4, done: 40, total: 40, stage: "done", updatedAt: Date.now() } },
        curS);
      const back = await getState(db, userId);
      const backSel = back?.data?.pack?.selected || [];
      if (backSel.length !== 40 || !selected.every((x) => backSel.includes(x)))
        console.error("[sticker-bg] pack40 pack readback mismatch", backSel.length);
      else console.log("[sticker-bg] pack40 done pack=40 zip=", !!zipUrl);
    }
    // 「我的貼圖」上限 12 張（洗歌 2026-12-22 定案，取代舊 48）：
    // 新一組完成就直接換掉舊的未入選，不用用戶自己刪除作業。
    // 只留最新 12 張；已入選打包區的是 pack/ 複製份（不在 sticker_images），
    // 天然不受影響。舊版打包區若還留原圖路徑、或已捐扭蛋還在獎品池的，
    // 一律保護不刪，免得打包區/獎品池指向不存在的檔案。
    try {
      if (mode === "pack40") { /* 40張在 pack/ 受保護，不做 cap12 清理 */ }
      else {
      const allSets = await db.select("sticker_sets",
        `line_user_id=eq.${encodeURIComponent(userId)}&status=eq.done&order=created_at.desc&limit=100`);
      // 保護清單讀取失敗就整段跳過清理（由外層 catch log），絕不當「無保護」刪圖
      const [packState, donated] = await Promise.all([
        db.select("sticker_state", `line_user_id=eq.${encodeURIComponent(userId)}`),
        db.select("gacha_prizes",
          `donor_id=eq.${encodeURIComponent(userId)}&status=eq.available&select=source_path&limit=100`),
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
            const delRes = await fetch(`${supaBase}/storage/v1/object/sticker-images/${im.storage_path}`,
              { method: "DELETE", headers });
            if (!delRes.ok && delRes.status !== 404)
              throw new Error(`cleanup storage delete ${delRes.status} ${im.storage_path}`);
            await db.rest(`sticker_images?id=eq.${im.id}`, { method: "DELETE" });
            replaced++;
            console.log("[sticker-bg] replaced old unselected", im.storage_path);
          }
        }
      }
      console.log(`[sticker-bg] my-stickers cap12 kept=${Math.min(count, 12)} replaced=${replaced}`);
      }
    } catch (e) { console.error("[sticker-bg] cleanup failed", e.message); }
  } catch (err) {
    console.error("[sticker-bg] FAILED", err.message, err.stack);
    if (pack40UserId && setId) {
      try {
        const dbF = getClient(); const curF = await getState(dbF, pack40UserId);
        await setState(dbF, pack40UserId, curF?.step || "idle",
          { ...(curF?.data || {}), autoPackProgress: { setId, batch: curF?.data?.autoPackProgress?.batch || 1, batches: 4, done: curF?.data?.autoPackProgress?.done || 0, total: 40, stage: "failed", updatedAt: Date.now() } }, curF);
      } catch {}
    }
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
