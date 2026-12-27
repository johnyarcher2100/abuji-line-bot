// 阿布吉扭蛋機：捐贈獎品池 / 活動限定抽獎 / 收藏打包
// 規則（洗歌 2026-12-20 定案）：
// - 每人最多捐 3 張（未被抽走的捐贈計數），真人照片主角貼圖禁止捐贈
// - 捐贈即同意：抽到的人可以把該貼圖打包上架；原圖保留在捐贈者那邊（獎品是複製份）
// - 未被抽走可撤回；活動不定期開放，開關由管理者控制
// - 每場活動每人限抽 3 次，捐過獎品的人多 1 次；不能抽自己捐的、不能重複抽到同一張
// 資料表見 supabase/gacha.sql。表格未建立時所有入口回友善提示，不影響既有功能。
import { getState, setState } from "./sticker.mjs";
export const GACHA_MAX_DONATE = 3;
export const GACHA_BASE_DRAWS = 3;
export const GACHA_DONOR_BONUS = 1;
export const PHOTO_PROMPT_MARK = "照片裡的主角";
// 真人照片標記不能只認一種寫法：舊版照片組 prompt 可能寫成其他說法，
// 或生成時 subject 被舊動物主角覆蓋。凡出現照片主角相關字眼一律視為真人。
export const PHOTO_PROMPT_MARKS = [
  "【真人照片主角】", "照片裡的主角", "真人照片", "參考照片",
  "照片主角", "用照片當主角", "照參考照片", "photo protagonist",
];
export function isPhotoPrompt(prompt) {
  const p = String(prompt || "");
  return PHOTO_PROMPT_MARKS.some((m) => p.includes(m));
}
// 來源判定：photo=真人照片組、unknown=查不到組別或 prompt 為空（保守不可捐）、ok=可捐
export async function prizeSourceStatus(db, donorId, path) {
  // 讀取失敗 throw（fail-closed 由呼叫端明示），絕不 catch 成 unknown 後誤判/誤刪
  const imgs = await db.select("sticker_images",
    `storage_path=eq.${encodeURIComponent(path)}&select=set_id`);
  if (!imgs?.length) return "unknown";
  const sets = await db.select("sticker_sets",
    `id=eq.${encodeURIComponent(imgs[0].set_id)}&line_user_id=eq.${encodeURIComponent(donorId)}&select=prompt`);
  if (!sets?.length) return "unknown";
  const prompt = String(sets[0].prompt || "").trim();
  if (!prompt) return "unknown";
  return isPhotoPrompt(prompt) ? "photo" : "ok";
}
export function drawLimit(hasDonated) {
  return GACHA_BASE_DRAWS + (hasDonated ? GACHA_DONOR_BONUS : 0);
}
// 從獎品池挑一張可抽的：不是自己捐的、沒抽過同一來源圖
export function pickPrize(pool, userId, claimedSourcePaths = [], random = Math.random) {
  const claimed = new Set(claimedSourcePaths);
  const eligible = (pool || []).filter((p) =>
    p.status === "available" && p.donor_id !== userId && !claimed.has(p.source_path));
  if (!eligible.length) return null;
  return eligible[Math.floor(random() * eligible.length)];
}

const enc = encodeURIComponent;
export async function getGachaSettings(db) {
  const rows = await db.select("gacha_settings", "id=eq.1");
  return rows?.[0] || { id: 1, is_open: false, event_id: null };
}
export async function setGachaOpen(db, open) {
  const cur = await getGachaSettings(db); // 讀取失敗 throw，不以「未開放」假設切換活動
  // 已開放時再按「開啟」不重置 event_id，避免活動中誤觸把大家抽獎次數歸零重抽
  if (open && cur.is_open && cur.event_id) return cur;
  if (!open && !cur.is_open) return cur;
  const row = open
    ? { id: 1, is_open: true, event_id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, updated_at: new Date().toISOString() }
    : { id: 1, is_open: false, event_id: cur.event_id || null, updated_at: new Date().toISOString() };
  const rows = await db.upsert("gacha_settings", row, "id");
  return rows?.[0] || row;
}
export async function listAvailablePrizes(db) {
  return (await db.select("gacha_prizes", "status=eq.available&select=id,donor_id,donor_label,source_path,storage_path,status&order=created_at.asc&limit=500")) || [];
}
export async function listMyDonations(db, userId) {
  return (await db.select("gacha_prizes",
    `donor_id=eq.${enc(userId)}&status=in.(available,claimed)&select=id,source_path,storage_path,status,donor_label&order=created_at.desc&limit=20`)) || [];
}
export async function listMyCollection(db, userId) {
  return (await db.select("gacha_prizes",
    `claimed_by=eq.${enc(userId)}&status=eq.claimed&select=id,source_path,storage_path,donor_label&order=claimed_at.desc&limit=48`)) || [];
}
export async function countDraws(db, eventId, userId) {
  if (!eventId) return 0;
  const rows = await db.select("gacha_draws",
    `event_id=eq.${enc(eventId)}&user_id=eq.${enc(userId)}&select=id`);
  return rows?.length || 0;
}
export async function hasDonated(db, userId) {
  const rows = await db.select("gacha_prizes",
    `donor_id=eq.${enc(userId)}&status=in.(available,claimed)&select=id&limit=1`);
  return !!rows?.length;
}

// Pabbly 扭蛋通知：捐贈/抽獎成功後 POST 到 env 指定的 webhook（URL 只放 Netlify env，不寫進程式）。
// env 未設直接跳過；短 timeout、失敗只 log 不拋錯，絕不擋主流程、不重試（避免重複扣抽獎次數）。
export function pabblyGachaEnabled() {
  return !!(process.env.PABBLY_GACHA_WEBHOOK_URL || "").trim();
}
export async function notifyPabblyGacha({ event, nickname, prize, session } = {}, fetchImpl = fetch) {
  const url = (process.env.PABBLY_GACHA_WEBHOOK_URL || "").trim();
  if (!url) return false;
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        time: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Taipei" }),
        event: String(event || ""),
        nickname: String(nickname || "阿布吉朋友"),
        prize: String(prize ?? ""),
        session: String(session ?? ""),
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) { console.error("[gacha] pabbly notify failed", res.status); return false; }
    return true;
  } catch (e) {
    console.error("[gacha] pabbly notify failed", e?.message || e);
    return false;
  }
}

// 驗證這張圖屬於用戶且不是照片主角；回傳 {ok} 或 {error}
export async function checkDonatable(db, userId, path) {
  const ownRe = new RegExp(`^${String(userId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[A-Za-z0-9][A-Za-z0-9._-]*\\.png$`);
  if (!path || !ownRe.test(path) || path.includes("..") ||
      path.split("/").pop().startsWith("photo-"))
    return { error: "🎁 這張貼圖不能捐贈喔，請從「🖼️ 我的貼圖」挑一張。" };
  const [source, mine] = await Promise.all([
    prizeSourceStatus(db, userId, path),
    listMyDonations(db, userId),
  ]);
  if (source === "photo")
    return { error: "🎁 真人照片主角的貼圖不能當扭蛋獎品，保護你的肖像。挑一張非真人的吧！" };
  if (source !== "ok")
    return { error: "🎁 這張貼圖無法確認來源（可能是舊圖或紀錄不完整），為保護肖像不能捐贈。挑一張新做的非真人貼圖吧！" };
  const active = mine.filter((p) => p.status === "available");
  if (active.some((p) => p.source_path === path))
    return { error: "🎁 這張已經捐出去了，在獎品池裡等抽獎喔。" };
  if (active.length >= GACHA_MAX_DONATE)
    return { error: `🎁 每人最多捐 ${GACHA_MAX_DONATE} 張，你已捐滿。可以先撤回一張還沒被抽走的。` };
  return { ok: true, activeCount: active.length };
}

function storageHeaders() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return key.startsWith("sb_")
    ? { apikey: key, "Content-Type": "application/json" }
    : { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}
export function supaBase() {
  return (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
}
export async function copyStickerObject(sourceKey, destinationKey, fetchImpl = fetch) {
  const res = await fetchImpl(`${supaBase()}/storage/v1/object/copy`, {
    signal: AbortSignal.timeout(15000),
    method: "POST", headers: storageHeaders(),
    body: JSON.stringify({ bucketId: "sticker-images", sourceKey, destinationKey }),
  });
  return res.ok || res.status === 409;
}
export async function deleteStickerObject(path, fetchImpl = fetch) {
  const res = await fetchImpl(`${supaBase()}/storage/v1/object/sticker-images/${path}`,
    { signal: AbortSignal.timeout(8000), method: "DELETE", headers: storageHeaders() });
  if (!res.ok && res.status !== 404) console.error("[gacha] delete object failed", res.status, path);
  return res.ok || res.status === 404;
}

// 捐贈：複製一份進獎品池（原圖保留），同意條款由呼叫端確認後才進來
export async function donatePrize(db, userId, path, donorLabel, fetchImpl = fetch) {
  // 後端再驗一次來源：unknown/photo 一律不放行（不只靠呼叫端 checkDonatable）
  const source = await prizeSourceStatus(db, userId, path);
  if (source !== "ok") throw new Error(`gacha donate refused: source ${source}`);
  const dest = `gacha/${userId}/${Date.now()}-${path.split("/").pop()}`;
  if (!(await copyStickerObject(path, dest, fetchImpl)))
    throw new Error("gacha copy failed");
  const row = {
    donor_id: userId, donor_label: donorLabel || "阿布吉朋友",
    source_path: path, storage_path: dest, status: "available", consent: true,
  };
  try {
    // 捐贈列存來源判定；欄位不存在（舊 SQL）才退回無欄位 insert，
    // 並把判定記到用戶 state（gachaDonatedSources）供刪除保護/稽核
    try {
      const rows = await db.insert("gacha_prizes", { ...row, source_status: source });
      return rows[0];
    } catch (e) {
      if (!/source_status|column .* does not exist|schema cache/i.test(String(e?.message || e))) throw e;
      const rows = await db.insert("gacha_prizes", row);
      try {
        const st = await getState(db, userId);
        const rec = { ...(st?.data?.gachaDonatedSources || {}), [path]: source };
        await setState(db, userId, st?.step || "idle",
          { ...(st?.data || {}), gachaDonatedSources: rec }, st);
      } catch (e2) { console.error("[gacha] source record to state failed", e2.message); }
      return rows[0];
    }
  } catch (e) {
    await deleteStickerObject(dest, fetchImpl).catch(() => {});
    throw e;
  }
}
export async function withdrawPrize(db, userId, prizeId) {
  const rows = await db.update("gacha_prizes",
    `id=eq.${enc(prizeId)}&donor_id=eq.${enc(userId)}&status=eq.available`,
    { status: "withdrawn", updated_at: new Date().toISOString() });
  return rows?.[0] || null;
}

async function findDrawByWebhookEvent(db, webhookEventId) {
  if (!webhookEventId) return null;
  const rows = await db.select("gacha_draws",
    `webhook_event_id=eq.${enc(webhookEventId)}&limit=1`); // 讀取失敗 throw，不假裝沒抽過
  if (!rows?.length) return null;
  const prizes = await db.select("gacha_prizes", `id=eq.${enc(rows[0].prize_id)}&limit=1`);
  return prizes?.[0] ? { prize: prizes[0], draw: rows[0] } : null;
}

// 抽獎：原子搶獎（update where status=available），搶輸自動換一張，最多試 5 次
// slot 唯一索引擋同用戶併發超抽；webhook_event_id 唯一索引擋 LINE 重送重複扣次數
export async function drawPrize(db, userId, random = Math.random, webhookEventId = null) {
  const dup = await findDrawByWebhookEvent(db, webhookEventId);
  if (dup) {
    const donated0 = await hasDonated(db, userId);
    const limit0 = drawLimit(donated0);
    const used0 = await countDraws(db, dup.draw.event_id, userId);
    return { prize: dup.prize, limit: limit0, used: used0, event_id: dup.draw.event_id,
      remaining: Math.max(0, limit0 - used0), duplicate: true };
  }
  const [settings, donated, collection] = await Promise.all([
    getGachaSettings(db), hasDonated(db, userId), listMyCollection(db, userId)]);
  if (!settings.is_open || !settings.event_id)
    return { error: "🎰 扭蛋活動目前沒開放喔，現在是獎品募集中。先捐一張有趣的貼圖，等活動開跑就能抽！" };
  const limit = drawLimit(donated);
  let used = await countDraws(db, settings.event_id, userId);
  if (used >= limit)
    return { error: `🎰 這場活動你已抽滿 ${limit} 次${donated ? "（含捐贈者多送的 1 次）" : ""}，下場活動再來！抽到的在「🎁 我的收藏」。`, limit, used };
  const claimedSources = collection.map((p) => p.source_path);
  for (let attempt = 0; attempt < 10; attempt++) {
    const pool = await listAvailablePrizes(db);
    const prize = pickPrize(pool, userId, claimedSources, random);
    // 安全網：已捐進池的真人照片獎品（舊版漏擋）抽獎前逐筆驗來源，
    // 確認真人就下架 removed 換一張，絕不讓它被抽走。
    // fail-closed：來源不是明確 ok（photo 或 unknown）一律下架不放行抽走
    if (prize && await prizeSourceStatus(db, prize.donor_id, prize.source_path) !== "ok") {
      await db.update("gacha_prizes", `id=eq.${enc(prize.id)}&status=eq.available`,
        { status: "removed", updated_at: new Date().toISOString() });
      console.error("[gacha] removed unverified prize from pool", prize.id);
      continue;
    }
    if (!prize)
      return { error: pool.length
        ? "🎰 獎品池裡只剩你自己捐的（或你抽過的），等更多朋友捐獎品再抽！"
        : "🎰 獎品池被抽光了！等下一波募集或下場活動喔。", limit, used };
    const claimed = await db.update("gacha_prizes",
      `id=eq.${enc(prize.id)}&status=eq.available`,
      { status: "claimed", claimed_by: userId, claimed_event: settings.event_id,
        claimed_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    if (!claimed?.length) continue; // 被別人先搶走，換一張
    try {
      await db.insert("gacha_draws",
        { event_id: settings.event_id, user_id: userId, prize_id: prize.id,
          slot: used + 1, webhook_event_id: webhookEventId || null });
    } catch (e) {
      await db.update("gacha_prizes", `id=eq.${enc(prize.id)}`,
        { status: "available", claimed_by: null, claimed_event: null, claimed_at: null })
        .catch((e) => console.error("[gacha] prize rollback failed", prize.id, e.message));
      // 資料表還沒跑新版 gacha.sql（缺 slot/webhook_event_id 欄）就直接拋錯，不要假裝手速太快
      if (/could not find the '(slot|webhook_event_id)' column|column .* does not exist|schema cache/i.test(String(e?.message || e))) throw e;
      // 同一 LINE 事件重送併發進來：回傳第一次抽到的，不重複扣次數
      const dup2 = await findDrawByWebhookEvent(db, webhookEventId);
      if (dup2) {
        const used2 = await countDraws(db, settings.event_id, userId);
        return { prize: dup2.prize, limit, used: used2, event_id: settings.event_id,
          remaining: Math.max(0, limit - used2), duplicate: true };
      }
      // 同用戶併發抽獎搶同一個 slot：重算次數，滿了就擋、沒滿換下一格重試
      used = await countDraws(db, settings.event_id, userId);
      if (used >= limit)
        return { error: `🎰 這場活動你已抽滿 ${limit} 次${donated ? "（含捐贈者多送的 1 次）" : ""}，下場活動再來！抽到的在「🎁 我的收藏」。`, limit, used };
      continue;
    }
    return { prize: claimed[0], limit, used: used + 1, remaining: limit - used - 1,
      event_id: settings.event_id };
  }
  return { error: "🎰 大家手速太快了，再按一次抽獎試試！", limit, used };
}
