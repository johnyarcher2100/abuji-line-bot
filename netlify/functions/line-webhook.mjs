// 阿布吉 LINE webhook (Netlify Function)
// 環境變數（在 Netlify 後台設定，不要寫進程式碼）：
//   LINE_CHANNEL_SECRET        驗證 LINE 簽章
//   LINE_CHANNEL_ACCESS_TOKEN  呼叫 Messaging API 回覆
import crypto from "node:crypto";
import replies from "../../config/replies.json" with { type: "json" };
import {
  fetchHotVideosWithDetails,
  fetchPlaylistVideosWithDetails,
} from "./lib/youtube.mjs";
import {
  buildHotVideosCarousel,
  buildEmptyMessage,
  buildErrorMessage,
} from "./lib/flex.mjs";
import {
  getClient,
  getSettings,
  getUser,
  upsertUser,
  setAwaiting,
  attemptPassword,
  isVerified,
  isAwaiting,
  isAwaitingAdmin,
  setAwaitingAdmin,
  clearAwaitingAdmin,
  listCoupons,
  getCoupon,
  getUsedSet,
  visibleCoupons,
  markUsed,
  buildCouponCarousel,
} from "./lib/coupon.mjs";
import {
  STYLES, ensureStickerUser, getState, setState, clearState,
  checkQuota, consumeQuota, generateStickers, storeStickerImage, signStickerImage, signStickerImages, scanStickerStorage, styleQuickReply, resolveStyleKey, styleLabel, styleFamilyOf,
  GUIDED_STEPS, guidedQuickReply, buildSubject, buildPackZip, buildPackZipInfo, readSubmitQueueRecord,
  storeGpxImport, packHashOf, validateZhTitle, validateEnTitle, cleanEnTitleCandidate, submitQueueFileName, writeSubmitQueue, notifyPabblySubmit,
  GEN_MODES, normalizeGenMode, genModeQuickReply,
  VIGNETTE_SCENE_LABELS, isVignetteScene, assertPhotoVignetteGeneration,
} from "./lib/sticker.mjs";
import { findParking, parkingFlex } from "./lib/parking.mjs";
import { findFood, foodFlex } from "./lib/food.mjs";
import { findScenic, scenicFlex } from "./lib/scenic.mjs";
import { findConvenience, convenienceFlex } from "./lib/convenience.mjs";
import { askAi, transcribeAudio, translateStickerTitle, toTraditional } from "./lib/ai.mjs";
import { geocodeAddress, garbageReport } from "./lib/garbage.mjs";
import { fetchBoxOfficeTop10, boxOfficeFlex, findCinemas, cinemaFlex, fetchHotMovies } from "./lib/movie.mjs";
import { auctionReport, upcomingFlex, soldFlex, JUDICIAL_URL } from "./lib/foreclosure.mjs";
import { elevationAt, nearestPeaks, hikingFlex } from "./lib/hiking.mjs";
import { fetchStockTop10, stockFlex, fetchStockDetail, stockDetailFlex, fetchCurrentPrices, watchFlex, STOCK_DISCLAIMER } from "./lib/stock.mjs";
import {
  GACHA_MAX_DONATE, isPhotoPrompt, getGachaSettings, setGachaOpen,
  listAvailablePrizes, listMyDonations, listMyCollection, countDraws,
  hasDonated, drawLimit, checkDonatable, donatePrize, withdrawPrize, drawPrize,
  copyStickerObject, pabblyGachaEnabled, notifyPabblyGacha,
} from "./lib/gacha.mjs";

const SECRET = process.env.LINE_CHANNEL_SECRET;
const TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;

function verifySignature(rawBody, signature) {
  if (!SECRET || !signature) return false;
  const expected = crypto
    .createHmac("sha256", SECRET)
    .update(rawBody)
    .digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const TUTORIAL_URL = "https://abuji-line-bot.netlify.app/stickers.html";
function quickReplyItems(context = "default") {
  const sets = {
    sticker: [
      { label: "🎨 做貼圖", text: "做貼圖" }, { label: "🖼️ 我的貼圖", text: "我的貼圖" },
      { label: "📦 打包區", text: "打包區" }, { label: "📤 分享好友", text: "分享好友" },
    ],
    // 排序原則：同功能三件套相鄰（找股票→新增追蹤→我的追蹤），再依選單順序接其他生活功能
    life: [
      { label: "📱 今日限免", text: "今日限免" },
      { label: "📈 找股票", text: "找股票" }, { label: "🅿️ 找停車", text: "找停車" },
      { label: "🏞️ 找景點", text: "找景點" }, { label: "🚛 垃圾車", text: "垃圾車" },
      { label: "🏠 法拍屋", text: "法拍屋" }, { label: "⛰️ 3D登山地圖", text: "3D登山地圖" },
      { label: "🎬 電影情報站", text: "電影情報站" },
    ],
    // 股票三件套只在按找股票後出現（2027-01-02 洗歌定版）
    stock: [
      { label: "📈 找股票", text: "找股票" }, { label: "➕ 新增追蹤", text: "新增追蹤" },
      { label: "📊 我的追蹤", text: "我的追蹤" },
    ],
    travel: [
      { label: "🔥 熱門影片", text: "熱門影片" }, { label: "✈️ 愛旅行", text: "愛旅行" }, { label: "🏕️ 露營趣", text: "露營趣" },
      { label: "🏠 居家改造", text: "居家改造" }, { label: "🍳 學料理", text: "學料理" }, { label: "📚 小教室", text: "小教室" },
      { label: "🎟️ Coupon", text: "coupon" }, { label: "📤 分享好友", text: "分享好友" },
    ],
  };
  // 通用入口（功能/歡迎/AI/取消）只給三區入口，不混各區功能；點區再出該區 QR
  sets.zones = [
    { label: "🎨 貼圖專區", data: "切換到貼圖專區" },
    { label: "🏞️ 生活助手", data: "切換到生活助手" },
    { label: "✈️ 旅遊頻道", data: "切換到旅遊頻道" },
  ];
  const chosen = sets[context] || sets.zones;
  return chosen.map((q) => q.data
    ? { type: "action", action: { type: "postback", label: q.label, data: q.data, displayText: q.label } }
    : { type: "action", action: { type: "message", label: q.label, text: q.text } });
}

function dedupeQuickReply(items) {
  const seen = new Set();
  return (items || []).filter((q) => {
    const a = q.action || {};
    const key = `${a.type}|${a.label}|${a.text || a.data || a.uri || ""}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(0, 13); // LINE Quick Reply 上限 13
}
// LINE API 卡住不要拖到函式逾時：回覆類 8 秒放棄（reply token 本來也只有約1分鐘）
function lineFetch(url, opts = {}, ms = 8000) {
  return fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
}

// GPX 文字 → 3D 飛行預覽訊息（健行筆記連結／GPX 檔案共用）
async function gpxFlightMessages(gpxText, name) {
  const pts = [...gpxText.matchAll(/<trkpt[^>]*lat="([\d.-]+)"[^>]*lon="([\d.-]+)"/g)]
    .map((m) => ({ lat: +m[1], lng: +m[2] }));
  if (pts.length < 2) return null;
  let km = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], R = 6371;
    const dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180)
      * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    km += 2 * R * Math.asin(Math.sqrt(h));
  }
  const signed = await storeGpxImport(name, gpxText);
  const flightUrl = `https://abuji-line-bot.netlify.app/hiking3d.html?gpx=${encodeURIComponent(signed)}`;
  return [
    { type: "text", text: `🦅 路線抓到了！${km.toFixed(2)} 公里、${pts.length} 個軌跡點，點下面看 3D 飛行預覽 👇` },
    { type: "flex", altText: "⛰️ 3D 登山飛行預覽", contents: {
      type: "bubble", size: "mega",
      hero: { type: "image", url: "https://abuji-line-bot.netlify.app/promo-sticker/hero-hiking.jpg",
        size: "full", aspectRatio: "1200:630", aspectMode: "cover",
        action: { type: "uri", label: "看飛行", uri: flightUrl } },
      body: { type: "box", layout: "vertical", spacing: "sm", contents: [
        { type: "text", text: "⛰️ 你的 3D 登山飛行", weight: "bold", size: "xl", color: "#1F2937", align: "center", wrap: true },
        { type: "text", text: `${km.toFixed(2)} 公里 · ${pts.length} 個軌跡點`, size: "md", color: "#E65100", align: "center", wrap: true },
        { type: "text", text: "點開自動載入真軌跡，產生 3D 飛行預覽＋距離爬升數據，還能輸出飛行影片分享給山友！",
          size: "sm", color: "#6B7280", align: "center", wrap: true },
      ] },
      footer: { type: "box", layout: "vertical", spacing: "sm", contents: [
        { type: "button", style: "primary", color: "#06C755", height: "md",
          action: { type: "uri", label: "🦅 看 3D 飛行預覽", uri: flightUrl } },
        { type: "button", style: "secondary", height: "sm",
          action: { type: "uri", label: "📤 分享給好友", uri: "https://liff.line.me/2013509318-yPtBuG9o?img="
            + encodeURIComponent("https://abuji-line-bot.netlify.app/promo-sticker/hero-hiking.jpg")
            + "&title=" + encodeURIComponent("3D登山地圖爬完生成飛行影片")
            + "&body=" + encodeURIComponent("傳 GPX 檔或健行筆記連結給阿布吉，自動產生 3D 飛行預覽＋距離爬升數據，還能輸出飛行影片！加好友馬上試 👇") } },
      ] },
      styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
    } },
  ];
}

async function reply(replyToken, text, withQuickReply = false) {
  const res = await lineFetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [
        {
          type: "text",
          text,
          ...(withQuickReply
            ? { quickReply: { items: dedupeQuickReply(quickReplyItems(typeof withQuickReply === "string" ? withQuickReply : "default")) } }
            : {}),
        },
      ],
    }),
  });
  if (!res.ok) {
    console.error("LINE reply failed", res.status, await res.text());
  }
}

// 回覆 Flex Message（Carousel）
async function replyFlex(replyToken, flex, introText = null, context = "travel") {
  const res = await lineFetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({
      replyToken,
      messages: [
        ...(introText ? [{ type: "text", text: introText }] : []),
        // 輪播卡下方也附 Quick Reply，讓沒興趣的人有其他選項
        { ...flex, quickReply: { items: dedupeQuickReply(quickReplyItems(context)) } },
      ],
    }),
  });
  if (!res.ok) {
    console.error("LINE flex reply failed", res.status, await res.text());
  }
}

// 回覆多則訊息（可附 Quick Reply 在最後一則）
async function replyMessages(replyToken, messages, withQuickReply = true) {
  const msgs = messages.map((m, i) => {
    const base = withQuickReply && i === messages.length - 1 && !m.quickReply
      ? { ...m, quickReply: { items: quickReplyItems(typeof withQuickReply === "string" ? withQuickReply : "default") } }
      : m;
    return base.quickReply ? { ...base, quickReply: { items: dedupeQuickReply(base.quickReply.items) } } : base;
  });
  const res = await lineFetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ replyToken, messages: msgs }),
  });
  if (!res.ok) {
    console.error("LINE reply failed", res.status, await res.text());
    return false;
  }
  return true;
}

// 推播（reply token 過期時的備援；會計入每月推播額度，只在必要時用）
async function pushMessages(userId, messages) {
  const res = await lineFetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ to: userId, messages }),
  });
  if (!res.ok) console.error("LINE push failed", res.status, await res.text());
  return res.ok;
}

// ─────────────────────────────────────────────
// Coupon 優惠券中心
// ─────────────────────────────────────────────
const COUPON_WELCOME =
  "🎟️ 歡迎進入專屬優惠券中心！\n\n這裡收藏了為你準備的購物優惠券。\n\n請輸入優惠券專屬密碼，開啟你的優惠券錢包。";
const COUPON_SUCCESS =
  "🎉 優惠券密碼驗證成功！\n\n歡迎進入你的專屬優惠券錢包。\n以下是目前可使用的優惠券：";

async function sendWallet(replyToken, db, userId, intro) {
  const [used, all] = await Promise.all([getUsedSet(db, userId), listCoupons(db)]);
  const coupons = visibleCoupons(all, userId, used);
  if (!coupons.length) {
    await replyMessages(replyToken, [
      { type: "text", text: (intro ? intro + "\n\n" : "") + "🎟️ 目前沒有可使用的優惠券，有新券會再通知你喔！" },
    ], "travel");
    return;
  }
  // QR 圖在 private bucket，批次簽名一次請求（原本逐張簽，券多就慢）
  const qrPaths = coupons.map((c) => c.qr_image_path).filter(Boolean);
  const qrUrls = qrPaths.length && db.signedUrls
    ? await db.signedUrls(qrPaths).catch(() => [])
    : [];
  const urlByPath = new Map(qrPaths.map((pp, i) => [pp, qrUrls[i] || null]));
  const withImages = coupons.map((c) => ({
    ...c, image_url: c.qr_image_path ? urlByPath.get(c.qr_image_path) || null : null,
  }));
  await replyMessages(replyToken, [
    ...(intro ? [{ type: "text", text: intro }] : []),
    buildCouponCarousel(withImages),
  ], "travel");
}

// 點 coupon / 打 coupon、優惠券
async function handleCouponEntry(replyToken, userId) {
  try {
  const db = getClient();
  const [settings, user] = await Promise.all([getSettings(db), getUser(db, userId)]);
  if (isVerified(user, settings)) {
    await sendWallet(replyToken, db, userId, "🎟️ 你的優惠券錢包：");
    return;
  }
  const guard = await authGuardCheck(db, userId, "coupon");
  if (guard.locked) {
    await reply(replyToken, "🔒 密碼錯誤次數太多，請 10 分鐘後再輸入「coupon」重新嘗試。", "travel");
    return;
  }
  await setAwaiting(db, userId);
  await reply(replyToken, COUPON_WELCOME, false);
  } catch (err) {
    console.error("coupon entry failed", err.message);
    await reply(replyToken, "🎟️ 優惠券中心暫時無法開啟，請稍後再試。", "travel");
  }
}

// awaiting 狀態下輸入 8 位數字 → 先驗 coupon 密碼
async function handleCouponPassword(replyToken, userId, text) {
  const db = getClient();
  // state 計次鎖定（與 coupon_users 鎖定並行，任一鎖定都擋）
  const guard = await authGuardCheck(db, userId, "coupon");
  if (guard.locked) {
    await reply(replyToken, "🔒 密碼錯誤次數太多，請 10 分鐘後再輸入「coupon」重新嘗試。", "travel");
    return;
  }
  // 三密碼分開：COUPON_ADMIN_PASSWORD 設定時 coupon 密碼以 env 為準，
  // 不與 ADMIN_PASSWORD 共用；未設定才走既有 DB hash（attemptPassword）
  const envPw = process.env.COUPON_ADMIN_PASSWORD || "";
  if (envPw) {
    if (timingSafeEq(text, envPw)) {
      await authGuardRecord(db, userId, "coupon", true);
      const settings = await getSettings(db);
      await upsertUser(db, userId, { verified_at: new Date().toISOString(),
        password_version: settings.password_version, fail_count: 0,
        locked_until: null, awaiting_until: null });
      await sendWallet(replyToken, db, userId, COUPON_SUCCESS);
    } else {
      const rec = await authGuardRecord(db, userId, "coupon", false);
      await reply(replyToken, rec.locked
        ? "🔒 密碼錯誤次數太多，請 10 分鐘後再輸入「coupon」重新嘗試。"
        : `❌ 密碼不正確，請再輸入一次（還剩 ${rec.remaining} 次機會）。`, false);
    }
    return;
  }
  const r = await attemptPassword(db, userId, text);
  await authGuardRecord(db, userId, "coupon", !!r.ok);
  if (r.ok) {
    await sendWallet(replyToken, db, userId, COUPON_SUCCESS);
  } else if (r.locked) {
    await reply(replyToken, "🔒 密碼錯誤次數太多，請 10 分鐘後再輸入「coupon」重新嘗試。", "travel");
  } else {
    await reply(replyToken, `❌ 密碼不正確，請再輸入一次（還剩 ${r.remaining} 次機會）。`, false);
  }
}

// Coupon 輕量回應：取消/用完刪除後只回確認+Quick Reply，不重載整包錢包、不逐張重簽 QR。
// 舊錢包卡還在聊天裡，查看/刪除鈕帶 coupon id，可直接連續操作其他券；想看最新再點錢包入口。
async function replyCouponLight(replyToken, text) {
  await replyMessages(replyToken, [{ type: "text", text,
    quickReply: { items: [
      { type: "action", action: { type: "message", label: "🎟️ 查看優惠券錢包", text: "coupon" } },
      ...quickReplyItems("travel").filter((q) => !/coupon|優惠券/i.test(q.action.label || "")),
    ] } }], false);
}

// postback coupon:*（先檢查已驗證，防偽造）
async function handleCouponPostback(replyToken, userId, data) {
  const db = getClient();
  const [settings, user] = await Promise.all([getSettings(db), getUser(db, userId)]);
  if (!isVerified(user, settings)) {
    await setAwaiting(db, userId);
    await reply(replyToken, COUPON_WELCOME, false);
    return;
  }
  const [, action, id] = data.split(":");
  if (action === "cancel") {
    await replyCouponLight(replyToken,
      "好的，優惠券保留著 🎟️\n可直接在上方舊卡繼續查看其他券，或點「🎟️ 查看優惠券錢包」看最新錢包。");
    return;
  }
  const [coupon, used] = await Promise.all([
    id ? getCoupon(db, id) : Promise.resolve(null), getUsedSet(db, userId)]);
  const visible = coupon ? visibleCoupons([coupon], userId, used).length > 0 : false;
  if (action === "view") {
    if (!visible || !coupon.qr_image_path) {
      await reply(replyToken, "這張優惠券目前無法使用（可能已過期或已刪除）。", "travel");
      return;
    }
    const url = await db.signedUrl(coupon.qr_image_path);
    await replyMessages(replyToken, [
      {
        type: "text",
        text: `🎟️ ${coupon.coupon_name}${coupon.expiry_date ? "\n有效期限：" + coupon.expiry_date : ""}\n結帳時出示下方 QR Code 掃描使用。`,
      },
      { type: "image", originalContentUrl: url, previewImageUrl: url },
    ], "travel");
  } else if (action === "delete") {
    if (!visible) {
      await reply(replyToken, "這張優惠券已經不在錢包裡了。", "travel");
      return;
    }
    await replyMessages(replyToken, [
      {
        type: "text",
        text: `確定已經使用完「${coupon.coupon_name}」這張優惠券嗎？\n刪除後只會從你的錢包移除。`,
        quickReply: {
          items: [
            { type: "action", action: { type: "postback", label: "✅ 確認刪除", data: `coupon:confirm:${id}`, displayText: "確認刪除" } },
            { type: "action", action: { type: "postback", label: "取消", data: "coupon:cancel", displayText: "取消" } },
          ],
        },
      },
    ], false);
  } else if (action === "confirm") {
    // 重送/連點舊卡：已刪除（或過期/不存在）就不重複 markUsed，只回輕量確認
    if (!visible) {
      await replyCouponLight(replyToken,
        "🎟️ 這張優惠券已經不在錢包裡了。\n可直接在上方舊卡繼續使用其他券，或點「🎟️ 查看優惠券錢包」看最新錢包。");
      return;
    }
    await markUsed(db, userId, id);
    await replyCouponLight(replyToken,
      "🗑️ 已從你的錢包移除，謝謝使用！\n可直接在上方舊卡繼續使用其他券，或點「🎟️ 查看優惠券錢包」看最新錢包。");
  }
}


// ─────────────────────────────────────────────
// 貼圖大亨：🎨 做貼圖（階段 1 核心流程）
// ─────────────────────────────────────────────
const PHOTO_SUBJECT = "照片裡的主角（照參考照片的長相、髮型固定設計）";
// 引導流程 session：每輪做貼圖一個 flowId，舊卡/舊 QR 帶舊 flowId 一律拒絕，
// 不讓同步驟的上一輪按鈕混進這一輪（2026-12-24 全可能性 audit C5）。
const FLOW_TTL_MS = 2 * 60 * 60 * 1000;
function newFlowId() { return crypto.randomBytes(6).toString("hex"); }
function flowExpired(data) {
  return !!(data?.flowExpiresAt && Date.now() > data.flowExpiresAt);
}
function flowMismatch(data, flowId) {
  // 狀態有 flowId 時，外部按鈕必須帶同一個；沒帶（舊版卡 null）或不同輪都算過期。
  // flowId===undefined 是內部手打文字路由（依目前狀態推進），不算舊卡。
  return !!(flowId !== undefined && data?.flowId && data.flowId !== flowId);
}
// 2026-12-25 洗歌實測：同一輪選照片→選風格被誤判過期。
// 狀態正等這一步（step 相符、未逾時、主角/照片是本輪的）時，用戶當下點的
// 選擇就是本輪選擇，flowId 對不上（舊 QR 沒帶/狀態被其他寫入換過 flowId）
// 不得誤殺；採用目前狀態 flowId 續走。沒在流程或步驟不符的舊卡仍由
// step 檢查擋下，不會帶殘缺資料生成。
function flowHeal(data, flowId, stepOk, tag) {
  if (!flowMismatch(data, flowId)) return true;
  // 帶著不同 flowId 的按鈕是上一輪的舊卡（同一步也一樣），絕不套進新一輪；
  // 只有沒帶 flowId（舊版 QR）且狀態正等這一步時才 heal 採用目前 flowId
  if (!flowId && stepOk && !flowExpired(data)) {
    console.log("[sticker] flowId healed", tag, "btnFlow=", flowId || null, "stateFlow=", data?.flowId || null);
    return true;
  }
  console.log("[sticker] flowId rejected", tag, "btnFlow=", flowId || null, "stateFlow=", data?.flowId || null, "stepOk=", !!stepOk);
  return false;
}
// 舊卡/狀態遺失導回照片步時，狀態同步切 awaiting_photo，下一步傳照片才接得上
async function forcePhotoStep(st) {
  if (!st?.line_user_id || st.step === "awaiting_photo") return;
  try {
    const { style: _fs, outfit: _fo, scene: _fc, subject: _fj, photoPath: _fp, photoUrl: _fu, ...rest } = st.data || {};
    await setState(getClient(), st.line_user_id, "awaiting_photo",
      { ...rest, step: 0, sceneMode: "vignette", __allowSubjectClear: true, __allowRegression: true }, st);
  } catch (e) { console.error("[sticker] forcePhotoStep failed", e.message); }
}
// 2026-12-26 恢復入口：任何不符/例外先依目前 step 重發該步按鈕，只在真無狀態/逾時才叫重來
async function resumeFlow(replyToken, st, prefix = "先接著目前這一步選喔：", depth = 0) {
  const data = st?.data || {};
  if (!st || depth > 1 || flowExpired(data)) return false;
  if (st.step === "guided" && data.step === -1) {
    await replyMessages(replyToken, [{ type: "text",
      text: `${prefix}\n\n先選做貼圖方式：\n🎨 一次12張：${GEN_MODES.set12.desc}\n📦 一次打包輸出：${GEN_MODES.pack40.desc}`,
      quickReply: genModeQuickReply(data.flowId) }], false); return true;
  }
  if (st.step === "guided" || st.step === "awaiting_custom") {
    const rawStep = Number.isInteger(data.step) ? data.step : 0;
    const cur = Math.min(Math.max(rawStep, 0), GUIDED_STEPS.length - 1);
    if (!GUIDED_STEPS[cur]) return false;
    // 照片-only：舊狀態停在主角步/缺照片，一律導回照片步驟，不出主角清單
    if (cur === 0 || !data.photoPath || data.subject !== PHOTO_SUBJECT) {
      await forcePhotoStep(st);
      await replyPhotoStep(replyToken, data, prefix); return true;
    }
    await replyMessages(replyToken, [{ type: "text",
      text: `${prefix}\n\n${GUIDED_STEPS[cur].question}`,
      quickReply: guidedQuickReply(cur, data.flowId, "vignette") }], false); return true;
  }
  if (st.step === "awaiting_style" || st.step === "awaiting_photo_style") {
    if (!data.photoPath || data.subject !== PHOTO_SUBJECT) {
      await forcePhotoStep(st);
      await replyPhotoStep(replyToken, data, prefix); return true;
    }
    await replyMessages(replyToken, [{ type: "text",
      text: `${prefix}\n\n📸 選一個真人照片專屬風格：`,
      quickReply: styleQuickReply(true, data.flowId) }], false); return true;
  }
  if (st.step === "awaiting_photo") {
    await replyPhotoStep(replyToken, data, prefix); return true;
  }
  if (data.pendingPhotoPath) {
    await replyMessages(replyToken, [{ type: "text", text: "📸 你剛傳了一張新照片，要用這張做貼圖嗎？",
      quickReply: { items: [
        { type: "action", action: { type: "postback", label: "✅ 用這張做貼圖",
          data: `sticker:usephoto:${encodeURIComponent(data.pendingPhotoPath)}`, displayText: "用這張照片" } },
        { type: "action", action: { type: "postback", label: "❌ 不用", data: "sticker:declinephoto", displayText: "不用這張照片" } },
      ] } }], false); return true;
  }
  return false;
}
// DB 瞬斷與無狀態分開：讀取失敗回傳 {error}，不判過期
async function readState(db, userId) {
  try { return { st: await getState(db, userId) }; }
  catch (e) { console.error("[sticker] state read failed", e.message); return { error: e }; }
}
async function replyDbBusy(replyToken) {
  await reply(replyToken, "🙏 阿布吉目前用量額度爆了（Supabase 免費額度用完），部分功能暫停中。我們正在處理，恢復後就能正常使用，謝謝你的耐心！", "sticker");
}
// webhookEventId 去重：seenEventIds 存 state（PRESERVE），重送不重寫狀態
function eventSeen(data, eventId) { return !!eventId && (data?.seenEventIds || []).includes(eventId); }
function withSeen(data, eventId) {
  if (!eventId) return data;
  return { ...data, seenEventIds: [...(data?.seenEventIds || []).filter((x) => x !== eventId), eventId].slice(-20) };
}
// 照片步驟專用 Quick Reply：一鍵開相簿/相機，不用教用戶找「＋」，也不放會重啟流程的做貼圖鈕
function photoQuickReply() {
  return { items: [
    { type: "action", action: { type: "cameraRoll", label: "🖼️ 從相簿選" } },
    { type: "action", action: { type: "camera", label: "📷 直接拍照" } },
    { type: "action", action: { type: "postback", label: "❌ 取消", data: "sticker:cancel", displayText: "取消" } },
  ]};
}
// 照片步驟回覆（2026-12-30 照片-only）：拍照/相簿 QR＋最近 5 張可挑，
// 入口、舊主角卡、狀態遺失恢復都走這裡，永遠不出現主角清單。

const CREATE_LIFF = "https://liff.line.me/2013509318-Vot9fmew";
function createCard() {
  return { type: "flex", altText: "🎨 一頁做貼圖：照片風格裝扮場景一次選完",
    contents: { type: "bubble", size: "mega",
      styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
      body: { type: "box", layout: "vertical", spacing: "sm", contents: [
        { type: "text", text: "🎨 一頁做貼圖", weight: "bold", size: "xl", color: "#1A1A1A" },
        { type: "text", text: "照片、風格、裝扮、場景一頁選完，12 張或一次 40 張打包", size: "sm", color: "#666666", wrap: true } ] },
      footer: { type: "box", layout: "vertical", contents: [
        { type: "button", style: "primary", color: "#06C755", height: "md",
          action: { type: "uri", label: "🎨 開一頁做貼圖", uri: CREATE_LIFF } } ] } } };
}
async function replyPhotoStep(replyToken, data = {}, prefix = "") {
  const photos = (Array.isArray(data.photos) ? data.photos : []).slice(0, 5);
  const head = `${prefix ? prefix + "\n\n" : ""}📸 用你的照片當主角：直接拍照，或從相簿選一張照片（會保留本人臉型、髮型與五官）。`;
  if (photos.length) {
    const urls = await signStickerImages(photos.map((ph) => ph.path)).catch(() => []);
    const bubbles = photos.map((ph, i) => urls[i] ? {
      type: "bubble", size: "kilo",
      ...(x.icon ? { hero: { type: "image", url: x.icon, size: "full", aspectRatio: "1:1", aspectMode: "cover" } } : {}), styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
      hero: { type: "image", url: urls[i], size: "full", aspectRatio: "1:1", aspectMode: "cover",
        action: { type: "uri", label: "看大圖", uri: urls[i] } },
      body: { type: "box", layout: "vertical", contents: [
        { type: "text", text: i === 0 ? "最近上傳" : `之前上傳 ${i + 1}`, weight: "bold", size: "sm" } ]},
      footer: { type: "box", layout: "vertical", contents: [
        { type: "button", style: "primary", height: "sm",
          action: { type: "postback", label: "✅ 用這張",
            data: `sticker:usephoto:${encodeURIComponent(ph.path)}${data.flowId ? `:${data.flowId}` : ""}`,
            displayText: "用這張照片" } } ]},
    } : null).filter(Boolean);
    if (bubbles.length) {
      await replyMessages(replyToken, [
        createCard(),
        { type: "text", text: `${head}\n也可以挑一張之前上傳的照片：`, quickReply: photoQuickReply() },
        { type: "flex", altText: "挑一張照片當主角", contents: { type: "carousel", contents: bubbles } },
      ], false);
      return;
    }
  }
  await replyMessages(replyToken, [createCard(), { type: "text", text: head, quickReply: photoQuickReply() }], false);
}
function keptStateData(data = {}) {
  const kept = {};
  if (data.pack) kept.pack = data.pack;
  if (data.photos) kept.photos = data.photos;
  if (data.garbage) kept.garbage = data.garbage;
  if (data.batchDel) kept.batchDel = data.batchDel;
  if (data.batchPack) kept.batchPack = data.batchPack;
  if (data.stockWatch) kept.stockWatch = data.stockWatch;
  return kept;
}
// ── 完整修齊 helpers（2026-12-26）──
function timingSafeEq(a, b) {
  const x = Buffer.from(String(a ?? "")), y = Buffer.from(String(b ?? ""));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
// 貴賓答案/影片只讀 env，程式與 config 都不再是來源；env 未設 fail-closed
function vipConfig() {
  const answer = (process.env.VIP_ANSWER || "").trim();
  let videos = [];
  try { const v = JSON.parse(process.env.VIP_VIDEOS_JSON || "[]");
    if (Array.isArray(v)) videos = v.filter((u) => typeof u === "string" && /^https:\/\//.test(u)); } catch {}
  return { answer, videos, ready: /^\d{8}$/.test(answer) && videos.length > 0 };
}
// 密碼計次鎖定存 sticker_state.data.authGuard（PRESERVE，流程切換不洗掉）
const AUTH_RULES = { admin: { max: 5, lockMs: 30 * 60 * 1000 },
  coupon: { max: 5, lockMs: 10 * 60 * 1000 }, vip: { max: 5, lockMs: 30 * 60 * 1000 } };
async function authGuardCheck(db, userId, kind) {
  await ensureStickerUser(db, userId);
  const st = await getState(db, userId); // 讀取失敗 throw，密碼路徑 fail-closed
  const g = st?.data?.authGuard?.[kind] || {};
  const locked = (g.lockedUntil || 0) > Date.now();
  return { locked, remainingMs: locked ? g.lockedUntil - Date.now() : 0, st };
}
async function authGuardRecord(db, userId, kind, ok) {
  const { max, lockMs } = AUTH_RULES[kind];
  const st = await getState(db, userId);
  const guard = { ...(st?.data?.authGuard || {}) };
  if (ok) guard[kind] = { fails: 0, lockedUntil: 0 };
  else {
    const fails = (guard[kind]?.fails || 0) + 1;
    guard[kind] = fails >= max
      ? { fails: 0, lockedUntil: Date.now() + lockMs }
      : { fails, lockedUntil: 0 };
  }
  await setState(db, userId, st?.step || "idle",
    { ...(st?.data || {}), authGuard: guard }, st);
  return { locked: (guard[kind].lockedUntil || 0) > Date.now(),
    remaining: Math.max(0, max - (guard[kind].fails || 0)) };
}
// 全域 webhookEventId 去重：所有 event 類型先 claim 才處理（含 coupon 計次/
// 打包移動/toggle/位置意圖）。seenGlobalIds 存 state，__expectVersion 讓
// 併發重送只有一個 claim 成功，另一個重讀看到已 claim 就跳過。
async function claimGlobalEvent(event) {
  const userId = event.source?.userId || "";
  const eventId = event.webhookEventId || null;
  if (!userId || !eventId) return true;
  const db = getClient();
  await ensureStickerUser(db, userId);
  for (let attempt = 0; attempt < 4; attempt++) {
    const st = await getState(db, userId);
    if ((st?.data?.seenGlobalIds || []).includes(eventId)) return false;
    try {
      await setState(db, userId, st?.step || "idle",
        { ...(st?.data || {}),
          seenGlobalIds: [...(st?.data?.seenGlobalIds || []), eventId].slice(-50),
          __expectVersion: st?.data?.__v || 0 }, st);
      return true;
    } catch (e) {
      if (/version conflict|CAS conflict/.test(e.message)) continue;
      throw e;
    }
  }
  // 連續衝突仍無法 claim：fail-closed 跳過，避免重複副作用（LINE 會再重送或用戶重按）
  console.error("[webhook] global dedupe claim conflict, skipping event");
  return false;
}
// 等待跨區清除：切到某專區就清其他專區的等待（位置意圖/垃圾車/股票/扭蛋管理/
// 貴賓/密碼等待/貼圖引導），保留 pack/photos/stockWatch 等資料欄位
const GUIDED_WAIT_STEPS = ["guided", "awaiting_custom", "awaiting_photo", "awaiting_style", "awaiting_photo_style", "awaiting_subject"];
async function clearWaits(userId, keepZone) {
  if (!userId) return;
  const db = getClient();
  await ensureStickerUser(db, userId);
  const st = await getState(db, userId);
  if (st) {
    const data = { ...(st.data || {}), locIntent: null, locIntentUntil: null,
      garbageAwait: false, garbageAwaitUntil: null, gachaAdminAwait: null,
      gachaAdminUntil: null, vipAwaitUntil: null, stockAwaitUntil: null };
    delete data.submitNameFlow; // 選單指令/取消一律取消命名流程（已入列紀錄 submitQueue 保留）
    let step = st.step || "idle";
    if (keepZone !== "sticker" && GUIDED_WAIT_STEPS.includes(step)) {
      step = "idle";
      for (const k of ["subject", "style", "outfit", "scene", "sceneMode", "flowId", "flowExpiresAt",
        "pendingPhotoPath", "photoPath", "photoUrl", "photoMessageId", "step", "mode", "genMode"])
        delete data[k];
    }
    if (keepZone !== "sticker") delete data.pendingPhotoPath;
    await setState(db, userId, step, { ...data, __restart: keepZone !== "sticker" }, st);
  }
  if (keepZone !== "travel") {
    const u = await getUser(db, userId);
    if (isAwaitingAdmin(u)) await clearAwaitingAdmin(db, userId);
    if (isAwaiting(u)) await upsertUser(db, userId, { awaiting_until: null });
  }
}
function zoneOfCommand(rawText) {
  if (["做貼圖", "貼圖", "貼圖大亨", "我的貼圖", "打包", "打包區", "打包下載", "打包狀態",
    "貼圖教學", "教學", "扭蛋機", "扭蛋", "抽扭蛋", "我的收藏", "收藏",
    "開啟扭蛋", "關閉扭蛋", "扭蛋管理", "重生貼圖"].includes(rawText)) return "sticker";
  if (["找景點", "景點", "附近景點", "找景點去玩", "找美食", "美食", "附近吃的", "找吃的",
    "吃什麼", "找停車", "停車", "停車場", "找車位", "垃圾車", "換住址", "電影情報站",
    "電影", "看電影", "票房TOP10", "票房top10", "票房Top10", "票房", "電影票房",
    "附近電影院", "電影院", "找電影院", "法拍屋", "法拍", "找法拍", "找股票",
    "股票優選", "股票", "優選10檔", "我的追蹤", "追蹤清單", "新增追蹤", "加追蹤",
    "3D登山地圖", "登山地圖", "3D地圖"].includes(rawText)
    || /^(?:查股票|股票)\s*[0-9]{4,6}[A-Z]?$/i.test(rawText)) return "life";
  if (["熱門影片", "愛旅行", "小教室", "居家改造", "學料理", "露營趣", "貴賓",
    "管理者", "coupon", "Coupon", "COUPON", "優惠券", "分享好友"].includes(rawText)) return "travel";
  return null;
}
const LAST_GEN_TTL_MS = 24 * 60 * 60 * 1000;
function lastGenFresh(lg) {
  return !!lg && Number.isFinite(lg.at) && Date.now() - lg.at <= LAST_GEN_TTL_MS
    && (lg.expiresAt ? Date.now() <= lg.expiresAt : true);
}
// 閘門 throw（stale/CAS）不可被 catch 吞成靜默失效：重讀狀態給恢復入口或明示
async function replyGateError(replyToken, userId, err) {
  console.error("[sticker] gate/state error", err.message);
  try {
    const st = await getState(getClient(), userId);
    if (await resumeFlow(replyToken, st, "剛才狀態同步了一下，你的選擇還在，先接著這一步選喔：")) return;
  } catch (e) { console.error("[sticker] gate recovery read failed", e.message); }
  await replyDbBusy(replyToken);
}
// 📈 股票優選10檔 + 追蹤起點效益（生活助手；非投資建議，資料源 TWSE/FinMind）
async function handleStockTop10(replyToken, userId) {
  try {
    const db = getClient();
    const prev = userId ? await getState(db, userId) : null;
    const watch = Object.fromEntries((prev?.data?.stockWatch || []).map((w) => [w.code, w]));
    const data = await fetchStockTop10();
    await replyMessages(replyToken, [
      { type: "text", text: `📈 股票優選10檔（台灣電子股・半年觀察・成本20萬換算）\n資料日 ${data.date}，自 ${data.universeCount} 檔電子股依營收/EPS毛利/法人/技術/估值評分排序，前2名金色優選。卡片只看關鍵數據，點「🔍 詳細分析」展開單股10張細節。\n${STOCK_DISCLAIMER}` },
      stockFlex(data, watch),
      featureShareCard("stock"),
    ], "stock");
  } catch (e) {
    console.error("stock top10 failed", e.message);
    await reply(replyToken, "📈 股票資料暫時查不到（資料源忙碌），請稍後再試。", "stock");
  }
}
async function handleStockWatchList(replyToken, userId) {
  try {
    const db = getClient();
    const prev = await getState(db, userId);
    const list = prev?.data?.stockWatch || [];
    if (!list.length) {
      await reply(replyToken, "📊 你還沒追蹤任何股票。點「➕ 新增追蹤」輸入代號，或點「📈 找股票」挑一檔按「📌 追蹤這檔」，就從追蹤那天價格開始算效益。", "stock");
      return;
    }
    const prices = await fetchCurrentPrices(list.map((w) => w.code));
    await replyMessages(replyToken, [
      { type: "text", text: `📊 我的追蹤（${list.length}/12）\n${STOCK_DISCLAIMER}` },
      watchFlex(list, prices),
    ], "stock");
  } catch (e) {
    console.error("stock watch failed", e.message);
    await reply(replyToken, "📊 追蹤清單暫時查不到，請稍後再試。", "stock");
  }
}
async function handleStockPostback(replyToken, userId, data) {
  try {
    const db = getClient();
    const prev = await getState(db, userId);
    const list = [...(prev?.data?.stockWatch || [])];
    if (data.startsWith("stock:detail:")) {
      const code = data.split(":")[2];
      const detail = await fetchStockDetail(code);
      if (!detail) {
        await reply(replyToken, `🔍 ${code} 目前不在電子股觀察範圍（或資料查無），點「📈 找股票」看今日10檔，或打「查股票」加代號（例：查股票2330）。`, "stock");
        return;
      }
      const w = list.find((x) => x.code === code) || null;
      await replyMessages(replyToken, [
        { type: "text", text: `🔍 ${detail.stock.name} ${code} 詳細分析（10張往右滑）\n${STOCK_DISCLAIMER}` },
        stockDetailFlex(detail.stock, detail.date, w, detail.news || []),
      ], "stock");
      return;
    }
    if (data.startsWith("stock:track:")) {
      const [, , code, price, date, nameEnc] = data.split(":");
      const name = decodeURIComponent(nameEnc || code);
      if (list.some((w) => w.code === code)) {
        const w = list.find((x) => x.code === code);
        await reply(replyToken, `📌 ${name} ${code} 已在追蹤中（起點 ${w.startDate}・${w.startPrice} 元），不重設起點。點「📊 我的追蹤」看效益。`, "stock");
        return;
      }
      if (list.length >= 12) {
        await reply(replyToken, "📊 追蹤已滿 12 檔，先取消一檔再加入。", "stock");
        return;
      }
      if (!code || !(Number(price) > 0) || !date) {
        await reply(replyToken, "📌 這張卡的價格資料不完整，請點「📈 找股票」重新挑一檔追蹤。", "stock");
        return;
      }
      list.push({ code, name, startPrice: Number(price), startDate: date });
      await setState(db, userId, prev?.step || "idle", { ...(prev?.data || {}), stockWatch: list }, prev);
      await reply(replyToken, `📌 已追蹤 ${name} ${code}，起點 ${date}・${price} 元（${list.length}/12）。之後每天看優選會顯示追蹤以來效益。`, "stock");
      return;
    }
    if (data.startsWith("stock:untrack:")) {
      const code = data.split(":")[2];
      if (!list.some((w) => w.code === code)) {
        await reply(replyToken, `📊 ${code} 本來就不在追蹤清單（目前 ${list.length}/12）。`, "stock");
        return;
      }
      const next = list.filter((w) => w.code !== code);
      await setState(db, userId, prev?.step || "idle", { ...(prev?.data || {}), stockWatch: next }, prev);
      await reply(replyToken, `🗑️ 已取消追蹤 ${code}（剩 ${next.length}/12）。`, "stock");
    }
  } catch (e) {
    console.error("stock postback failed", e.message);
    await reply(replyToken, "📈 追蹤操作失敗，請稍後再試。", "stock");
  }
}

// ➕ 新增追蹤簡易流程：點 QR → 引導輸入代號 → 輸入即加入追蹤並展開詳細
function stockAddQuickReply() {
  return { items: [
    { type: "action", action: { type: "message", label: "2330 台積電", text: "2330" } },
    { type: "action", action: { type: "message", label: "2317 鴻海", text: "2317" } },
    { type: "action", action: { type: "message", label: "2454 聯發科", text: "2454" } },
    { type: "action", action: { type: "message", label: "📈 找股票", text: "找股票" } },
    { type: "action", action: { type: "message", label: "📊 我的追蹤", text: "我的追蹤" } },
    { type: "action", action: { type: "message", label: "❌ 取消", text: "取消" } },
  ]};
}
async function handleStockAddEntry(replyToken, userId) {
  try {
    const db = getClient();
    const prev = await getState(db, userId);
    const list = prev?.data?.stockWatch || [];
    if (list.length >= 12) {
      await reply(replyToken, "📊 追蹤已滿 12 檔，先到「📊 我的追蹤」取消一檔，再新增。", "stock");
      return;
    }
    // 用 flag 與其他流程共存，不改 top step 洗掉做貼圖引導（2026-12-24 audit B17）
    await setState(db, userId, prev?.step && prev.step !== "awaiting_stock_code" ? prev.step : "idle",
      { ...(prev?.data || {}), stockAwaitUntil: Date.now() + 10 * 60 * 1000 }, prev);
    await replyMessages(replyToken, [{ type: "text",
      text: `➕ 新增追蹤（目前 ${list.length}/12）\n直接輸入股票代號就好，例：2330\n輸入後自動加入追蹤，並展開詳細分析。\n也可以點下方範例，或先看「📈 找股票」挑一檔。`,
      quickReply: stockAddQuickReply() }], false);
  } catch (e) {
    console.error("stock add entry failed", e.message);
    await reply(replyToken, "➕ 新增追蹤暫時無法開啟，請稍後再試。", "stock");
  }
}
async function handleStockAddCode(replyToken, userId, code) {
  try {
    const db = getClient();
    const prev = await getState(db, userId);
    const list = [...(prev?.data?.stockWatch || [])];
    const detail = await fetchStockDetail(code);
    if (!detail) {
      // 查無保留等待，讓用戶直接改輸入另一組代號，不用重走流程
      await replyMessages(replyToken, [{ type: "text",
        text: `🔍 ${code} 查無或不在電子股觀察範圍，請確認代號再輸入一次（例：2330），或點「❌ 取消」。`,
        quickReply: stockAddQuickReply() }], false);
      return;
    }
    const st = detail.stock;
    let note;
    let w = list.find((x) => x.code === code) || null;
    if (w) {
      note = `📌 ${st.name} ${code} 已在追蹤中（起點 ${w.startDate}・${w.startPrice} 元），不重設起點。`;
    } else if (list.length >= 12) {
      note = `📊 追蹤已滿 12 檔，${st.name} ${code} 先給你看詳細，取消一檔後可再加入。`;
    } else if (!(Number(st.close) > 0) || !detail.date) {
      note = `📌 ${st.name} ${code} 價格資料不完整，暫未加入追蹤，先看詳細分析。`;
    } else {
      w = { code, name: st.name, startPrice: Number(st.close), startDate: detail.date };
      list.push(w);
      note = `📌 已新增追蹤 ${st.name} ${code}，起點 ${detail.date}・${st.close} 元（${list.length}/12）。之後每天看優選會顯示追蹤以來效益。`;
    }
    const { stockAwaitUntil, ...restData } = prev?.data || {};
    await setState(db, userId,
      prev?.step && prev.step !== "awaiting_stock_code" ? prev.step : "idle",
      { ...restData, stockWatch: list }, prev);
    await replyMessages(replyToken, [
      { type: "text", text: `${note}\n🔍 詳細分析（10張往右滑）\n${STOCK_DISCLAIMER}` },
      stockDetailFlex(st, detail.date, w, detail.news || []),
    ], "stock");
  } catch (e) {
    console.error("stock add code failed", e.message);
    await reply(replyToken, "➕ 新增追蹤失敗，請稍後再試。", "stock");
  }
}
async function handleStickerEntry(replyToken, userId, webhookEventId = null) {
  try {
    const db = getClient();
    const [, read] = await Promise.all([ensureStickerUser(db, userId), readState(db, userId)]);
    if (read.error) { await replyDbBusy(replyToken); return; }
    const prev = read.st;
    if (eventSeen(prev?.data, webhookEventId)) { await resumeFlow(replyToken, prev); return; }
    const flowId = newFlowId();
    await setState(db, userId, "guided",
      withSeen({ ...keptStateData(prev?.data || {}), step: -1, mode: "set", genMode: null, flowId, flowExpiresAt: Date.now() + FLOW_TTL_MS, __restart: true }, webhookEventId), prev);
    await replyMessages(replyToken, [{
      type: "text",
      text: `🎨 歡迎來到貼圖大亨！用你的照片當主角（拍照或從相簿選），免費生成專屬貼圖。先選方式：\n\n🎨 一次12張：${GEN_MODES.set12.desc}。\n📦 一次打包輸出：${GEN_MODES.pack40.desc}。`,
      quickReply: genModeQuickReply(flowId),
    }], false);
  } catch (err) {
    console.error("sticker entry failed", err.message);
    await replyGateError(replyToken, userId, err);
  }
}

async function handleGenMode(replyToken, userId, genMode, flowId = undefined, webhookEventId = null) {
  try {
    const db = getClient();
    const read = await readState(db, userId);
    if (read.error) { await replyDbBusy(replyToken); return; }
    const st = read.st, data = st?.data || {};
    const gm = normalizeGenMode(genMode);
    const stepOk = st?.step === "guided" && data.step === -1;
    if (!gm || !stepOk || !flowHeal(data, flowId, stepOk, "genmode") || flowExpired(data)) {
      if (!(await resumeFlow(replyToken, st)))
        await reply(replyToken, "🎨 這顆按鈕已經過期了，請點「🎨 做貼圖」重新開始。", "sticker");
      return;
    }
    if (eventSeen(data, webhookEventId)) { await resumeFlow(replyToken, st); return; }
    const { style: _gs, outfit: _go, scene: _gc, subject: _gj, photoPath: _gp, photoUrl: _gu, ...genRest } = data;
    const photoData = withSeen({ ...genRest, genMode: gm, step: 0, sceneMode: "vignette",
      mode: gm === "pack40" ? "pack40" : "set", flowExpiresAt: Date.now() + FLOW_TTL_MS }, webhookEventId);
    await setState(db, userId, "awaiting_photo",
      { ...photoData, __allowSubjectClear: true, __allowRegression: true }, st);
    await replyPhotoStep(replyToken, photoData, `${GEN_MODES[gm].label} 好選擇！`);
  } catch (err) { console.error("genmode failed", err.message); await replyGateError(replyToken, userId, err); }
}
async function handleStickerStyle(replyToken, userId, style, flowId = undefined, webhookEventId = null) {
  try {
    const db = getClient();
    const [, read] = await Promise.all([ensureStickerUser(db, userId), readState(db, userId)]);
    if (read.error) { await replyDbBusy(replyToken); return; }
    const prev = read.st;
    if (eventSeen(prev?.data, webhookEventId)) { await resumeFlow(replyToken, prev); return; }
    const data = withSeen(prev?.data || {}, webhookEventId);
    const fam = styleFamilyOf(style);
    const hasPhoto = !!data.photoPath && data.subject === PHOTO_SUBJECT;
    const inFlow = ["awaiting_photo_style", "awaiting_style", "guided", "awaiting_photo"].includes(prev?.step);
    if (!prev || !inFlow || !flowHeal(data, flowId, inFlow && hasPhoto, "style") || flowExpired(data)) {
      if (!(await resumeFlow(replyToken, prev)))
        await replyMessages(replyToken, [{ type: "text",
          text: "🎨 這顆風格按鈕已經過期了（上一輪的舊卡），請點「🎨 做貼圖」重新開始。" }], "sticker");
      return;
    }
    // 照片-only：缺照片先回照片步驟；卡通/舊版風格一律重問真人風格，絕不轉換
    if (!hasPhoto) { await forcePhotoStep(prev); await replyPhotoStep(replyToken, data, "📸 先用照片當主角喔："); return; }
    if (fam !== "photo") {
      console.log("[sticker] style family mismatch rejected", style, "step=", prev.step);
      await replyMessages(replyToken, [{ type: "text",
        text: "📸 照片主角只能選真人照片專屬風格喔，請從下面選一個（保留本人臉型髮型五官）：",
        quickReply: styleQuickReply(true, data.flowId) }], false);
      return;
    }
    const flowExpiresAt = Date.now() + FLOW_TTL_MS;
    const mode = data.genMode === "pack40" ? "pack40" : "set";
    await setState(db, userId, "guided",
      { ...data, style, step: 1, mode, sceneMode: "vignette", flowExpiresAt }, prev);
    await replyMessages(replyToken, [{
      type: "text",
      text: `${styleLabel(style, true)} 好選擇！

${GUIDED_STEPS[1].question}`,
      quickReply: guidedQuickReply(1, data.flowId),
    }], false);
  } catch (err) {
    console.error("sticker style failed", err.message);
    await replyGateError(replyToken, userId, err);
  }
}

async function handleStickerPick(replyToken, userId, stepIdx, value, context, webhookEventId = null, flowId = undefined) {
  try {
    const db = getClient();
    const [, read] = await Promise.all([ensureStickerUser(db, userId), readState(db, userId)]);
    if (read.error) { await replyDbBusy(replyToken); return; }
    const st = read.st;
    if (eventSeen(st?.data, webhookEventId)) { await resumeFlow(replyToken, st); return; }
    const data = withSeen(st?.data || {}, webhookEventId);
    const restart = async () => {
      await replyMessages(replyToken, [{ type: "text",
        text: "🎨 這顆按鈕已經過期了（上一輪的舊卡或流程已中斷），請點「🎨 做貼圖」重新開始，我不會用殘缺的選擇生成喔。" }], "sticker");
    };
    if (![0, 1, 2].includes(stepIdx)) { if (!(await resumeFlow(replyToken, st))) await restart(); return; }
    const stepOk = (st?.step === "guided" || st?.step === "awaiting_custom") && data.step === stepIdx;
    if (!stepOk || !flowHeal(data, flowId, stepOk, "pick") || flowExpired(data)) {
      // 舊卡/狀態遺失/不同輪/過期：絕不帶著殘缺資料往下走
      if (!(await resumeFlow(replyToken, st))) await restart();
      return;
    }
    const cleanValue = String(value || "").trim().slice(0, 80);
    if (!cleanValue) { await restart(); return; }
    value = cleanValue;
    const flowExpiresAt = Date.now() + FLOW_TTL_MS;
    const mode = data.genMode === "pack40" ? "pack40" : "set";
    const hasPhoto = !!data.photoPath && data.subject === PHOTO_SUBJECT;
    // step 0 舊主角卡/自訂主角/「用照片當主角」舊卡：一律導回照片步驟，絕不生成
    if (stepIdx === 0) {
      const { style: _s, outfit: _o, scene: _c, subject: _j, photoPath: _p, photoUrl: _u, ...rest } = data;
      const photoData = { ...rest, mode, step: 0, sceneMode: "vignette", flowExpiresAt };
      await setState(db, userId, "awaiting_photo",
        { ...photoData, __allowSubjectClear: true, __allowRegression: true }, st);
      await replyPhotoStep(replyToken, photoData, "📸 現在做貼圖只能用照片當主角喔：");
      return;
    }
    // 裝扮/場景步缺照片或真人風格：跳回缺的那步，不生成、不降級
    if (!hasPhoto) {
      const { style: _s, outfit: _o, scene: _c, subject: _j, photoPath: _p, photoUrl: _u, ...rest } = data;
      const photoData = { ...rest, mode, step: 0, sceneMode: "vignette", flowExpiresAt };
      await setState(db, userId, "awaiting_photo",
        { ...photoData, __allowSubjectClear: true, __allowRegression: true }, st);
      await replyPhotoStep(replyToken, photoData, "📸 還差主角照片喔，先拍照或從相簿選：");
      return;
    }
    if (styleFamilyOf(data.style) !== "photo") {
      await setState(db, userId, "awaiting_photo_style",
        { ...data, mode, step: 1, sceneMode: "vignette", flowExpiresAt, __allowRegression: true }, st);
      await replyMessages(replyToken, [{ type: "text",
        text: "📸 還差真人照片風格喔，請選一個（保留本人臉型髮型五官）：",
        quickReply: styleQuickReply(true, data.flowId) }], false);
      return;
    }
    if (stepIdx === 1) {
      // 裝扮步（自訂裝扮保留）；選完進 5 小景
      const nextData = { ...data, outfit: value, mode, step: 2, sceneMode: "vignette", flowExpiresAt };
      await setState(db, userId, "guided", nextData, st);
      await replyMessages(replyToken, [{ type: "text",
        text: `${value} 好選擇！

${GUIDED_STEPS[2].question}`,
        quickReply: guidedQuickReply(2, data.flowId, "vignette") }], false);
      return;
    }
    // step 2 場景：恰好 5 種情境小景；舊場景/純白/自訂/模式切換一律重問 5 種
    if (!isVignetteScene(value)) {
      console.log("[sticker] scene rejected (not vignette5)", value);
      await setState(db, userId, "guided",
        { ...data, mode, step: 2, sceneMode: "vignette", flowExpiresAt }, st);
      await replyMessages(replyToken, [{ type: "text",
        text: `🌄 場景只有情境小景 5 種喔，請選一種：

${GUIDED_STEPS[2].question}`,
        quickReply: guidedQuickReply(2, data.flowId, "vignette") }], false);
      return;
    }
    if (!data.outfit) {
      await setState(db, userId, "guided",
        { ...data, mode, step: 1, sceneMode: "vignette", flowExpiresAt, __allowRegression: true }, st);
      await replyMessages(replyToken, [{ type: "text",
        text: `還差裝扮喔，先選裝扮：

${GUIDED_STEPS[1].question}`,
        quickReply: guidedQuickReply(1, data.flowId) }], false);
      return;
    }
    const nextData = { ...data, scene: value, mode, step: 2, sceneMode: "vignette", flowExpiresAt };
    // 新照待確認且與本輪綁定不同：絕不拿舊照生成
    if (nextData.pendingPhotoPath && nextData.pendingPhotoPath !== nextData.photoPath) {
      console.log("[sticker] final refused: pending photo differs", nextData.pendingPhotoPath,
        "bound=", nextData.photoPath || null);
      await replyMessages(replyToken, [{ type: "text",
        text: "📸 你剛傳了一張新照片，還沒確認要用哪張。我不會拿上一張照片生成喔。",
        quickReply: { items: [
          { type: "action", action: { type: "postback", label: "✅ 用這張做貼圖",
            data: `sticker:usephoto:${encodeURIComponent(nextData.pendingPhotoPath)}`, displayText: "用這張照片" } },
          { type: "action", action: { type: "postback", label: "❌ 不用", data: "sticker:declinephoto", displayText: "不用這張照片" } },
        ] } }], false);
      return;
    }
    let photoUrl = await signStickerImage(nextData.photoPath).catch(() => null);
    if (photoUrl && !decodeURIComponent(photoUrl).includes(nextData.photoPath)) {
      console.error("[sticker] signed url path mismatch", nextData.photoPath);
      photoUrl = null;
    }
    if (!photoUrl && nextData.photoUrl
        && decodeURIComponent(nextData.photoUrl).includes(nextData.photoPath))
      photoUrl = nextData.photoUrl;
    if (!photoUrl) {
      const { photoPath: _p, photoUrl: _u, ...rest } = nextData;
      const photoData = { ...rest, step: 0, sceneMode: "vignette" };
      await setState(db, userId, "awaiting_photo",
        { ...photoData, __allowSubjectClear: true, __allowRegression: true }, st);
      await replyPhotoStep(replyToken, photoData, "📸 找不到你剛才的照片了，請再傳一次：");
      return;
    }
    // 生成前 assert：照片＋真人風格＋5 小景＋vignette，缺任一停止
    try {
      assertPhotoVignetteGeneration({ photoUrl, style: nextData.style, scene: value, sceneMode: "vignette" });
    } catch (e) {
      console.error("[sticker] guided final assert refused", e.message);
      await replyMessages(replyToken, [{ type: "text",
        text: `🎨 ${e.message}。請點「🎨 做貼圖」重新開始。` }], "sticker");
      return;
    }
    console.log("[sticker] guided final photo style=", nextData.style,
      "outfit=", nextData.outfit, "scene=", value, "sceneMode=vignette photoPath=", nextData.photoPath);
    const displayName = ["📸 照片主角", styleLabel(nextData.style, true),
      nextData.outfit, value].join("・");
    const genMode = normalizeGenMode(nextData.genMode) || "set12";
    await handleStickerSubject(replyToken, userId,
      buildSubject({ ...nextData, sceneMode: "vignette" }),
      nextData.style, context, genMode === "pack40" ? "pack40" : "set", photoUrl, webhookEventId,
      genMode === "pack40" ? `${displayName}・📦一次打包40張` : displayName, "vignette", value);
  } catch (err) {
    console.error("sticker pick failed", err.message);
    await replyGateError(replyToken, userId, err);
  }
}

const pb = (label,data,text)=>({type:"action",action:{type:"postback",label,data,...(text?{displayText:text}:{})}}); // 無 displayText 就不產生用戶泡泡、不跳底
function batchDelQR(n){return {items:[pb(`🗑️ 刪除已勾選(${n})`,"sticker:batchdelete"),pb("☑️ 全選","sticker:batchall"),pb("🧹 清除勾選","sticker:batchclear"),pb("❌ 離開批次","sticker:batchoff"),...quickReplyItems("sticker")]};}
function batchPackQR(n){return {items:[pb(`❌ 移除已勾選(${n})`,"sticker:packbatchremove"),pb("☑️ 全選","sticker:packbatchall"),pb("🧹 清除勾選","sticker:packbatchclear"),pb("❌ 離開批次","sticker:packbatchoff"),...quickReplyItems("sticker")]};}
// 刪掉就刪掉（洗歌定案）：真刪 Storage 檔案 + DB 列，不進回收區、沒有復原。
async function hardDeleteStickers(db, paths) {
  const base=(process.env.SUPABASE_URL||"").replace(/\/+$/,"").replace(/\/rest\/v1$/,"");
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY||"";
  const headers=key.startsWith("sb_")?{apikey:key}:{apikey:key,Authorization:`Bearer ${key}`};
  const results = await Promise.all([...new Set(paths)].map(async (path) => {
    try {
      const r = await lineFetch(`${base}/storage/v1/object/sticker-images/${path}`,{method:"DELETE",headers});
      if (!r.ok && r.status !== 404) { console.error(`[sticker] hard delete storage failed ${r.status} ${path}`); return null; }
      await db.rest(`sticker_images?storage_path=eq.${encodeURIComponent(path)}`,{method:"DELETE"});
      return path;
    } catch (e) { console.error(`[sticker] hard delete failed ${path}`, e.message); return null; }
  }));
  return results.filter(Boolean);
}
// 舊版回收區留存的圖：一次真刪清掉，之後不再有回收區
async function cleanLegacyTrash(db, uid, d) {
  const inPack = new Set(d?.pack?.selected || []);
  const paths = (d?.trash || []).map(t=>t.path).filter(x=>ownStickerPath(uid,x) && !inPack.has(x));
  if (paths.length) await hardDeleteStickers(db, paths);
  return paths.length;
}
function escRe(x){return String(x).replace(/[.*+?^${}()|[\]\\]/g,"\\$&");}
function ownStickerPath(uid,path){
  return !!uid && typeof path==="string" && !path.includes("..")
    && new RegExp(`^${escRe(uid)}/[A-Za-z0-9][A-Za-z0-9._-]*\\.png$`).test(path)
    && !path.split("/").pop().startsWith("photo-");
}
function ownPackPath(uid,path){
  return !!uid && typeof path==="string" && !path.includes("..")
    && new RegExp(`^${escRe(uid)}/(?:pack/)?[A-Za-z0-9][A-Za-z0-9._-]*\\.png$`).test(path)
    && !path.split("/").pop().startsWith("photo-");
}

// ── 打包區校正（2026-12-20 洗歌實測：沒圖卻顯示 7/40）──
// 數量來源是 state.data.pack.selected 路徑陣列，圖檔被刪（我的貼圖真刪/孤兒清理/
// 舊版原圖路徑殘留）後路徑還在，預覽簽不到圖就跳過卡片、數字卻照算。
// 開打包區先向 Storage 核對每個路徑真的存在，不存在的殘留清掉並存回；
// 查詢失敗（暫時性）絕不亂刪，保留原清單。主圖/標籤不在清單內一併清掉。
// [pack-reconcile:start]
// 2026-12-27 打包區變空修復＋救援：
// ① fail-closed：Storage list 成功回空不再直接清空存回；清單內路徑不在 list
//    結果時逐檔 HEAD/sign 驗證，確認不存在（404）才清，驗證不明一律保留。
// ② 救援（2026-12-27 晚修正）：只在 selected 全空、且從未救援過時做一次。
//    舊版每次開打包區/移除前都掃 pack/ 補滿 40，舊版移除（無 tombstone）
//    殘留的複製份被反覆找回，用戶移除一堆還是很多。現在：清單非空＝
//    用戶已在管理，直接標記 rescueDone 不救援；救援過一次也標記；
//    移除動作本身不觸發救援（呼叫端傳 rescue:false）並標記 rescueDone。
//    用戶真移除寫 tombstone＋真刪複製份；tombstone 殘檔在校正時掃除真刪。
function normalizePack(raw) {
  const selected = [...new Set((Array.isArray(raw?.selected) ? raw.selected : [])
    .filter((x) => typeof x === "string" && x.includes("/")))];
  const removed = [...new Set((Array.isArray(raw?.removed) ? raw.removed : [])
    .filter((x) => typeof x === "string" && x.includes("/") && !selected.includes(x)))].slice(-1000);
  return { selected, removed, rescueDone: raw?.rescueDone === true,
    main: selected.includes(raw?.main) ? raw.main : null,
    tab: selected.includes(raw?.tab) ? raw.tab : null };
}
function storageBaseHeaders() {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_")
    ? { apikey: key, "Content-Type": "application/json" }
    : { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  return { base, headers };
}
async function listStorageObjects(prefix) {
  const { base, headers } = storageBaseHeaders();
  const r = await lineFetch(`${base}/storage/v1/object/list/sticker-images`, {
    method: "POST", headers,
    body: JSON.stringify({ prefix, limit: 1000, sortBy: { column: "created_at", order: "asc" } }),
  });
  if (!r.ok) throw new Error(`storage list ${r.status}`);
  const rows = await r.json();
  return (rows || []).filter((f) => f.name?.endsWith(".png"))
    .map((f) => ({ path: prefix + f.name, name: f.name,
      created_at: f.created_at || f.updated_at || f.metadata?.lastModified || "" }))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))
      || a.path.localeCompare(b.path));
}
async function listStoragePaths(prefix) {
  return (await listStorageObjects(prefix)).map((o) => o.path);
}
// 逐檔驗證：true=存在、false=確認不存在(404)、null=驗證不明（fail-closed 保留）
async function verifyPackPathExists(path) {
  const { base, headers } = storageBaseHeaders();
  try {
    const r = await lineFetch(`${base}/storage/v1/object/sticker-images/${path}`,
      { method: "HEAD", headers }).catch(() => null);
    if (r?.ok) return true;
    if (r && (r.status === 404 || r.status === 400)) return false;
  } catch {}
  try {
    const [url] = await signStickerImages([path]);
    if (!url) return null; // 簽不到可能是暫時性，不當不存在
    const h = await lineFetch(url, { method: "HEAD" }).catch(() => null);
    if (h?.ok) return true;
    if (h && (h.status === 404 || h.status === 400)) return false;
    return null;
  } catch { return null; }
}
async function reconcilePack(db, userId, rawPack, st = null, opts = {}) {
  const original = normalizePack(rawPack);
  let pack = normalizePack(rawPack);
  const packPrefix = `${userId}/pack/`;
  let packObjects;
  try {
    packObjects = await listStorageObjects(packPrefix);
  } catch (e) {
    console.error(`[sticker] pack reconcile list failed prefix=${packPrefix} keep as-is`, e.message);
    return { pack, removed: 0, rescued: 0, verified: false };
  }
  const existing = new Set(packObjects.map((o) => o.path));
  // 舊版原圖路徑（不在 pack/）另外 list 其 prefix 核對
  const otherPrefixes = [...new Set(pack.selected
    .filter((x) => !x.startsWith(packPrefix))
    .map((x) => x.slice(0, x.lastIndexOf("/") + 1)))];
  for (const pfx of otherPrefixes) {
    try {
      for (const p of await listStoragePaths(pfx)) existing.add(p);
    } catch (e) {
      console.error(`[sticker] pack reconcile list failed prefix=${pfx} keep as-is`, e.message);
      return { pack, removed: 0, rescued: 0, verified: false };
    }
  }
  // list 沒看到的逐檔驗證：確認 404 才清，驗證不明保留（fail-closed）
  const missing = pack.selected.filter((x) => !existing.has(x));
  const verifiedMissing = [];
  let unverified = 0;
  for (const path of missing) {
    let v = await verifyPackPathExists(path);
    if (v === null) v = await verifyPackPathExists(path); // 重驗一次排除瞬斷
    if (v === true) existing.add(path);
    else if (v === false) verifiedMissing.push(path);
    else { unverified++; console.error(`[sticker] pack reconcile unverified keep path=${path} prefix=${packPrefix} list=${packObjects.length}`); }
  }
  if (pack.selected.length && verifiedMissing.length === pack.selected.length
      && !packObjects.length) {
    // kept=0 且 list 回空：即使逐檔驗不到也不整包清空存回（不可逆），
    // 保留原清單等下次開打包區再驗；圖檔若還在救援掃描會找回。
    console.error(`[sticker] pack reconcile fail-closed kept=0 removed=${verifiedMissing.length} prefix=${packPrefix} list=${packObjects.length} selected=${pack.selected.length}`);
    return { pack, removed: 0, rescued: 0, verified: false, failClosed: true };
  }
  let removed = 0;
  if (verifiedMissing.length) {
    removed = verifiedMissing.length;
    const gone = new Set(verifiedMissing);
    pack = normalizePack({ ...pack, selected: pack.selected.filter((x) => !gone.has(x)),
      main: pack.main, tab: pack.tab,
      removed: [...pack.removed, ...verifiedMissing] });
  }
  // tombstone 殘檔掃除：已移除但刪檔失敗殘留的 pack/ 複製份真刪，
  // 不留著等救援掃回來。available 扭蛋獎品來源圖保護不刪；查不到捐贈就跳過掃除。
  {
    const tombSet = new Set(pack.removed);
    const stale = packObjects.map((o) => o.path)
      .filter((p) => tombSet.has(p) && ownPackPath(userId, p));
    if (stale.length && typeof hardDeleteStickers === "function") {
      let donated = null;
      try {
        donated = new Set((await listMyDonations(db, userId))
          .filter((r) => r.status === "available").map((r) => r.source_path));
      } catch { donated = null; }
      if (donated) {
        const targets = stale.filter((p) => !donated.has(p));
        if (targets.length) {
          const goneFiles = await hardDeleteStickers(db, targets).catch(() => []);
          console.log(`[sticker] pack tombstone sweep prefix=${packPrefix} stale=${stale.length} deleted=${goneFiles.length}`);
        }
      }
    }
  }
  // 救援只做一次：selected 全空＋從未救援才掃 pack/ 找回；清單非空直接標記完成。
  let rescued = 0;
  if (opts.rescue !== false && !pack.rescueDone) {
    if (pack.selected.length && unverified === 0) {
      pack = normalizePack({ ...pack, rescueDone: true });
    } else {
      const tomb = new Set(pack.removed);
      const candidates = packObjects.map((o) => o.path)
        .filter((p) => !tomb.has(p) && ownPackPath(userId, p));
      const add = candidates.slice(0, 40);
      if (add.length) {
        rescued = add.length;
        pack = normalizePack({ ...pack, selected: add, rescueDone: true });
        console.log(`[sticker] pack rescue once prefix=${packPrefix} list=${packObjects.length} rescued=${rescued}`);
      }
    }
  }
  if (JSON.stringify(pack) !== JSON.stringify(original)) {
    const baseData = (st?.step === "pack" && !st?.data?.pack) ? {} : { ...(st?.data || {}) };
    const merged = await setState(db, userId, st?.step || "pack",
      { ...baseData, pack,
        batchPack: (baseData.batchPack || []).filter((x) => pack.selected.includes(x)) }, st)
      .catch((e) => { console.error("[sticker] pack reconcile save failed", e.message); return null; });
    if (merged?.pack) pack = normalizePack(merged.pack); // 以聯集合併後實際存入為準
    console.log(`[sticker] pack reconcile prefix=${packPrefix} list=${packObjects.length} kept=${pack.selected.length} removed=${removed} rescued=${rescued}`);
  }
  return { pack, removed, rescued, verified: unverified === 0, unverified };
}
// [pack-reconcile:end]

// ── 打包下載命名＋自動上架佇列（2026-12-30 洗歌定版：所有用戶開放）──
// 滿 40＋主圖標籤合法時按「打包下載」先命名（中文→英文→同意確認），
// 同意後優先進送審佇列依序送、約 5 天後可在貼圖小舖自行購買使用（預估）；拒絕只給 zip。
const SUBMIT_FLOW_TTL_MS = 30 * 60 * 1000;
const SUBMIT_AGREE_TEXTS = ["✅同意自動上架", "同意自動上架"];
const SUBMIT_DECLINE_TEXTS = ["❌先不要，只下載", "❌先不要只下載", "先不要，只下載", "先不要只下載", "只下載"];
const SUBMIT_EDIT_EN_TEXTS = ["✏️修改英文名", "修改英文名"];
function submitConfirmMessage(zhTitle, enTitle) {
  return { type: "text",
    text: `🚀 最後確認自動上架\n正式名稱：${zhTitle}／${enTitle}\n（英文名由 AI 翻譯代入，想改按「✏️ 修改英文名」）\n\n按下「✅ 同意自動上架」代表你同意：\n・由阿布吉以其 LINE Creators 帳號協助送審上架，上架帳號與收益歸阿布吉\n・照片為你本人或已取得使用同意\n・使用 AI 如實申報、最便宜價格 NT$42、審核通過自動開售\n・優先排入上架排程依序送審，約 5 天後可在貼圖小舖自行購買使用（預估，審核/退件時間不保證，退件會修正重送）\n・zip 照常可下載\n\n不想上架就按「❌ 先不要，只下載」。`,
    quickReply: { items: [
      { type: "action", action: { type: "message", label: "✅ 同意自動上架", text: "✅ 同意自動上架" } },
      { type: "action", action: { type: "message", label: "✏️ 修改英文名", text: "✏️ 修改英文名" } },
      { type: "action", action: { type: "message", label: "❌ 先不要，只下載", text: "❌ 先不要，只下載" } },
    ] } };
}
function submitEtaText(queuedAt) {
  const d = new Date(new Date(queuedAt).getTime() + 5 * 24 * 3600 * 1000);
  const s = d.toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric" });
  return `約 5 天後（${s} 前後）可在貼圖小舖自行購買使用（預估，審核/退件時間不保證，退件會修正重送）`;
}
async function submitZipInfo(userId, st, pack) {
  const cached = st?.data?.autoPack;
  if (cached?.url && cached?.path && Date.now() < (cached.expiresAt || 0)
      && JSON.stringify(cached.selected) === JSON.stringify(pack.selected)
      && cached.main === pack.main && cached.tab === pack.tab)
    return { url: cached.url, path: cached.path };
  return buildPackZipInfo(userId, pack.selected, pack.main, pack.tab);
}
async function clearSubmitFlow(db, userId, st) {
  const { submitNameFlow, ...rest } = st?.data || {};
  await setState(db, userId, st?.step || "idle", rest, st);
}

// 我的貼圖分享卡：打包完成/入列後附上，按鈕走 LIFF 整張卡分享給好友
async function myStickerShareCard(pack, zhTitle) {
  let img = "https://abuji-line-bot.netlify.app/promo-sticker/hero01.jpg";
  try { if (pack?.main) img = await signStickerImage(pack.main); } catch {}
  const title = zhTitle || "我的專屬貼圖";
  const liffUrl = "https://liff.line.me/2013509318-yPtBuG9o?img=" + encodeURIComponent(img) + "&title=" + encodeURIComponent(title);
  return {
    type: "flex",
    altText: `🎉 我做的貼圖「${title}」完成了，分享給好友看看！`,
    contents: {
      type: "bubble", size: "mega",
      hero: { type: "image", url: img, size: "full", aspectRatio: "1:1", aspectMode: "fit", backgroundColor: "#FFF3E0" },
      body: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "22px", backgroundColor: "#FFF7ED", contents: [
        { type: "text", text: "🎉 我的貼圖完成了！", weight: "bold", size: "xxl", color: "#1A1A1A", align: "center", wrap: true },
        { type: "text", text: `「${title}」`, weight: "bold", size: "lg", color: "#E65100", align: "center", wrap: true },
        { type: "text", text: "40 張專屬貼圖 · 一張照片 15 分鐘完成", size: "sm", color: "#8D6E63", align: "center", wrap: true },
        { type: "separator", margin: "md", color: "#FFD9B3" },
        { type: "text", text: "🚀 自動上架，約 5 天後貼圖小舖買得到我自己！", size: "sm", color: "#555555", align: "center", wrap: true, margin: "md" },
      ] },
      footer: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "16px", backgroundColor: "#FFF7ED", contents: [
        { type: "button", style: "primary", color: "#06C755", height: "md", action: { type: "uri", label: "📤 分享我的貼圖給好友", uri: liffUrl } },
      ] },
    },
  };
}

// 上架成功分享卡：審核通過後，帶貼圖小舖購買連結分享給好友
async function onSaleShareCard(pack, zhTitle, storeUrl) {
  let img = "https://abuji-line-bot.netlify.app/promo-sticker/hero01.jpg";
  try { if (pack?.main) img = await signStickerImage(pack.main); } catch {}
  const title = zhTitle || "我的專屬貼圖";
  const liffUrl = "https://liff.line.me/2013509318-yPtBuG9o?img=" + encodeURIComponent(img)
    + "&title=" + encodeURIComponent(title) + "&store=" + encodeURIComponent(storeUrl || "");
  return {
    type: "flex",
    altText: `🏆 我的貼圖「${title}」上架了！貼圖小舖買得到我自己！`,
    contents: {
      type: "bubble", size: "mega",
      hero: { type: "image", url: img, size: "full", aspectRatio: "1:1", aspectMode: "fit", backgroundColor: "#FFF3E0" },
      body: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "22px", backgroundColor: "#FFF7ED", contents: [
        { type: "text", text: "🏆 我的貼圖上架了！", weight: "bold", size: "xxl", color: "#1A1A1A", align: "center", wrap: true },
        { type: "text", text: `「${title}」`, weight: "bold", size: "lg", color: "#E65100", align: "center", wrap: true },
        { type: "text", text: "40 張專屬貼圖 · 貼圖小舖正式開賣", size: "sm", color: "#8D6E63", align: "center", wrap: true },
        { type: "separator", margin: "md", color: "#FFD9B3" },
        { type: "text", text: "📸 一張照片 15 分鐘，換你也上架！", size: "sm", color: "#555555", align: "center", wrap: true, margin: "md" },
      ] },
      footer: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "16px", backgroundColor: "#FFF7ED", contents: [
        ...(storeUrl ? [{ type: "button", style: "primary", color: "#E65100", height: "md", action: { type: "uri", label: "🛒 去貼圖小舖買", uri: storeUrl } }] : []),
        { type: "button", style: "primary", color: "#06C755", height: "md", action: { type: "uri", label: "📤 分享上架喜訊給好友", uri: liffUrl } },
      ] },
    },
  };
}


// 功能亮點分享卡：查到好結果的當下適時出現，整張廣告圖卡分享給好友
const FEATURE_SHARE = {
  stock: { img: "hero-stock.jpg", title: "📈 台股優選 10 檔，每天幫你挑好", sub: "法人動向 · 評分判讀 · 追蹤效益",
    body: "台灣電子股每天優選 10 檔，前 2 名金色標示，簡卡看關鍵、詳細看判讀新聞，還能追蹤效益。（非投資建議）", shareTitle: "台股優選10檔每天幫你挑好" },
  foreclosure: { img: "hero-foreclosure.jpg", title: "🏠 法拍屋撿便宜，底價坪數一次看", sub: "依縣市查預計開拍 · 公告直連",
    body: "傳位置依縣市回預計開拍 10 間，底價、坪數、坪單價大字看清，司法院公告一鍵直連！", shareTitle: "法拍屋撿便宜底價坪數一次看" },
  movie: { img: "hero-movie.jpg", title: "🎬 電影情報站，票房排行馬上看", sub: "附近影院 · 售票連結一次給",
    body: "累計票房 TOP10＋附近 10 間影院距離大字，售票連結直接點，看電影不用查半天！", shareTitle: "電影情報站票房排行馬上看" },
};
function featureShareCard(key) {
  const f = FEATURE_SHARE[key];
  const imgUrl = f.img ? "https://abuji-line-bot.netlify.app/promo-sticker/" + f.img : null;
  const liffUrl = "https://liff.line.me/2013509318-yPtBuG9o?"
    + (imgUrl ? "img=" + encodeURIComponent(imgUrl) + "&" : "")
    + "title=" + encodeURIComponent(f.shareTitle)
    + "&body=" + encodeURIComponent(f.title + "\n" + f.sub + "\n" + f.body);
  return { type: "flex", altText: f.title + "，分享給好友",
    contents: { type: "bubble", size: "mega",
      ...(imgUrl ? { hero: { type: "image", url: imgUrl, size: "full", aspectRatio: "1200:630", aspectMode: "cover" } } : {}),
      body: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "16px", backgroundColor: "#FFF7ED", contents: [
        { type: "text", text: "💡 這麼好用，分享給好友一起用！", weight: "bold", size: "sm", color: "#E65100", align: "center", wrap: true },
      ] },
      footer: { type: "box", layout: "vertical", paddingAll: "12px", backgroundColor: "#FFF7ED", contents: [
        { type: "button", style: "primary", color: "#06C755", height: "sm", action: { type: "uri", label: "📤 分享給好友", uri: liffUrl } },
      ] } } };
}

// 生活助手結果分享卡：把查詢結果整張卡傳給家人朋友
function lifeShareCard(title, bodyText) {
  const liffUrl = "https://liff.line.me/2013509318-yPtBuG9o?title=" + encodeURIComponent(title)
    + "&body=" + encodeURIComponent(String(bodyText).slice(0, 600));
  return {
    type: "flex",
    altText: title + "，分享給家人朋友",
    contents: {
      type: "bubble", size: "mega",
      body: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "22px", backgroundColor: "#FFF7ED", contents: [
        { type: "text", text: title, weight: "bold", size: "lg", color: "#1A1A1A", wrap: true },
        { type: "text", text: String(bodyText).slice(0, 400), size: "sm", color: "#555555", wrap: true },
        { type: "separator", margin: "md", color: "#FFD9B3" },
        { type: "text", text: "👇 傳給家人朋友，一起參考", size: "xs", color: "#8D6E63", align: "center", margin: "md" },
      ] },
      footer: { type: "box", layout: "vertical", paddingAll: "16px", backgroundColor: "#FFF7ED", contents: [
        { type: "button", style: "primary", color: "#06C755", height: "md", action: { type: "uri", label: "📤 分享給家人朋友", uri: liffUrl } },
      ] },
    },
  };
}
// 「打包下載」滿 40 合法時入口：已入列回狀態＋zip；未入列進命名流程
async function handlePackDownload(replyToken, userId, st, pack) {
  const db = getClient();
  const hash = await packHashOf(pack.selected, pack.main, pack.tab);
  const queued = st?.data?.submitQueue?.[hash];
  if (queued) {
    let url = null;
    if (queued.zipPath) url = await signStickerImage(queued.zipPath).catch(() => null);
    if (!url) url = (await submitZipInfo(userId, st, pack)).url;
    const dateStr = new Date(queued.queuedAt).toLocaleDateString("zh-TW",
      { timeZone: "Asia/Taipei", month: "numeric", day: "numeric" });
    const record = queued.file ? await readSubmitQueueRecord(queued.file).catch(() => null) : null;
    if (record?.status === "approved") {
      await replyMessages(replyToken, [
        { type: "text", text: `🏆 恭喜！「${queued.zhTitle}」審核通過、正式上架了！\n${record.storeUrl ? `貼圖小舖：${record.storeUrl}\n` : ""}\n下載 zip（7 天有效）：${url}` },
        await onSaleShareCard(pack, queued.zhTitle, record.storeUrl),
      ], "sticker");
      return;
    }
    const statusText = record?.status === "submitted"
      ? `📨 已送審，LINE 審核中。${submitEtaText(queued.queuedAt)}，通過後再打「打包下載」就看得到上架卡。`
      : record?.status === "rejected"
        ? "📝 這組被退回了，阿布吉會修正後重新送審，不用你處理。"
        : `🚀 已優先排入自動上架佇列，${submitEtaText(queued.queuedAt)}。`;
    await replyMessages(replyToken, [
      { type: "text", text: `${statusText}\n正式名稱：${queued.zhTitle}／${queued.enTitle}\n排入日期：${dateStr}\n\n下載 zip（7 天有效）：${url}` },
      await myStickerShareCard(pack, queued.zhTitle),
    ], "sticker");
    return;
  }
  const now = Date.now();
  await setState(db, userId, st?.step || "idle",
    { ...(st?.data || {}), pack,
      submitNameFlow: { stage: "zh", packHash: hash, selected: pack.selected,
        main: pack.main, tab: pack.tab, createdAt: now, expiresAt: now + SUBMIT_FLOW_TTL_MS } }, st);
  await reply(replyToken,
    "🎉 40 張都齊了！上架前先幫這組取正式名稱，阿布吉會優先排入上架排程、依序自動送審，你不用自己上架。\n\n請輸入中文正式名稱（1–40 字，例：阿布吉日常），英文名稱我會用 AI 自動翻譯代入，你確認時可修改。\n（不想上架打「取消」，zip 之後打「打包下載」再取）", false);
}
// 命名流程文字處理；回 true 表示已處理。選單指令/取消在更前面已清流程，不進這裡。
async function handleSubmitNameText(replyToken, userId, rawText, originalText, cachedState, context) {
  const flow = cachedState?.data?.submitNameFlow;
  if (!flow) return false;
  const db = getClient();
  const st = await getState(db, userId);
  const cur = st?.data?.submitNameFlow;
  if (!cur) return false;
  if (!cur.expiresAt || Date.now() > cur.expiresAt) {
    await clearSubmitFlow(db, userId, st).catch(() => {});
    await reply(replyToken, "⏰ 命名流程已過期（30 分鐘），這組沒有排入上架。請重新打「打包下載」再命名一次。", "sticker");
    return true;
  }
  // pack 已變（順序/主圖/標籤不同）不入列，重新開始
  const { pack } = await reconcilePack(db, userId,
    st?.data?.pack || { selected: [], main: null, tab: null }, st, { rescue: false });
  const curHash = pack.selected.length === 40 && pack.main && pack.tab
    ? await packHashOf(pack.selected, pack.main, pack.tab) : null;
  if (curHash !== cur.packHash) {
    await clearSubmitFlow(db, userId, st).catch(() => {});
    await reply(replyToken, "📦 打包區內容已變更，這組沒有排入上架。確認 40 張與主圖標籤後，請重新打「打包下載」命名。", "sticker");
    return true;
  }
  if (cur.stage === "zh") {
    const zh = validateZhTitle(originalText);
    if (!zh) {
      await reply(replyToken, "✏️ 中文名稱要 1–40 字、不能是選單指令或網址喔。請重新輸入中文正式名稱（例：阿布吉日常），或打「取消」：", false);
      return true;
    }
    const enAi = cleanEnTitleCandidate(await translateStickerTitle(zh).catch(() => null));
    if (!enAi) {
      await setState(db, userId, st?.step || "idle",
        { ...(st?.data || {}), submitNameFlow: { ...cur, stage: "en", zhTitle: zh } }, st);
      await reply(replyToken,
        `中文名稱「${zh}」收到 ✅\nAI 翻譯英文名這次沒成功，請你自己補英文正式名稱（1–40 字，英文字母/數字/空格，例：Abuji Daily）：`, false);
      return true;
    }
    await setState(db, userId, st?.step || "idle",
      { ...(st?.data || {}), submitNameFlow: { ...cur, stage: "confirm", zhTitle: zh, enTitle: enAi } }, st);
    await replyMessages(replyToken, [submitConfirmMessage(zh, enAi)], false);
    return true;
  }
  if (cur.stage === "en") {
    const en = validateEnTitle(originalText);
    if (!en) {
      await reply(replyToken, "✏️ 英文名稱要 1–40 字、只能英文字母數字空格與 ' - & . 且要含字母喔。請重新輸入英文正式名稱（例：Abuji Daily），或打「取消」：", false);
      return true;
    }
    await setState(db, userId, st?.step || "idle",
      { ...(st?.data || {}), submitNameFlow: { ...cur, stage: "confirm", enTitle: en } }, st);
    await replyMessages(replyToken, [submitConfirmMessage(cur.zhTitle, en)], false);
    return true;
  }
  if (cur.stage === "confirm") {
    if (SUBMIT_EDIT_EN_TEXTS.includes(rawText)) {
      await setState(db, userId, st?.step || "idle",
        { ...(st?.data || {}), submitNameFlow: { ...cur, stage: "en" } }, st);
      await reply(replyToken,
        `✏️ 目前英文名「${cur.enTitle}」，請輸入新的英文正式名稱（1–40 字，英文字母/數字/空格與 ' - & .）：`, false);
      return true;
    }
    if (SUBMIT_DECLINE_TEXTS.includes(rawText)) {
      await clearSubmitFlow(db, userId, st).catch(() => {});
      try {
        const { url } = await submitZipInfo(userId, st, pack);
        await replyMessages(replyToken, [
          { type: "text", text: `📦 好，這組先不上架。下載 zip（7 天有效）：${url}\n\n之後想自動上架，再打「打包下載」命名同意即可，阿布吉會優先排入上架排程。` },
          await myStickerShareCard(pack, cur.zhTitle),
        ], "sticker");
      } catch (err) {
        console.error("pack failed", err.message);
        await reply(replyToken, "📦 打包失敗，請稍後再打「打包下載」試一次。", "sticker");
      }
      return true;
    }
    if (!SUBMIT_AGREE_TEXTS.includes(rawText)) {
      await replyMessages(replyToken, [submitConfirmMessage(cur.zhTitle, cur.enTitle)], false);
      return true;
    }
    // 同意：重送/連點先查已入列紀錄，不重複入列
    const already = st?.data?.submitQueue?.[cur.packHash];
    if (already) {
      await clearSubmitFlow(db, userId, st).catch(() => {});
      await handlePackDownload(replyToken, userId, { ...st, data: { ...(st?.data || {}), submitNameFlow: undefined } }, pack);
      return true;
    }
    let zip;
    try { zip = await submitZipInfo(userId, st, pack); }
    catch (err) {
      console.error("pack failed", err.message);
      await reply(replyToken, "📦 打包失敗，這組還沒排入上架。請再按一次「✅ 同意自動上架」重試，或打「取消」。", "sticker");
      return true;
    }
    const queuedAt = new Date().toISOString();
    const record = { zhTitle: cur.zhTitle, enTitle: cur.enTitle, lineUserId: userId,
      selected: pack.selected, main: pack.main, tab: pack.tab, zipPath: zip.path,
      queuedAt, status: "queued", priority: "pack40-auto", priceTwd: 42, aiDeclared: true };
    const fileName = submitQueueFileName(cur.createdAt, cur.packHash);
    try {
      await writeSubmitQueue(record, fileName);
    } catch (err) {
      console.error("submit queue write failed", err.message);
      await clearSubmitFlow(db, userId, st).catch(() => {});
      await reply(replyToken,
        `📦 zip 已打包好，但上架佇列寫入失敗，這組還沒有排入上架。\n下載 zip（7 天有效）：${zip.url}\n\n請稍後再打「打包下載」重新命名排上架。`, "sticker");
      return true;
    }
    const prevQueue = st?.data?.submitQueue || {};
    const entries = Object.entries({ ...prevQueue,
      [cur.packHash]: { zhTitle: cur.zhTitle, enTitle: cur.enTitle, queuedAt, file: fileName, zipPath: zip.path } })
      .sort((a, b) => String(a[1].queuedAt).localeCompare(String(b[1].queuedAt))).slice(-20);
    const { submitNameFlow, ...rest } = st?.data || {};
    await setState(db, userId, st?.step || "idle",
      { ...rest, submitQueue: Object.fromEntries(entries) }, st);
    const notify = notifyPabblySubmit(record).catch(() => false);
    if (context && typeof context.waitUntil === "function") context.waitUntil(notify);
    await replyMessages(replyToken, [
      { type: "text", text: `🚀 已優先排入自動上架佇列！\n正式名稱：${cur.zhTitle}／${cur.enTitle}\n阿布吉會依序自動送審，你不用自己上架，${submitEtaText(queuedAt)}。\n\n下載 zip（7 天有效）：${zip.url}` },
      await myStickerShareCard(pack, cur.zhTitle),
    ], "sticker");
    return true;
  }
  return false;
}

// 打包輕量回應：移除/排序後只回確認+數量+Quick Reply，不重送整列 Flex、不重簽全部圖。
// 舊預覽卡還在聊天裡，移除鈕帶 path、排序鈕帶 path，可直接連續點下一張。
async function replyPackLight(replyToken, pack, text) {
  const n = pack.selected.length;
  const bar = "🟩".repeat(Math.round(n / 4)) + "⬜".repeat(10 - Math.round(n / 4));
  const full = n >= 40;
  const nextLabel = !pack.main ? "➡️ 下一步：選主圖" : !pack.tab ? "➡️ 下一步：選標籤" : "➡️ 下一步：打包下載";
  await replyMessages(replyToken, [{ type: "text",
    text: `${text} 📦 ${n}/40 ${bar}` + (full ? ` 已滿，點「${nextLabel}」。` : ""),
    quickReply: { items: [
      ...(full ? [pb(nextLabel, "sticker:packnext")] : []),
      ...(n ? [pb("🗑️ 批次移除","sticker:packbatchmode")] : []),
      { type: "action", action: { type: "message", label: "📦 查看打包預覽", text: "打包區" } },
      ...quickReplyItems("sticker").filter((q) => q.action.label !== "📦 打包區"),
    ] } }], false);
}
async function handlePackPreview(replyToken, userId, stage = null, packOverride = null, batch = false) {
  const dbPack = getClient();
  const stPack = await getState(dbPack, userId);
  const rawPack = packOverride || stPack?.data?.pack
    || (stPack?.step === "pack" ? stPack.data : { selected: [], main: null, tab: null });
  const { pack, removed: packRemoved, rescued: packRescued } = await reconcilePack(dbPack, userId, rawPack, stPack);
  if (stage && pack.selected.length !== 40) stage = null; // 校正後不是剛好 40，不進選主圖/標籤
  if (stage === "tab" && !(pack.main && pack.selected.includes(pack.main))) stage = "main";
  const packBatchSel = batch
    ? (stPack?.data?.batchPack || []).filter((x) => pack.selected.includes(x)) : [];
  if (!pack.selected.length) {
    await reply(replyToken, "📦 打包區還是空的。在「🖼️ 我的貼圖」按「✅ 入選」，貼圖就會搬進打包區，集中滿 40 張再下載。", "sticker");
    return;
  }
  let signed = await signStickerImages(pack.selected);
  // 簽連結偶爾失敗不代表圖不見了，絕不自動從打包清單扣除；只重簽失敗的那幾張，不全部重簽
  const missing = pack.selected.filter((_, i) => !signed[i]);
  if (missing.length) {
    const retry = await signStickerImages(missing);
    let k = 0;
    signed = signed.map((u) => u || retry[k++]);
  }
  const bubbles = [];
  for (let i = 0; i < pack.selected.length; i++) {
    const path = pack.selected[i];
    const url = signed[i];
    if (!url) continue;
    const tags = [path === pack.main ? "⭐主圖" : "", path === pack.tab ? "🏷️標籤" : ""].filter(Boolean).join(" ");
    bubbles.push({ type: "bubble", size: "kilo", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
      hero: { type: "image", url, size: "full", aspectRatio: "1:1", aspectMode: "fit",
        backgroundColor: "#FFF3E0", action: { type: "uri", label: "看大圖", uri: url } },
      body: { type: "box", layout: "vertical", contents: [
        { type: "text", text: `已選 ${bubbles.length + 1}${tags ? " " + tags : ""}`, weight: "bold", size: "md" } ]},
      footer: { type: "box", layout: "vertical", spacing: "sm", contents: [
        ...(stage || batch ? [] : [{ type: "box", layout: "horizontal", spacing: "sm", contents: [
          { type: "button", style: "secondary", height: "sm", flex: 1,
            action: { type: "postback", label: "⬅️ 左移", data: `sticker:packmove:${encodeURIComponent(path)}:-1` } },
          { type: "button", style: "secondary", height: "sm", flex: 1,
            action: { type: "postback", label: "右移 ➡️", data: `sticker:packmove:${encodeURIComponent(path)}:1` } },
        ]}]),
        batch
          ? { type: "button", style: packBatchSel.includes(path) ? "primary" : "secondary", height: "sm", flex: 1,
              action: { type: "postback", label: packBatchSel.includes(path) ? "✅ 已勾選(再點取消)" : "☑️ 勾選移除", data: `sticker:packbatchtoggle:${encodeURIComponent(path)}` } }
          : stage === "main"
          ? { type: "button", style: "primary", height: "sm", flex: 1,
              action: { type: "postback", label: "⭐ 選這張主圖", data: `sticker:main:${encodeURIComponent(path)}`, displayText: "這張當主圖" } }
          : stage === "tab"
          ? { type: "button", style: "primary", height: "sm", flex: 1,
              action: { type: "postback", label: "🏷️ 選這張標籤", data: `sticker:tab:${encodeURIComponent(path)}`, displayText: "這張當標籤圖" } }
          : { type: "button", style: "secondary", height: "sm", flex: 1,
              action: { type: "postback", label: "❌ 移除", data: `sticker:packremove:${encodeURIComponent(path)}` } },
      ]},
    });
  }
  if (!bubbles.length) { // 圖都在 Storage 卻簽不到連結：明示讀取失敗，不顯示假數量
    await reply(replyToken, "📦 打包區讀取失敗，請稍後再點一次「📦 打包區」。", "sticker");
    return;
  }
  const carousels = [];
  for (let i = 0; i < bubbles.length; i += 12)
    carousels.push({ type: "flex", altText: "打包預覽",
      contents: { type: "carousel", contents: bubbles.slice(i, i + 12) } });
  const full = pack.selected.length >= 40;
  const nextLabel = !pack.main ? "➡️ 下一步：選主圖" : !pack.tab ? "➡️ 下一步：選標籤" : "➡️ 下一步：打包下載";
  const msgs = [
    { type: "text",
      text: batch ? `🗑️ 批次移除模式：左右滑勾選不要的（已勾 ${packBatchSel.length} 張），勾完點下方「移除已勾選」，一次清掉。勾選不會跳訊息，安心連續勾。`
        : stage === "main" ? "📦 已滿 40 張！第一步：左右滑，選一張當主圖（商店主視覺 240×240）。"
        : stage === "tab" ? "⭐ 主圖確定！第二步：選一張當標籤圖（聊天室標籤 96×74）。"
        : `📦 打包預覽：已選 ${pack.selected.length}/40 張。${packRescued ? `（找回 ${packRescued} 張之前入選的）` : ""}${packRemoved ? `（已清掉 ${packRemoved} 張不存在的殘留）` : ""}左右滑確認，⬅️➡️ 調順序，不喜歡按「❌ 移除」。` +
          (full ? `已滿 40 張！點下方「${nextLabel}」進到下個階段。` : `還差 ${40 - pack.selected.length} 張。`) },
    ...carousels.slice(0, 4),
  ];
  if (batch) {
    msgs[msgs.length - 1] = { ...msgs[msgs.length - 1], quickReply: batchPackQR(packBatchSel.length) };
    await replyMessages(replyToken, msgs, false);
  } else if (full && !stage) {
    // 滿 40 明確下一步按鈕放 Quick Reply 第一顆，不用打字
    msgs[msgs.length - 1] = { ...msgs[msgs.length - 1], quickReply: { items: [
      { type: "action", action: { type: "postback", label: nextLabel, data: "sticker:packnext", displayText: nextLabel } },
      ...quickReplyItems("sticker"),
    ] } };
    await replyMessages(replyToken, msgs, false);
  } else {
    if (!stage) msgs[msgs.length-1] = { ...msgs[msgs.length-1], quickReply: { items: [pb("🗑️ 批次移除","sticker:packbatchmode"), ...quickReplyItems("sticker")] } };
    await replyMessages(replyToken, msgs, stage ? "sticker" : false);
  }
}


const GALLERY_LIFF = "https://liff.line.me/2013509318-ynjCkEaQ";
function galleryCard() {
  return { type: "flex", altText: "🖼️ 開貼圖畫廊，一頁選滿 40 張",
    contents: { type: "bubble", size: "mega",
      styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
      body: { type: "box", layout: "vertical", spacing: "sm", contents: [
        { type: "text", text: "🖼️ 貼圖畫廊", weight: "bold", size: "xl", color: "#1A1A1A" },
        { type: "text", text: "一頁看全部，點選入選、即時計數，湊滿 40 張選主圖標籤直接打包", size: "sm", color: "#666666", wrap: true } ] },
      footer: { type: "box", layout: "vertical", contents: [
        { type: "button", style: "primary", color: "#06C755", height: "md",
          action: { type: "uri", label: "🖼️ 開畫廊選貼圖", uri: GALLERY_LIFF } } ] } } };
}
async function handleMyStickers(replyToken, userId, batch = false) {
  try {
    const db = getClient();
    const stMine = await getState(db, userId);
    if (stMine?.data?.trash?.length) { await cleanLegacyTrash(db, userId, stMine.data);
      await setState(db, userId, stMine.step || "idle", { ...stMine.data, trash: [], lastTrashBatch: [], __trashReplace: true }, stMine).catch(()=>{}); }
    const trashPaths = new Set();
    const batchSel = batch ? (stMine?.data?.batchDel || []) : [];
    const sets = await db.select("sticker_sets",
      `line_user_id=eq.${encodeURIComponent(userId)}&select=id,status,prompt,created_at&order=created_at.desc&limit=1000`);
    if (!sets?.length) {
      await reply(replyToken, "🖼️ 你還沒有生成過貼圖，點「🎨 做貼圖」做第一組吧！", "sticker");
      return;
    }
    if ((sets[0].status === "pending" || sets[0].status === "generating") && !sets.some((x) => x.status === "done")) {
      const ageMs = Date.now() - new Date(sets[0].created_at).getTime();
      const apMine = stMine?.data?.autoPackProgress;
      if (String(sets[0].prompt || "").startsWith("【一次打包40】") && apMine?.stage === "generating" && ageMs <= 15 * 60 * 1000) {
        await reply(replyToken, `📦 一次打包輸出進行中：第 ${apMine.batch || 1}/4 批，已完成 ${apMine.done || 0}/40 張。完成後點「打包下載」取得 zip。`, "sticker");
      } else if (ageMs > 15 * 60 * 1000) {
        await reply(replyToken, "🎨 上次貼圖生成逾時了，請點「🎨 做貼圖」再試一次。", "sticker");
      } else {
        await reply(replyToken, "🎨 貼圖還在生成中，約 1 分鐘後再點「🖼️ 我的貼圖」取得。", "sticker");
      }
      return;
    }
    if (sets[0].status === "failed" && !sets.some((x) => x.status === "done")) {
      if (lastGenFresh(stMine?.data?.lastGen)) {
        await replyMessages(replyToken, [{ type: "text",
          text: "🎨 上次貼圖生成失敗了，你的選擇還在，點下面用原選擇再生成一次：",
          quickReply: { items: [
            { type: "action", action: { type: "postback", label: "🔁 用原選擇重生", data: "sticker:regen", displayText: "用原選擇重生" } },
            ...quickReplyItems("sticker") ] } }], false);
      } else await reply(replyToken, "🎨 上次貼圖生成失敗，請點「🎨 做貼圖」再試一次。", "sticker");
      return;
    }
    // 呈現所有做過的貼圖（最新在前），不只最近一組
    const doneSets = sets.filter((x) => x.status === "done");
    const promptBySet = Object.fromEntries(doneSets.map((x) => [x.id, x.prompt || ""]));
    const [allImgs, donatedPaths] = await Promise.all([
      doneSets.length ? db.select("sticker_images",
        `set_id=in.(${doneSets.map((x) => x.id).join(",")})&select=set_id,storage_path&order=created_at.desc&limit=1000`) : Promise.resolve([]),
      listMyDonations(db, userId)
        .then((rows) => new Set(rows.filter((r) => r.status === "available").map((r) => r.source_path)))
        .catch(() => new Set()),
    ]);
    const totalImgs = (allImgs || []).length;
    // 上限 12 張（洗歌 2026-12-22）：只呈現最新一組，舊未入選在新組完成時已被取代清理
    const shownImgs = (allImgs || []).slice(0, 12);
    const signedUrls = await signStickerImages(shownImgs.map((im) => im.storage_path));
    const urls = shownImgs.map((im, i) => signedUrls[i]
      ? { url: signedUrls[i], prompt: promptBySet[im.set_id] || "", path: im.storage_path, setId: im.set_id }
      : null).filter(Boolean);
    // DB 是唯一清單來源。刪空後絕不掃 Storage 撈圖，否則舊版軟刪除留下的
    // 孤兒檔會冒回來（掃描舊版只回 2 張，正是「刪完又出現2張」）。
    // DB 空了就順手真刪孤兒檔，刪完真的空；生成中的組不碰，避免刪到上傳中檔案。
    if (!totalImgs && !sets.some((x) => (x.status === "pending" || x.status === "generating")
        && Date.now() - new Date(x.created_at).getTime() < 15 * 60 * 1000)) {
      try {
        const inPack = new Set(stMine?.data?.pack?.selected || []);
        const orphans = (await scanStickerStorage(userId))
          .filter((pp) => ownStickerPath(userId, pp) && !inPack.has(pp) && !donatedPaths.has(pp));
        if (orphans.length) {
          const gone = await hardDeleteStickers(db, orphans);
          console.log(`[sticker] orphan cleanup deleted=${gone.length}/${orphans.length}`);
        }
      } catch (e) { console.error("[sticker] orphan cleanup failed", e.message); }
    }
    if (!urls.length) {
      await reply(replyToken, totalImgs
        ? "🙏 阿布吉目前用量額度爆了（Supabase 免費額度用完），部分功能暫停中。我們正在處理，恢復後就能正常使用，謝謝你的耐心！"
        : "🖼️ 我的貼圖目前是空的（0 張）。點下方「🎨 做貼圖」做第一組吧！", "sticker");
      return;
    }
    const bubbles = urls.slice(0, 12).map(({ url: u, prompt, path }, i) => ({
      type: "bubble", size: "kilo", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
      hero: { type: "image", url: u, size: "full", aspectRatio: "1:1", aspectMode: "fit",
        backgroundColor: "#FFF3E0", action: { type: "uri", label: "看大圖", uri: u } },
      body: { type: "box", layout: "vertical", contents: [
        { type: "text", text: `貼圖 ${i + 1}`, weight: "bold", size: "md" },
        // 不顯示 prompt 描述（洗歌 2026-12-22：對用戶沒意義）；prompt 仍用於真人擋捐判斷
        ...(isPhotoPrompt(prompt) ? [{ type: "text", text: "📸 真人照片貼圖不可捐扭蛋", size: "xs", color: "#CC6600", wrap: true }]
          : !String(prompt || "").trim() ? [{ type: "text", text: "🎁 無法確認來源，不可捐扭蛋", size: "xs", color: "#CC6600", wrap: true }] : []),
        ...(path && donatedPaths.has(path) ? [{ type: "text", text: "🎁 已捐出當扭蛋獎品", size: "xs", color: "#009944", wrap: true }] : []),
      ]},
      footer: { type: "box", layout: "vertical", spacing: "sm", contents: (() => {
        const btns = path ? (batch ? [
          { label: batchSel.includes(path) ? "✅ 已勾選(再點取消)" : "☑️ 勾選刪除", data: `sticker:batchtoggle:${encodeURIComponent(path)}` },
        ] : [
          { label: "✅ 入選", data: `sticker:packpick:${encodeURIComponent(path)}` }, // 無 displayText：不產生用戶泡泡，可在同一列連續入選不跳底
          { label: "🗑️ 剔除", data: `sticker:delete:${encodeURIComponent(path)}` },
          ...(!isPhotoPrompt(prompt) && String(prompt || "").trim() && !donatedPaths.has(path)
            ? [{ label: "🎁 捐扭蛋獎品", data: `gacha:donate:${encodeURIComponent(path)}`, text: "捐出當扭蛋獎品" }] : []),
        ]) : [];
        const rows = [];
        for (let j = 0; j < btns.length; j += 2) {
          rows.push({ type: "box", layout: "horizontal", spacing: "sm",
            contents: btns.slice(j, j + 2).map((b) => ({ type: "button", style: "secondary",
              height: "sm", flex: 1,
              action: { type: "postback", label: b.label, data: b.data, ...(b.text ? { displayText: b.text } : {}) } })) });
        }
        return rows;
      })() },
    }));
    // Flex 輪播單則上限 12 張，超過就拆成多則輪播（reply 上限 5 則，含文字最多 4 輪播）
    const carousels = [];
    for (let i = 0; i < bubbles.length; i += 12) {
      carousels.push({ type: "flex", altText: "我的貼圖",
        contents: { type: "carousel", contents: bubbles.slice(i, i + 12) } });
    }
    const packCount = (stMine?.data?.pack?.selected || []).length;
    const latestNote = sets[0].status === "failed"
      ? "⚠️ 你最新一組生成失敗了，下面是之前完成的。打「重生貼圖」可用原選擇再生成一次。\n"
      : (sets[0].status === "generating" || sets[0].status === "pending")
        ? "🎨 你最新一組還在生成中，下面是之前完成的，約 1 分鐘後再點「🖼️ 我的貼圖」。\n" : "";
    // 已有 LIFF 畫廊，Flex 輪播段刪除（洗歌 2027-01-01）：只給畫廊入口
    if (batch) {
      await replyMessages(replyToken, [
        { type: "text", text: `🗑️ 批次刪除模式：左右滑勾選不要的（已勾 ${batchSel.length} 張），勾完點下方「刪除已勾選」確認後一次真刪、無法復原。` },
        ...carousels.map((c, i) => i === carousels.length - 1
          ? { ...c, quickReply: batchDelQR(batchSel.length) } : c),
      ]);
    } else {
      await replyMessages(replyToken, [
        { type: "text", text: `${latestNote}🖼️ 最新一組共 ${bubbles.length} 張，打包區已選 ${packCount} 張。點下面開畫廊，一頁選滿 40 張打包上架。` },
        { ...galleryCard(), quickReply: { items: [
          { type: "action", action: { type: "message", label: "📦 打包下載", text: "打包下載" } },
          ...quickReplyItems("sticker") ] } },
      ]);
    }
  } catch (err) {
    console.error("my stickers failed", err.message);
    await reply(replyToken, "🙏 阿布吉目前用量額度爆了（Supabase 免費額度用完），部分功能暫停中。我們正在處理，恢復後就能正常使用，謝謝你的耐心！", "sticker").catch(() => {});
  }
}


// ── 扭蛋機 ──
const donorLabelCache = new Map(); // 暱稱不常變，捐贈時不要每次打 LINE profile
async function gachaDonorLabel(userId) {
  const hit = donorLabelCache.get(userId);
  if (hit && Date.now() - hit.at < 3600000) return hit.label;
  try {
    const res = await lineFetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`,
      { headers: { Authorization: `Bearer ${TOKEN}` } }, 5000);
    if (res.ok) { const p = await res.json(); if (p.displayName) {
      const label = String(p.displayName).slice(0, 20);
      donorLabelCache.set(userId, { at: Date.now(), label });
      if (donorLabelCache.size > 200) donorLabelCache.delete(donorLabelCache.keys().next().value);
      return label;
    } }
  } catch {}
  return "阿布吉朋友";
}
function gachaCard(url, title, sub, buttons) {
  return { type: "bubble", size: "kilo",
    hero: { type: "image", url, size: "full", aspectRatio: "1:1", aspectMode: "fit",
      backgroundColor: "#FFF3E0", action: { type: "uri", label: "看大圖", uri: url } },
    body: { type: "box", layout: "vertical", backgroundColor: "#FFF7ED", contents: [
      { type: "text", text: title, weight: "bold", size: "md", color: "#1A1A1A", wrap: true },
      { type: "text", text: sub || " ", size: "xs", color: "#8D6E63", wrap: true } ] },
    footer: { type: "box", layout: "vertical", spacing: "sm", backgroundColor: "#FFF7ED", contents: buttons.map((b) => ({
      type: "button", style: b.primary ? "primary" : "secondary", height: "sm",
      ...(b.primary ? { color: "#06C755" } : {}),
      action: b.uri ? { type: "uri", label: b.label, uri: b.uri }
        : { type: "postback", label: b.label, data: b.data, ...(b.text ? { displayText: b.text } : {}) } })) } };
}
async function handleGachaHome(replyToken, userId) {
  try {
    const db = getClient();
    const [settings, pool, mine, collection, donated] = await Promise.all([
      getGachaSettings(db), listAvailablePrizes(db), listMyDonations(db, userId),
      listMyCollection(db, userId), hasDonated(db, userId)]);
    const activeMine = mine.filter((x) => x.status === "available");
    const limit = drawLimit(donated);
    const [used, mineUrls] = await Promise.all([
      settings.is_open ? countDraws(db, settings.event_id, userId) : Promise.resolve(0),
      activeMine.length ? signStickerImages(activeMine.map((x) => x.storage_path)) : Promise.resolve([]),
    ]);
    const head = settings.is_open
      ? `🎰 扭蛋活動開放中！獎品池 ${pool.length} 張，你這場可抽 ${limit} 次（已抽 ${used} 次${donated ? "，含捐贈者多送 1 次" : ""}）。`
      : `🎰 扭蛋機獎品募集中（池裡 ${pool.length} 張），活動不定期開放，開放時每人可抽 3 次、捐過獎品多送 1 次。`;
    const text = `${head}\n\n🎁 你已捐 ${activeMine.length}/${GACHA_MAX_DONATE} 張（在「🖼️ 我的貼圖」按「🎁 捐扭蛋獎品」，真人照片貼圖不可捐）\n🏆 我的收藏 ${collection.length} 張（抽到的可入選打包上架）`;
    const items = [
      ...(settings.is_open ? [{ type: "action", action: { type: "postback", label: "🎰 抽扭蛋", data: "gacha:draw", displayText: "抽扭蛋" } }] : []),
      { type: "action", action: { type: "message", label: "🏆 我的收藏", text: "我的收藏" } },
      { type: "action", action: { type: "message", label: "🖼️ 我的貼圖", text: "我的貼圖" } },
      ...quickReplyItems("sticker"),
    ];
    const msgs = [{ type: "text", text }];
    if (activeMine.length) {
      const bubbles = activeMine.map((x, i) => mineUrls[i] && gachaCard(mineUrls[i],
        "🎁 我捐的獎品", "還沒被抽走，可撤回",
        [{ label: "↩️ 撤回捐贈", data: `gacha:withdraw:${x.id}`, text: "撤回捐贈" }])).filter(Boolean);
      if (bubbles.length) msgs.push({ type: "flex", altText: "我捐的扭蛋獎品",
        contents: { type: "carousel", contents: bubbles.slice(0, 12) } });
    }
    msgs[msgs.length - 1] = { ...msgs[msgs.length - 1], quickReply: { items } };
    await replyMessages(replyToken, msgs, false);
  } catch (err) {
    console.error("gacha home failed", err.message);
    await reply(replyToken, "🎰 扭蛋機準備中（獎品池尚未開通），請稍後再試。其他功能不受影響喔！", "sticker");
  }
}
async function handleGachaCollection(replyToken, userId) {
  try {
    const db = getClient();
    const collection = await listMyCollection(db, userId);
    if (!collection.length) {
      await reply(replyToken, "🏆 我的收藏還是空的。扭蛋活動開放時抽獎，抽到的貼圖會收在這裡，還能入選打包上架喔！", "sticker");
      return;
    }
    // 先 slice 再簽名：畫面最多 4 輪播=48 張，超過的不要白簽
    const shown = collection.slice(0, 48);
    const urls = await signStickerImages(shown.map((x) => x.storage_path));
    const bubbles = shown.map((x, i) => urls[i] && gachaCard(urls[i],
      "🏆 扭蛋收藏", `捐贈者：${x.donor_label || "阿布吉朋友"}`,
      [{ label: "✅ 入選打包", data: `gacha:pack:${x.id}`, primary: true }])).filter(Boolean);
    const carousels = [];
    for (let i = 0; i < bubbles.length; i += 12)
      carousels.push({ type: "flex", altText: "我的扭蛋收藏",
        contents: { type: "carousel", contents: bubbles.slice(i, i + 12) } });
    await replyMessages(replyToken, [
      { type: "text", text: `🏆 我的收藏共 ${collection.length} 張${collection.length > 48 ? "（先顯示前 48 張）" : ""}，點「✅ 入選打包」就能跟自己的貼圖一起打包上架。` },
      ...carousels.slice(0, 4),
    ], "sticker");
  } catch (err) {
    console.error("gacha collection failed", err.message);
    await reply(replyToken, "🏆 收藏讀取失敗，請稍後再試。", "sticker");
  }
}
// Pabbly 通知交 waitUntil 背景送，不 await 擋 LINE 回覆；無 waitUntil 才 await 避免遺失
async function schedulePabblyNotify(context, makeRecord) {
  const work = Promise.resolve().then(makeRecord)
    .then((record) => (record ? notifyPabblyGacha(record) : null))
    .catch((e) => console.error("[gacha] pabbly notify failed", e?.message || e));
  if (context && typeof context.waitUntil === "function") { context.waitUntil(work); return; }
  await work;
}
async function handleGachaPostback(replyToken, userId, data, webhookEventId = null, context = null) {
  const db = getClient();
  try {
    if (data === "gacha:draw") {
      const r = await drawPrize(db, userId, Math.random, webhookEventId);
      if (r.error) { await reply(replyToken, r.error, "sticker"); return; }
      // Pabbly 通知：抽獎成功才送；LINE 重送的 duplicate 不重送，失敗只 log 不擋回覆
      if (!r.duplicate && pabblyGachaEnabled())
        await schedulePabblyNotify(context, async () => ({ event: "抽獎", nickname: await gachaDonorLabel(userId),
          prize: `${r.prize.id}（捐贈者：${r.prize.donor_label || "阿布吉朋友"}）`,
          session: r.event_id || "" }));
      const url = await signStickerImage(r.prize.storage_path).catch(() => null);
      const text = `🎉 恭喜抽到扭蛋貼圖！\n捐贈者：${r.prize.donor_label || "阿布吉朋友"}\n這場還可抽 ${r.remaining} 次。抽到的已收進「🏆 我的收藏」，可入選打包上架。`;
      if (!url) { await reply(replyToken, text, "sticker"); return; }
      await replyMessages(replyToken, [
        { type: "text", text },
        { type: "flex", altText: "扭蛋抽獎結果", contents: { type: "carousel", contents: [
          gachaCard(url, "🎉 抽到了！", `捐贈者：${r.prize.donor_label || "阿布吉朋友"}`, [
            { label: "✅ 入選打包", data: `gacha:pack:${r.prize.id}`, primary: true },
            { label: "📤 分享給好友", uri: "https://liff.line.me/2013509318-yPtBuG9o?img=" + encodeURIComponent(url) + "&title=" + encodeURIComponent("扭蛋抽到的貼圖") },
            ...(r.remaining > 0 ? [{ label: "🎰 再抽一次", data: "gacha:draw", text: "抽扭蛋" }] : []),
          ])] } },
      ], "sticker");
      return;
    }
    if (data.startsWith("gacha:donate:")) {
      const path = decodeURIComponent(data.slice(13));
      const check = await checkDonatable(db, userId, path);
      if (check.error) { await reply(replyToken, check.error, "sticker"); return; }
      const url = await signStickerImage(path).catch(() => null);
      // 簡易確認：一張卡、一句話、兩個按鈕，不打字不多步驟
      const sub = `捐出即同意抽到者可打包上架（已捐 ${check.activeCount}/${GACHA_MAX_DONATE}，原圖保留）`;
      const buttons = [
        { label: "✅ 確認捐出", data: `gacha:donateok:${encodeURIComponent(path)}`, text: "確認捐出", primary: true },
        { label: "取消", data: "gacha:cancel", text: "取消" },
      ];
      if (url) {
        await replyMessages(replyToken, [{ type: "flex", altText: "捐贈確認", contents: gachaCard(url, "🎁 捐這張當扭蛋獎品？", sub, buttons) }], "sticker");
      } else {
        await replyMessages(replyToken, [{ type: "text", text: `🎁 捐這張當扭蛋獎品？${sub}`, quickReply: { items: buttons.map((b) => ({ type: "action", action: { type: "postback", label: b.label, data: b.data, ...(b.text ? { displayText: b.text } : {}) } })) } }], "sticker");
      }
      return;
    }
    if (data.startsWith("gacha:donateok:")) {
      const path = decodeURIComponent(data.slice(15));
      const check = await checkDonatable(db, userId, path);
      if (check.error) { await reply(replyToken, check.error, "sticker"); return; }
      const donorLabel = await gachaDonorLabel(userId);
      const donatedPrize = await donatePrize(db, userId, path, donorLabel);
      // Pabbly 通知：捐贈成功才送，失敗只 log 不擋回覆；未開放活動時 session 標募集期
      if (pabblyGachaEnabled()) {
        await schedulePabblyNotify(context, async () => {
          const gs = await getGachaSettings(db);
          return { event: "捐贈", nickname: donorLabel,
            prize: donatedPrize?.id || "",
            session: gs?.is_open && gs.event_id ? gs.event_id : "募集期" };
        });
      }
      await reply(replyToken,
        `🎁 捐贈成功！已捐 ${check.activeCount + 1}/${GACHA_MAX_DONATE} 張，活動時多送你 1 次抽獎。\n可直接在上方舊卡繼續入選/剔除/捐其他張，想看最新清單再點「🖼️ 我的貼圖」。`, "sticker");
      return;
    }
    if (data.startsWith("gacha:withdraw:")) {
      const row = await withdrawPrize(db, userId, data.slice(15));
      await reply(replyToken, row
        ? "↩️ 已撤回捐贈，這張離開獎品池了。可直接在上方舊卡繼續撤回其他捐贈，想再捐隨時從「🖼️ 我的貼圖」捐出。"
        : "↩️ 這張已經被抽走或撤回了，不能再撤回喔。", "sticker");
      return;
    }
    if (data.startsWith("gacha:pack:")) {
      const prizeId = data.slice(11);
      const collection = await listMyCollection(db, userId);
      const prize = collection.find((x) => x.id === prizeId);
      if (!prize) { await reply(replyToken, "🏆 這張不在你的收藏裡喔。", "sticker"); return; }
      const st = await getState(db, userId);
      const { pack } = await reconcilePack(db, userId,
        st?.data?.pack || { selected: [], main: null, tab: null }, st, { rescue: false });
      const packPath = `${userId}/pack/gacha-${prize.id}.png`;
      if (pack.selected.includes(packPath)) {
        await replyPackLight(replyToken, pack, "✅ 這張已在打包區。"); return;
      }
      if (pack.selected.length >= 40) {
        await replyPackLight(replyToken, pack, "📦 已滿，先移除一張。"); return;
      }
      const ok = await copyStickerObject(prize.storage_path, packPath);
      if (!ok || (await verifyPackPathExists(packPath)) !== true) {
        await replyPackLight(replyToken, pack, "⚠️ 入選複製失敗，請再按一次入選。"); return;
      }
      pack.selected.push(packPath);
      pack.removed = (pack.removed || []).filter((x) => x !== packPath);
      await setState(db, userId, st?.step || "idle", { ...(st?.data || {}), pack }, st);
      const backG = normalizePack((await getState(db, userId))?.data?.pack);
      if (!backG.selected.includes(packPath)) {
        await replyPackLight(replyToken, backG, "⚠️ 入選未完成，請再按一次入選。"); return;
      }
      await replyPackLight(replyToken, backG, "✅ 收藏已入選。"); // 一行確認+數量，滿40自動帶下一步QR，不跳整列
      return;
    }
    if (data === "gacha:cancel") { await reply(replyToken, "已取消捐贈。", "sticker"); return; }
    if (data === "gacha:home") { await handleGachaHome(replyToken, userId); return; }
  } catch (err) {
    console.error("gacha postback failed", err.message);
    await reply(replyToken, "🎰 扭蛋機暫時無法使用（獎品池可能尚未開通），請稍後再試。", "sticker").catch(() => {});
  }
}

// webhook 重送的 idempotency key：同一 LINE event 衍生同一 set id，第二次 insert 撞主鍵直接跳過
function setIdFromEvent(webhookEventId) {
  if (!webhookEventId) return null;
  const h = crypto.createHash("sha256").update(`sticker-set:${webhookEventId}`).digest("hex");
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-${((parseInt(h[16],16)&3)|8).toString(16)}${h.slice(17,20)}-${h.slice(20,32)}`;
}
// ── 貼圖人格測驗（2027-01-02 洗歌定版）：答題=引導設定，中間上傳美照，測完直接實做 ──
const QUIZ_Q1 = [
  ["photo_korean", "😎 本人就是最好看", "真實派"],
  ["photo_japanese_q", "🥰 可愛就是正義", "Q版派"],
  ["photo_watercolor", "🎨 文青氣質掛", "水彩派"],
  ["photo_american", "🤪 搞怪無極限", "漫畫派"],
];
const QUIZ_Q2 = [
  ["社畜職場求生", "💼 上班厭世中", "厭世社畜型"],
  ["軟萌居家療癒", "🛋️ 在家耍廢最爽", "居家療癒型"],
  ["青春學院偶像", "🎓 青春無敵", "學院偶像型"],
  ["街頭潮流玩家", "🧢 潮流就是我", "街頭玩家型"],
];
const QUIZ_Q3 = [
  ["🌸 夢幻花園小景", "🌸 粉紅泡泡"],
  ["☕ 溫馨日常小景", "☕ 溫暖日常"],
  ["🎉 歡樂派對小景", "🎉 熱鬧慶祝"],
  ["💥 搞怪爆擊小景", "💥 爆笑衝擊"],
];
function quizQR(items) {
  return { items: items.map(([label, data]) => ({ type: "action",
    action: { type: "postback", label, data, displayText: label } })) };
}
async function handleQuiz(replyToken, userId, data) {
  const parts = data.split(":");
  if (data === "quiz:start") {
    await replyMessages(replyToken, [{ type: "text",
      text: "🤔 你的臉適合哪種貼圖？\n3 題測出來，答完直接用你的臉做一套！朋友都說準，你敢測嗎？\n\n第 1 題：朋友眼中的你？",
      quickReply: quizQR(QUIZ_Q1.map(([v, l]) => [l, `quiz:q1:${v}`])) }], false);
    return;
  }
  if (parts[1] === "q1") {
    await replyMessages(replyToken, [{ type: "text",
      text: "第 2 題：你的日常狀態？",
      quickReply: quizQR(QUIZ_Q2.map(([v, l]) => [l, `quiz:q2:${parts[2]}:${encodeURIComponent(v)}`])) }], false);
    return;
  }
  if (parts[1] === "q2") {
    // 中間引導上傳美照：存測驗進度，照片進來後接第 3 題
    try {
      const db = getClient(); await ensureStickerUser(db, userId);
      const prev = await getState(db, userId);
      await setState(db, userId, "awaiting_photo",
        { ...(prev?.data || {}), quiz: { style: parts[2], outfit: decodeURIComponent(parts[3]) } }, prev);
    } catch (e) { console.error("quiz state failed", e.message); }
    await replyMessages(replyToken, [{ type: "text",
      text: "📸 最後一步前，先上傳你的美照！直接拍照或從相簿選，測驗完成就開始實做你的貼圖。",
      quickReply: photoQuickReply() }], false);
    return;
  }
  if (parts[1] === "q3") {
    const [, , style, outfitEnc, sceneEnc] = parts;
    const outfit = decodeURIComponent(outfitEnc), scene = decodeURIComponent(sceneEnc);
    const persona = (QUIZ_Q2.find(([v]) => v === outfit) || [])[2] || "貼圖達人型";
    const styleName = (QUIZ_Q1.find(([v]) => v === style) || [])[2] || "";
    const url = `${CREATE_LIFF}?style=${style}&outfit=${encodeURIComponent(outfit)}&scene=${encodeURIComponent(scene)}`;
    await replyMessages(replyToken, [
      { type: "text", text: `🔥 結果出爐：你是「${persona}」＋${styleName}！\n這張臉不做貼圖太可惜了，設定已配好，15 分鐘做 40 張，約 5 天後貼圖小舖買得到你自己！` },
      { type: "flex", altText: `🎭 你是${persona}！用這個人格做貼圖`,
        contents: { type: "bubble", size: "mega",
          styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
          body: { type: "box", layout: "vertical", spacing: "sm", contents: [
            { type: "text", text: `🎭 ${persona}`, weight: "bold", size: "xl", color: "#1A1A1A" },
            { type: "text", text: `${styleName}・${outfit}・${scene}`, size: "sm", color: "#E65100", wrap: true } ] },
          footer: { type: "box", layout: "vertical", spacing: "sm", contents: [
            { type: "button", style: "primary", color: "#06C755",
              action: { type: "uri", label: "🎨 用這個人格做貼圖", uri: url } },
            { type: "button", style: "secondary",
              action: { type: "uri", label: "📤 傳給朋友測他的臉",
                uri: "https://liff.line.me/2013509318-yPtBuG9o?title=" + encodeURIComponent("你的臉適合哪種貼圖？") + "&body=" + encodeURIComponent(`我是${persona}！你的臉適合哪種貼圖？3題測出來，答完直接用你的臉做一套，加阿布吉好友測測看`) } },
          ] } } },
    ], "sticker");
    return;
  }
  if (data === "quiz:sharebonus") {
    try {
      const db = getClient(); const prev = await getState(db, userId);
      const today = new Date().toISOString().slice(0, 10);
      if (prev?.data?.shareBonusDate === today) {
        await reply(replyToken, "📤 今天的分享獎勵已領過了，明天再分享多送 1 次！", "sticker"); return;
      }
      await setState(db, userId, prev?.step || "idle",
        { ...(prev?.data || {}), shareBonus: Number(prev?.data?.shareBonus || 0) + 1, shareBonusDate: today }, prev);
      await replyMessages(replyToken, [{ type: "text",
        text: "🎉 已多送你 1 次！點下面分享給好友，再回來做貼圖。",
        quickReply: quizQR([["📤 分享好友", "quiz:sharecard"]]) }], false);
    } catch (e) { await reply(replyToken, "🙏 阿布吉目前用量額度爆了，部分功能暫停中，恢復後就能正常使用。", "sticker"); }
    return;
  }
}
// ── 📱 今日 iOS 限免（2027-01-02 洗歌定版主打 iOS 資料）──
async function handleIosFree(replyToken) {
  try {
    const res = await fetch("https://t.me/s/todayiosfree", {
      headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
    const html = await res.text();
    const msgs = [...html.matchAll(/tgme_widget_message_text[^>]*>(.*?)<\/div>/gs)].map((m) => m[1]);
    const last = msgs.filter((m) => m.includes("限免")).pop() || "";
    const links = [...last.matchAll(/href="(https:\/\/apps\.apple\.com\/app\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    const text = last.replace(/<br\/?>/g, "\n").replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#036;/g, "$").replace(/&#39;/g, "'");
    const blocks = text.split(/\n(?=\d+\.\s)/).slice(1);
    const items = blocks.map((b, i) => {
      const m = b.match(/^\d+\.\s+(.+?)\s+\$([\d.]+)→0\n([\s\S]*)/);
      if (!m) return null;
      let desc = (m[3] || "").replace(/🍎[\s\S]*$/, "").replace(/\s+/g, " ").trim();
      desc = desc.slice(0, 150);
      return { name: m[1].trim(), was: m[2], desc, url: links[i] };
    }).filter((x) => x && x.url).slice(0, 10);
    if (!items.length) throw new Error("no items");
    const trad = await toTraditional(items.map((x) => x.desc)).catch(() => null);
    if (trad) items.forEach((x, i) => { x.desc = trad[i]; });
    await Promise.all(items.map(async (x) => {
      const id = (x.url.match(/id(\d+)/) || [])[1];
      if (!id) return;
      try {
        const r = await fetch(`https://itunes.apple.com/lookup?id=${id}&country=tw`,
          { signal: AbortSignal.timeout(6000) });
        const j = await r.json();
        x.icon = j.results?.[0]?.artworkUrl100 || null;
        x.ratingCount = j.results?.[0]?.userRatingCount || 0;
        x.rating = j.results?.[0]?.averageUserRating || 0;
        const GENRE = { Productivity: "效率工具", Utilities: "工具", "Health & Fitness": "健康健身",
          Music: "音樂", Photo: "攝影", "Photo & Video": "攝影影片", Lifestyle: "生活風格",
          Education: "教育", Entertainment: "娛樂", Games: "遊戲", Finance: "財務",
          Travel: "旅遊", Reference: "參考工具", Business: "商務", "Graphics & Design": "設計" };
        x.genre = GENRE[j.results?.[0]?.primaryGenreName] || j.results?.[0]?.primaryGenreName || "";
      } catch {}
    }));
    const score = (x) =>
      Math.log2(1 + Number(x.was)) * 40 +
      Math.log10(1 + (x.ratingCount || 0)) * 25 +
      ((x.rating || 0) >= 4 ? (x.rating - 4) * 20 : -15) +
      (/旅遊|健身|健康/.test(x.genre || "") ? 15 : 0);
    items.forEach((x) => { x.score = Math.round(score(x)); });
    items.sort((a, b) => b.score - a.score);
    const date = (text.match(/📅\s*([\d-]+)/) || [])[1] || "";
    const bubbles = items.map((x, i) => ({
      type: "bubble", size: "kilo",
      styles: { body: { backgroundColor: i < 2 ? "#FFF8E1" : "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
      body: { type: "box", layout: "vertical", spacing: "sm", contents: [
        { type: "box", layout: "horizontal", spacing: "md", contents: [
          ...(x.icon ? [{ type: "image", url: x.icon, size: "sm", aspectRatio: "1:1", aspectMode: "cover", flex: 0 }] : []),
          { type: "box", layout: "vertical", justifyContent: "center", contents: [
            { type: "text", text: `$${x.was}`, size: "xxl", weight: "bold", color: "#E65100" },
            { type: "text", text: "限免中", size: "md", weight: "bold", color: "#06C755" },
          ] },
        ] },
        { type: "text", text: `${i < 2 ? "👑 優選 " : ""}${i + 1}. ${x.name}`, weight: "bold", size: "md", wrap: true },
        ...(x.genre ? [{ type: "text", text: `🏷️ ${x.genre}`, weight: "bold", size: "lg", color: "#E65100" }] : []),
        ...(x.ratingCount ? [{ type: "text", text: `⭐ ${x.rating.toFixed(1)}（${x.ratingCount} 則評分）`, size: "xs", color: "#888888" }] : []),
        ...(x.desc ? [{ type: "text", text: x.desc, size: "sm", color: "#555555", wrap: true }] : []),
      ] },
      footer: { type: "box", layout: "vertical", contents: [
        { type: "button", style: "primary", color: "#06C755", height: "sm",
          action: { type: "uri", label: "🍎 去 App Store 領", uri: x.url } } ] },
    }));
    await replyMessages(replyToken, [
      { type: "text", text: `📱 今日 iOS 限免 ${date}（${items.length} 款）\n已依綜合分數排序（省錢＋評分數＋星等＋旅遊健身加分），前 2 名金色優選。限免隨時結束，領取前確認 App Store 顯示免費再下載。` },
      { type: "flex", altText: "📱 今日 iOS 限免", contents: { type: "carousel", contents: bubbles } },
    ], "life");
  } catch (e) {
    console.error("ios free failed", e.message);
    await reply(replyToken, "📱 今日限免暫時查不到，請稍後再試。", "life");
  }
}
async function handleStickerSubject(replyToken, userId, subject, style, context, mode = "single", photoUrl = null, webhookEventId = null, displayName = null, sceneMode = null, scene = null) {
  // 生成前 assert（2026-12-30 照片-only＋5 小景）：缺照片/真人風格/5 小景/
  // vignette 任一就停止請重來，舊 lastGen/舊卡/自訂主角都不生成、不降級。
  try {
    assertPhotoVignetteGeneration({ photoUrl, style, scene, sceneMode });
  } catch (e) {
    console.log("[sticker] refuse generate:", e.message);
    await reply(replyToken, `🎨 ${e.message}。請點「🎨 做貼圖」重新開始。`, "sticker").catch(() => {});
    return;
  }
  if (!String(subject || "").trim() || String(subject).trim().startsWith("場景裝飾")) {
    console.log("[sticker] refuse generate: subject missing/scene-only", String(subject || "").slice(0, 60));
    await reply(replyToken, "📸 主角照片遺失了，我先不生成。請點「🎨 做貼圖」重新拍照或從相簿選照片。", "sticker").catch(() => {});
    return;
  }
  if (!process.env.INTERNAL_KEY) {
    console.error("[sticker] INTERNAL_KEY not set, generation refused (fail-closed)");
    await reply(replyToken, "🎨 貼圖生成暫時無法啟動，你的選擇還在，請稍後再按一次場景。", "sticker").catch(() => {});
    return;
  }
  // 流程：先在 Supabase 建一筆 generating 紀錄 → 立即回覆「生成中」（避開 reply token 逾時）
  // → 觸發 Netlify Background Function 生圖並存檔（最長 15 分鐘，不會被同步函式 30 秒切斷）
  // → 用戶自己點「🖼️ 我的貼圖」取回，完全不用推播、不浪費推播額度。
  let setId = null;
  try {
    const db = getClient();
    // 讀取失敗絕不當成無狀態繼續（會整列洗掉 pack/photos/引導）：中止並明示稍後再試
    const [, prev, recent] = await Promise.all([
      ensureStickerUser(db, userId),
      getState(db, userId),
      db.select("sticker_sets",
        `line_user_id=eq.${encodeURIComponent(userId)}&select=status,created_at&order=created_at.desc&limit=1`),
    ]);
    // 同用戶 2 分鐘內已有生成中/剛完成的組就擋下（重送與連點都算），避免一次生很多組
    const recentAge = recent?.[0] ? Date.now() - new Date(recent[0].created_at).getTime() : Infinity;
    if (recent?.[0] && recent[0].status !== "failed"
        && (((recent[0].status === "generating" || recent[0].status === "pending") && recentAge < 15 * 60 * 1000)
          || recentAge < 2 * 60 * 1000)) {
      console.log("[sticker] duplicate trigger skipped (recent)", subject);
      await replyMessages(replyToken, [{ type: "text",
        text: "🎨 已經在生成中了，約 1–2 分鐘後點「🖼️ 我的貼圖」取得。" }], "sticker").catch(() => {});
      return;
    }
    const allSets = await db.select("sticker_sets",
      `line_user_id=eq.${encodeURIComponent(userId)}&select=status&limit=100`);
    const usedCount = (allSets || []).filter((x) => x.status !== "failed").length;
    const bonus = Number(prev?.data?.shareBonus || 0);
    if (usedCount >= 3 + bonus) {
      await replyMessages(replyToken, [{ type: "text",
        text: `🎨 你已做滿 ${3 + bonus} 次免費貼圖！分享阿布吉給好友，多送你 1 次 👇`,
        quickReply: { items: [
          { type: "action", action: { type: "postback", label: "📤 分享好友多送1次", data: "quiz:sharebonus", displayText: "分享好友" } },
        ] } }], false);
      return;
    }
    // 先 insert 成功才清引導狀態：insert 失敗時選擇還在，可直接重按場景再試
    // 重送防護：同一 webhookEventId 用同一 set id insert，撞主鍵=已處理過，絕不重生
    const fixedId = setIdFromEvent(webhookEventId);
    let rows;
    try {
      rows = await db.insert("sticker_sets",
        { ...(fixedId ? { id: fixedId } : {}), line_user_id: userId, style,
          // 照片組在 prompt 存明確標記，捐贈檢查靠它擋真人（不靠 subject 寫法猜）
          prompt: `${mode === "pack40" ? "【一次打包40】" : ""}${photoUrl ? `【真人照片主角】${subject}` : subject}`,
          image_count: 0, status: "generating" });
    } catch (e) {
      if (fixedId && /409|duplicate|unique/i.test(e.message)) {
        console.log("[sticker] duplicate trigger skipped (same webhook event)", webhookEventId);
        return; // 重送事件 reply token 多半已用過，不回覆、不生成
      }
      throw e;
    }
    setId = rows[0].id;
    // 連點競態：兩個不同 event 同時通過上面的 recent 檢查時，插入後再比一次，
    // 2 分鐘窗內最早插入的那組勝出，其餘把自己標 failed 且不觸發背景生成。
    const windowSets = await db.select("sticker_sets",
      `line_user_id=eq.${encodeURIComponent(userId)}&select=id,status,created_at&order=created_at.desc&limit=20`).catch(() => []);
    const mine = (windowSets || []).find((x) => x.id === setId);
    const myAt = mine ? new Date(mine.created_at).getTime() : Date.now();
    const rival = (windowSets || []).find((x) => x.id !== setId && x.status !== "failed"
      && Math.abs(new Date(x.created_at).getTime() - myAt) < ((x.status === "generating" || x.status === "pending") ? 15 * 60 * 1000 : 2 * 60 * 1000)
      && (new Date(x.created_at).getTime() < myAt
        || (new Date(x.created_at).getTime() === myAt && String(x.id) < String(setId))));
    if (rival) {
      console.log("[sticker] duplicate trigger skipped (concurrent)", setId, "winner", rival.id);
      await db.update("sticker_sets", `id=eq.${encodeURIComponent(setId)}`,
        { status: "failed", error: "duplicate concurrent trigger", updated_at: new Date().toISOString() }).catch(() => {});
      setId = null;
      await replyMessages(replyToken, [{ type: "text",
        text: "🎨 已經在生成中了，約 1–2 分鐘後點「🖼️ 我的貼圖」取得。" }], "sticker").catch(() => {});
      return;
    }
    // 勝出才清引導；若期間用戶已開始新一輪（flowId 不同）不清新流程
    try {
      const cur = await getState(db, userId);
      if (!cur?.data?.flowId || cur.data.flowId === prev?.data?.flowId)
        await setState(db, userId, "idle", { __restart: true,
          lastGen: { subject, style, mode, displayName, sceneMode, scene, photoPath: prev?.data?.photoPath || null,
            at: Date.now(), expiresAt: Date.now() + LAST_GEN_TTL_MS } }, cur);
    } catch (e) { console.error("clear guided after insert failed", e.message); }
  } catch (err) {
    console.error("sticker set create failed", err.message);
    await reply(replyToken, "🎨 生成啟動失敗，這次沒有開始生成，你的選擇還在，請稍後再按一次場景。", "sticker").catch(() => {});
    return;
  }
  await replyMessages(replyToken, [{
    type: "text",
    // 確認訊息只顯示用戶選的名稱，絕不把 prompt/場景規則等內部文字顯示給用戶
    text: mode === "pack40"
      ? `📦 收到！正在幫你一次打包輸出「${displayName || "📸 照片主角"}」40 張：自動分 4 批生成（12+12+12+4），完成後自動入打包區、選好主圖標籤並產出 zip。約 4–8 分鐘，期間點「📦 打包區」可看進度，完成後點「打包下載」取得 zip。注意：完成時會用這 40 張取代打包區現有清單。`
      : `🎨 收到！正在幫你生成「${displayName || "📸 照片主角"}」貼圖（${mode === "set" ? "一組 12 張" : "2 張"}），約 1–2 分鐘後點「🖼️ 我的貼圖」就能取得。\n提醒：「我的貼圖」只留最新 12 張，這組完成會換掉還沒入選的舊圖；已入選打包區的會保留。`,
  }], "sticker").catch(() => {});
  if (!setId) return;
  try {
    if (!process.env.INTERNAL_KEY) throw new Error("INTERNAL_KEY not set, background trigger refused (fail-closed)");
    const site = (process.env.URL || "https://abuji-line-bot.netlify.app").replace(/\/+$/, "");
    const res = await lineFetch(`${site}/.netlify/functions/sticker-generate-background`, {
      method: "POST",
      headers: { "Content-Type": "application/json",
                 "x-internal-key": process.env.INTERNAL_KEY },
      body: JSON.stringify({ setId, userId, style, subject, mode, photoUrl, sceneMode, scene }),
    }, 10000);
    if (res.status !== 202 && !res.ok) throw new Error(`background trigger ${res.status}`);
  } catch (err) {
    console.error("sticker background trigger failed", err.message);
    try {
      await getClient().update("sticker_sets", `id=eq.${encodeURIComponent(setId)}`,
        { status: "failed", error: String(err.message).slice(0, 500),
          updated_at: new Date().toISOString() });
    } catch {}
  }
}

// 熱門影片 → Flex Message Carousel
//
// 這段會打 YouTube（1～3 秒），但 LINE 要求 webhook 3 秒內回應。
// 所以回覆流程分兩段：
//   1. webhook 立刻回 200（LINE 的 reply token 有 1 分鐘效期，夠用）
//   2. 背景繼續抓資料、抓完才呼叫 LINE reply API
// 用 context.waitUntil 讓 Netlify 保證背景工作做完再凍結函式。
async function handleHotVideos(replyToken, context) {
  const hot = replies.hotVideos || {};

  const work = (async () => {
    try {
      const videos = await fetchHotVideosWithDetails(
        hot.channelUrl,
        hot.shelfTitle || "熱門影片",
        hot.limit || 6
      );
      if (!videos.length) {
        await reply(replyToken, buildEmptyMessage().text, "travel");
        return;
      }
      await replyFlex(
        replyToken,
        buildHotVideosCarousel(videos, hot.altText || "熱門影片", hot.moreCard || null, true),
        "🔥 熱門影片來了！左右滑動挑喜歡的，最後一格可以看更多。\n看完想換分類，點下方按鈕就好。"
      );
    } catch (err) {
      // 抓取失敗不讓機器人壞掉，退回文字訊息並附上頻道連結
      console.error("hot videos failed", err.message);
      await reply(replyToken, buildErrorMessage(hot.channelUrl).text, "travel");
    }
  })();

  // 有 waitUntil 就交給 Netlify 保管，沒有就直接放著跑
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(work);
  }
}



// 分類播放清單（愛旅行等）→ Flex Carousel，格式與熱門影片相同
async function handleCategory(replyToken, context, name) {
  const cat = (replies.categories || {})[name] || {};
  const work = (async () => {
    try {
      const vipIds = vipConfig().videos.map(youtubeId).filter(Boolean);
      const videos = await fetchPlaylistVideosWithDetails(
        cat.playlistId,
        cat.limit || 6,
        vipIds
      );
      if (!videos.length) {
        // fail-closed：查不到就明示暫時無法開啟，不直連完整播放清單
        // （愛旅行 moreCard 去留未定，卡片本身保留；備援不得繞過過濾外露完整清單）
        await reply(replyToken, `🎬 ${name}暫時查不到影片，請稍後再試。`, "travel");
        return;
      }
      await replyFlex(
        replyToken,
        buildHotVideosCarousel(videos, cat.altText || name, cat.moreCard || null, true),
        `🎬 ${name}的影片來了！左右滑動挑喜歡的，最後一格「其他影片」有完整播放清單。\n想看別的分類，點下方按鈕切換。`
      );
    } catch (err) {
      console.error("category videos failed", name, err.message);
      await reply(replyToken, `🎬 ${name}暫時查不到影片，請稍後再試。`, "travel");
    }
  })();
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(work);
  }
}

// ─────────────────────────────────────────────
// 貴賓專區：謎題（8 位日期數字）→ Flex Carousel
// 卡片格式與熱門影片相同（buildHotVideosCarousel）
// ─────────────────────────────────────────────
function youtubeId(url) {
  const m = String(url || "").match(/(?:youtu\.be\/|v=)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

async function fetchOEmbedTitle(url) {
  try {
    const res = await lineFetch(
      "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(url), {}, 5000);
    if (!res.ok) return null;
    const data = await res.json();
    return data?.title || null;
  } catch {
    return null;
  }
}

async function handleVip(replyToken, context) {
  const vip = replies.vip || {};
  const work = (async () => {
    try {
      const urls = vipConfig().videos;
      if (!urls.length) { await reply(replyToken, "👑 貴賓專區暫時無法開啟，請稍後再試。", "travel"); return; }
      const videos = await Promise.all(
        urls.map(async (url, i) => {
          const id = youtubeId(url);
          const title =
            (await fetchOEmbedTitle(url)) || `貴賓影片 ${i + 1}`;
          return {
            title,
            url,
            thumbnail: id
              ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
              : null,
          };
        })
      );
      await replyFlex(
        replyToken,
        buildHotVideosCarousel(videos, vip.altText || "貴賓專區影片"),
        "🎉 答對了！歡迎來到貴賓專區，這是那趟旅程的影片，左右滑動慢慢看。"
      );
    } catch (err) {
      console.error("vip carousel failed", err.message);
      await reply(replyToken, "👑 貴賓專區暫時無法開啟，請稍後再試。", "travel");
    }
  })();
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(work);
  }
}

// ─────────────────────────────────────────────
// 關鍵字比對
// ─────────────────────────────────────────────
// 影片分類用「包含」比對（exact: false）：
//   使用者會打「我想看愛旅行」，所以要能命中
// 其他關鍵字用「完全比對」：
//   避免「我今天很開心」誤中「今天」這類狀況
const EXACT_RULES = replies.keywords.filter(
  (r) => r.exact !== false && !r.flex
);
const CONTAINS_RULES = replies.keywords.filter(
  (r) => r.exact === false && !r.flex
);

// 需要回 Flex Message Carousel 的關鍵字
const FLEX_RULES = replies.keywords.filter((r) => r.flex);

function normalize(text) {
  return String(text || "")
    .trim()
    .replace(/\s+/g, "");
}

// ── 等待狀態防劫持（2026-12-20 稽核）──
// 問句/功能意圖/取消不可被任何等待狀態當成密碼、住址或自訂輸入吃掉；
// 真正的密碼/住址/自訂內容仍照原流程（密碼先比對成功才放行問句判斷）。
const CANCEL_WORDS = ["取消", "取消了", "不用了", "不要了", "算了", "先不用", "先不要"];
function isCancelText(text) { return CANCEL_WORDS.includes(normalize(text)); }
function isQuestionLike(text) {
  const t = normalize(text);
  return /[?？]/.test(t) || /(嗎|怎麼|如何|為什麼|為何|請問|能不能|可不可以|可以教|教我|引導我|不太會|不會用|不懂|什麼是|哪裡|有沒有|幫我找|幫我查)/.test(t);
}
function isAddressLike(text) {
  const t = normalize(text);
  if (isQuestionLike(t)) return false;
  return /(市|縣|區)/.test(t) && /(路|街|大道|巷|弄)/.test(t);
}
// sticker_state.updated_at 判斷等待是否過期（缺時間戳視為未過期，不誤殺舊資料）
function stateFresh(st, ttlMs) {
  const ts = st?.updated_at ? new Date(st.updated_at).getTime() : NaN;
  return !Number.isFinite(ts) || Date.now() - ts <= ttlMs;
}
const STICKER_WAIT_TTL_MS = 30 * 60 * 1000;
const LOC_WAIT_TTL_MS = 60 * 60 * 1000;

function matchExact(text) {
  const t = normalize(text);
  for (const rule of EXACT_RULES) {
    if (rule.match.some((k) => normalize(k) === t)) return rule.reply;
  }
  return null;
}

function matchContains(text) {
  const t = normalize(text);
  for (const rule of CONTAINS_RULES) {
    if (rule.match.some((k) => t.includes(normalize(k)))) return rule.reply;
  }
  return null;
}

// 命中 Flex 關鍵字 → 回傳關鍵字名稱
function matchFlex(text) {
  const t = normalize(text);
  for (const rule of FLEX_RULES) {
    const hit =
      rule.exact === false
        ? rule.match.some((k) => t.includes(normalize(k)))
        : rule.match.some((k) => normalize(k) === t);
    if (hit) return rule;
  }
  return null;
}

function pickReply(text) {
  const raw = String(text || "").trim();
  if (!raw) return { text: replies.defaultReply, quick: true };

  // 1. 功能選單
  const menuHit = (replies.menuKeywords || []).some(
    (k) => normalize(k) === normalize(raw)
  );
  if (menuHit) return { text: replies.menuText, quick: true };

  // 1.5 貴賓專區謎題：這裡只回問題，絕不驗答案。
  // 答案驗證只在主 handler 的 awaiting 貴賓狀態（打字）進行，
  // 語音/未知 postback/一般文字的 8 位數字都不觸發貴賓。
  const vip = replies.vip || {};
  if (normalize(raw) === "貴賓") {
    return { text: vip.question || "請輸入 8 個數字", quick: false };
  }

  // 2. Flex Message（熱門影片）→ 由呼叫端另外處理
  const flex = matchFlex(raw);
  if (flex) return { flex: flex.flex, quick: false };

  // 3. 靜態關鍵字 — 完全比對
  const exact = matchExact(raw);
  if (exact) return { text: exact, quick: true };

  // 4. 靜態關鍵字 — 包含比對（影片分類）
  const contains = matchContains(raw);
  if (contains) return { text: contains, quick: "travel" };

  // 5. 預設回覆（標記 ai：呼叫端先問 AI 客服，失敗才用這段）
  return { text: replies.defaultReply, quick: true, ai: true };
}

export default async (req, context) => {
  if (req.method !== "POST") {
    return new Response("ok", { status: 200 });
  }
  const rawBody = await req.text();
  const signature = req.headers.get("x-line-signature");
  if (!verifySignature(rawBody, signature)) {
    return new Response("invalid signature", { status: 401 });
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    // 簽章已通過：永遠回 200，避免 LINE 重送放大副作用
    return new Response("ok", { status: 200 });
  }

  // LINE 的 Verify 請求 events 是空陣列，直接回 200
  const events = Array.isArray(body.events) ? body.events : [];
  await Promise.allSettled(
    events.map(async (event) => {
     try {
      if (!event.replyToken) return;
      // 全域去重：重送事件直接跳過（不重複計次/移動/切換/意圖）
      let claimed;
      try { claimed = await claimGlobalEvent(event); }
      catch (e) {
        // 去重失敗不能擋住用戶：照常處理（生成等副作用另有防重複）
        console.error("[webhook] dedupe claim failed, continue", e.message);
        claimed = true;
      }
      if (!claimed) { console.log("[webhook] duplicate event skipped", event.webhookEventId || null); return; }
      if (event.type === "follow") {
        await replyMessages(event.replyToken, [{
          type: "flex",
          altText: "歡迎加入阿布吉！一張照片15分鐘做40張貼圖，自動上架！",
          contents: {
            type: "bubble", size: "mega",
            hero: { type: "image", url: "https://abuji-line-bot.netlify.app/promo-sticker/hero01.jpg", size: "full", aspectRatio: "1200:630", aspectMode: "cover" },
            body: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "22px", backgroundColor: "#FFF7ED", contents: [
              { type: "text", text: "👋 歡迎加入阿布吉！", weight: "bold", size: "xxl", color: "#1A1A1A", align: "center", wrap: true },
              { type: "text", text: "📸 一張照片 15 分鐘做 40 張貼圖", weight: "bold", size: "md", color: "#E65100", align: "center", wrap: true },
              { type: "text", text: "自動上架，約 5 天後貼圖小舖買得到你自己！\n還有生活助手與旅遊頻道，點下面開始 👇", size: "sm", color: "#555555", align: "center", wrap: true },
            ] },
            footer: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "16px", backgroundColor: "#FFF7ED", contents: [
              { type: "button", style: "primary", color: "#06C755", height: "md", action: { type: "postback", label: "🤔 你的臉適合哪種貼圖？", data: "quiz:start", displayText: "你的臉適合哪種貼圖？" } },
              { type: "button", style: "secondary", height: "md", action: { type: "message", label: "🎨 直接做我的貼圖", text: "做貼圖" } },
              { type: "box", layout: "horizontal", spacing: "sm", contents: [
                { type: "button", style: "secondary", height: "sm", action: { type: "postback", label: "🏞️ 生活助手", data: "切換到生活助手", displayText: "🏞️ 生活助手" } },
                { type: "button", style: "secondary", height: "sm", action: { type: "postback", label: "✈️ 旅遊頻道", data: "切換到旅遊頻道", displayText: "✈️ 旅遊頻道" } },
              ] },
            ] },
          },
        }], true);
      } else if (event.type === "message" && event.message?.type === "file"
          && /\.gpx$/i.test(event.message.fileName || "")) {
        try {
          const content = await lineFetch(
            `https://api-data.line.me/v2/bot/message/${event.message.id}/content`,
            { headers: { Authorization: `Bearer ${TOKEN}` } }, 20000);
          if (!content.ok) throw new Error(`line content ${content.status}`);
          const gpxText = await content.text();
          const name = `gpx-${crypto.createHash("sha256").update(gpxText).digest("hex").slice(0, 12)}.gpx`;
          const msgs = await gpxFlightMessages(gpxText, name);
          if (msgs) await replyMessages(event.replyToken, msgs, "life");
          else await reply(event.replyToken, "⚠️ 這個檔案讀不到路線點，請確認是 GPX 路線檔喔！", "life");
        } catch (e) {
          console.error("gpx file failed", e.message);
          await reply(event.replyToken, "⚠️ GPX 讀取失敗，請再傳一次，或到 3D 登山地圖按「⌚ 匯入手錶路線」匯入。", "life");
        }
      } else if (event.type === "message" && event.message?.type === "image") {
        const uid = event.source?.userId || "";
        try {
          const db = getClient();
          const st = await getState(db, uid);
          const prevData = st?.data || {}; // 狀態整列不存在（新用戶/被洗掉）也不能在這裡爆掉
          // webhook 重送同一張照片：不要重存、也不要把已選到一半的步驟打回裝扮
          if (prevData.photoMessageId === event.message.id && prevData.photoUrl) return;
          await ensureStickerUser(db, uid);
          const content = await lineFetch(
            `https://api-data.line.me/v2/bot/message/${event.message.id}/content`,
            { headers: { Authorization: `Bearer ${TOKEN}` } }, 15000);
          if (!content.ok) throw new Error(`line content ${content.status}`);
          const buf = Buffer.from(await content.arrayBuffer());
          if (buf.length > 8 * 1024 * 1024) {
            await reply(event.replyToken, "📸 照片太大了，請換一張小一點的照片再傳。", "sticker");
            return;
          }
          // 同一張照片重傳/重送用內容雜湊去重，不在最近 5 張重複佔位
          const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16);
          const photoPath = `${uid}/photo-${hash}.png`;
          if (prevData.photoPath === photoPath && st?.step === "guided") return; // 重送，不打回步驟
          const photoUrl = await storeStickerImage(
            `data:image/jpeg;base64,${buf.toString("base64")}`, photoPath, true);
          const photos = [{ path: photoPath, ts: Date.now() },
            ...(prevData.photos || []).filter((p) => p.path !== photoPath)].slice(0, 5);
          const { pendingPhotoPath: _ppUp, ...prevNoPending } = prevData;
          const baseData = { ...prevNoPending, photos,
            subject: PHOTO_SUBJECT, photoUrl, photoPath, photoMessageId: event.message.id };
          console.log("[sticker] photo uploaded path=", photoPath, "step=", st?.step || null,
            "prevPhotoPath=", prevData.photoPath || null);
          // 2026-12-25 洗歌實測：引導中（guided）傳新照片，舊版只存 pendingPhotoPath，
          // 狀態裡仍綁著上一張 photoPath，之後按場景就拿舊照生成、新照被忽略。
          // 只要目前是照片流程（等照片/等風格/引導中且主角是照片），新照片一律
          // 直接取代本輪照片並重選風格，絕不讓舊照殘留在生成路徑上。
          if (prevData.quiz?.style && prevData.quiz?.outfit) {
            const q = prevData.quiz;
            await setState(db, uid, "guided", { ...baseData, quiz: null, style: q.style, outfit: q.outfit }, st);
            await replyMessages(event.replyToken, [{ type: "text",
              text: "📸 美照收到！最後一題：你的心情底色？答完立刻開始做你的貼圖。",
              quickReply: quizQR(QUIZ_Q3.map(([v, l]) => [l, `quiz:q3:${q.style}:${encodeURIComponent(q.outfit)}:${encodeURIComponent(v)}`])) }], false);
            return;
          }
          const inPhotoFlow = ["awaiting_photo", "awaiting_photo_style", "awaiting_style", "guided", "awaiting_custom"].includes(st?.step);
          if (inPhotoFlow) {
            // 照片一律重新明確選真人專屬風格：舊的卡通風格預選不得跳過這步，
            // 否則用戶沒選 Q版/黏土也會被轉成對應真人卡通化風格（2026-12-23 洗歌回報）。
            // 舊裝扮/場景也清掉，避免殘留選擇混進這一輪。
            const { style: _os, outfit: _oo, scene: _oc, sceneMode: _osm, ...photoBase } = baseData;
            const upFlowId = prevData.flowId || newFlowId();
            await setState(db, uid, "awaiting_photo_style",
              { ...photoBase, mode: prevData.genMode === "pack40" ? "pack40" : "set",
                step: 0, sceneMode: "vignette", flowId: upFlowId, __allowRegression: true,
                flowExpiresAt: Date.now() + FLOW_TTL_MS }, st);
            await replyMessages(event.replyToken, [{
              type: "text", text: "📸 收到照片！先選一個真人照片專屬風格（保留本人臉型、髮型與五官）：",
              quickReply: styleQuickReply(true, upFlowId),
            }], false);
          } else {
            // 不是照片流程時傳圖：先存最近 5 張並確認，不劫持目前流程（audit F8/F9）。
            // 但舊 photoPath/photoUrl 綁定必須清掉：新照待確認期間若用戶接著按舊流程
            // 按鈕，生成閘門不得再拿上一張照片（2026-12-25 洗歌實測串照）。
            const { photoPath: _oldP, photoUrl: _oldU, ...restUp } = prevNoPending;
            await setState(db, uid, st?.step || "idle",
              { ...restUp, photos, pendingPhotoPath: photoPath }, st);
            await replyMessages(event.replyToken, [{
              type: "text", text: "📸 收到照片！要用這張照片當主角做貼圖嗎？",
              quickReply: { items: [
                { type: "action", action: { type: "postback", label: "✅ 用這張做貼圖",
                  data: `sticker:usephoto:${encodeURIComponent(photoPath)}`, displayText: "用這張照片" } },
                { type: "action", action: { type: "postback", label: "❌ 不用", data: "sticker:declinephoto", displayText: "不用這張照片" } },
              ]},
            }], false);
          }
        } catch (err) {
          console.error("photo sticker failed", err.message);
          await reply(event.replyToken, "📸 照片讀取失敗，請再傳一次。", "sticker");
        }
      } else if (event.type === "message" && event.message?.type === "location") {
        const locUserId = event.source?.userId || "";
        const _lat = Number(event.message.latitude), _lng = Number(event.message.longitude);
        if (!isFinite(_lat) || !isFinite(_lng) || _lat < 21.5 || _lat > 26.5 || _lng < 118 || _lng > 122.5) {
          await reply(event.replyToken, "📍 這個位置看起來不在台灣範圍，請重新傳送定位再試一次。", "life");
          return;
        }
        let intent = "parking";
        let locSt = null;
        try { const st = await getState(getClient(), locUserId); locSt = st;
          const intentFresh = st?.data?.locIntentUntil
            ? Date.now() <= st.data.locIntentUntil : stateFresh(st, LOC_WAIT_TTL_MS);
          if (st?.data?.locIntent && intentFresh) intent = st.data.locIntent;
          // 意圖用過就清（所有 intent，含垃圾車等待），下次傳位置不會重複舊意圖
          if (st?.data?.locIntent || st?.data?.garbageAwait)
            await setState(getClient(), locUserId, st.step || "idle",
              { ...st.data, locIntent: null, locIntentUntil: null,
                garbageAwait: false, garbageAwaitUntil: null }, st);
        } catch (e) { console.error("location intent read/clear failed", e.message); }
        if (intent === "garbage") {
          try {
            const db=getClient();
            const prev=locSt || await (async () => { await ensureStickerUser(db,locUserId); return getState(db,locUserId); })();
            const addr=event.message.address||"我的位置";
            await setState(db,locUserId,prev?.step||"idle",{...(prev?.data||{}),locIntent:null,locIntentUntil:null,garbageAwait:false,garbageAwaitUntil:null,garbage:{address:addr,lat:event.message.latitude,lng:event.message.longitude}},prev);
            const garbageText = await garbageReport(addr,event.message.latitude,event.message.longitude);
            await replyMessages(event.replyToken, [
              { type: "text", text: garbageText },
              lifeShareCard("🚛 垃圾車時間", garbageText + "\n\n加阿布吉好友，查你家垃圾車時間！"),
            ], "life");
          } catch(e){ console.error("garbage loc failed",e.message); await reply(event.replyToken,"🚛 垃圾車查詢失敗，請稍後再試。","life"); }
          return;
        }
        if (intent === "movie") {
          try {
            const [cinemas, hot] = await Promise.all([
              findCinemas(event.message.latitude, event.message.longitude),
              fetchHotMovies(),
            ]);
            await replyMessages(event.replyToken, [
              { type: "text", text: `🎬 附近電影院 ${cinemas.length} 間（依距離排序，卡內附全國近期熱播，場次請點官方連結）：` },
              cinemaFlex(cinemas, hot),
            ], "life");
          } catch (e) { console.error("cinema failed", e.message); await reply(event.replyToken, "🎬 附近目前查不到電影院，換個位置再試試。", "life"); }
          return;
        }
        if (intent === "auction") {
          try {
            const r = await auctionReport(event.message.latitude, event.message.longitude);
            const up = r.upcoming?.list || [];
            const sold = r.sold?.list || [];
            if (!up.length && !sold.length) {
              await reply(event.replyToken, `🏠 ${r.county}目前查不到符合條件的法拍屋（2-4拍、點交、全部產權），可到司法院官方查詢：\n${JUDICIAL_URL}`, "life");
            } else {
              const shownMarked = sold.filter((x) => x.auctionMarked).length;
              const soldLabel = shownMarked
                ? `近期透天成交參考（本列 ${shownMarked} 筆備註含法拍標記，其餘未標）`
                : "近期透天成交參考（本列未標法拍，非法拍成交證明）";
              const msgs = [{ type: "text", text:
                `${r.countyApprox ? "⚠️ 位置反查失敗，以下縣市為最近中心估算，請確認\n" : ""}🏠 ${r.county}${r.district}法拍屋：\n🔨 預計開拍 ${up.length} 間（2-4拍、點交、全部產權，含該拍底價與坪數，來源 ToEstate 整理司法院公告${r.upcoming?.dataAsOf ? "，更新至 " + r.upcoming.dataAsOf : ""}）\n🏘️ ${soldLabel} ${sold.length} 筆（實價登錄透天成屋房地、備註未標親友/特殊關係、同區優先${r.sold?.period ? "；資料期別：" + r.sold.period : ""}）` }];
              if (up.length) msgs.push(upcomingFlex(up));
              if (sold.length) msgs.push(soldFlex(sold));
              msgs.push(featureShareCard("foreclosure"));
              await replyMessages(event.replyToken, msgs, "life");
            }
          } catch (e) { console.error("auction failed", e.message); await reply(event.replyToken, `🏠 法拍屋查詢失敗，請稍後再試，或到司法院官方查詢：\n${JUDICIAL_URL}`, "life"); }
          return;
        }
        if (intent === "hiking") {
          let elevation = null;
          try { elevation = await elevationAt(event.message.latitude, event.message.longitude); }
          catch (e) { console.error("hiking elevation failed", e.message); }
          await replyMessages(event.replyToken, [
            { type: "text", text: "⛰️ 你的 3D 登山地圖好了，點卡片開啟（可旋轉／縮放／傾斜，進地圖可按「我的位置」持續定位）：" },
            hikingFlex({ lat: event.message.latitude, lng: event.message.longitude,
              address: event.message.address || "", elevation,
              peaks: nearestPeaks(event.message.latitude, event.message.longitude) }),
          ], "life");
          return;
        }
        if (intent === "scenic" || intent === "food") {
          const [foodR, scenicR] = await Promise.allSettled([
            findFood(event.message.latitude, event.message.longitude),
            findScenic(event.message.latitude, event.message.longitude),
          ]);
          const foodList = foodR.status === "fulfilled" ? foodR.value : [];
          const scenicList = scenicR.status === "fulfilled" ? scenicR.value : [];
          if (foodR.status === "rejected") console.error("food failed", foodR.reason?.message);
          if (scenicR.status === "rejected") console.error("scenic failed", scenicR.reason?.message);
          if (!foodList.length && !scenicList.length) {
            await reply(event.replyToken, "🏞️ 附近目前查不到美食與景點，換個位置再試試。", "life");
          } else {
            const placeNote = (list, label) => {
              const m = list.meta || {}; const bits = [];
              if (m.expanded) bits.push(m.radiusUsed > m.initialRadius ? `${label}附近不足，已擴大範圍至 ${m.radiusUsed / 1000}km（卡片有標示）` : `${label}含稍遠地標（卡片有標示已擴大範圍）`);
              if (m.featuredShort) bits.push(`${label} ${m.featuredMax / 1000}km 內優選不足 2 個，不硬湊遠距離`);
              return bits;
            };
            const notes = [
              ...(foodR.status === "rejected" ? ["美食暫時查不到（資料源忙碌），先給景點"] : placeNote(foodList, "美食")),
              ...(scenicR.status === "rejected" ? ["景點暫時查不到（資料源忙碌），先給美食"] : placeNote(scenicList, "景點")),
            ];
            const msgs = [{ type: "text", text: `🏞️ 附近美食 ${foodList.length} 個＋景點 ${scenicList.length} 個（金色優選優先、其餘依距離；距離為直線距離，資料來源 OpenStreetMap）${notes.length ? "\n⚠️ " + notes.join("；") : ""}：` }];
            if (foodList.length) msgs.push(foodFlex(foodList));
            if (scenicList.length) msgs.push(scenicFlex(scenicList));
            msgs.push(lifeShareCard("🏞️ 附近美食＋景點推薦",
              [...foodList.slice(0, 3).map((x) => `🍜 ${x.name}`),
               ...scenicList.slice(0, 3).map((x) => `📍 ${x.name}`)].join("\n")
              + "\n\n加阿布吉好友，傳位置就能查你附近的美食景點！"));
            await replyMessages(event.replyToken, msgs, "life");
          }
          return;
        }
        const [parkingR, convR] = await Promise.allSettled([
          findParking(event.message.latitude, event.message.longitude),
          findConvenience(event.message.latitude, event.message.longitude),
        ]);
        const parkingList = parkingR.status === "fulfilled" ? parkingR.value : [];
        const convList = convR.status === "fulfilled" ? convR.value : [];
        if (parkingR.status === "rejected") console.error("parking failed", parkingR.reason?.message);
        if (convR.status === "rejected") console.error("convenience failed", convR.reason?.message);
        if (!parkingList.length && !convList.length) {
          const failNote = parkingR.status === "rejected" ? "停車資料源暫時忙碌，" : "";
          await reply(event.replyToken, `🅿️ ${failNote}附近目前查不到停車場與便利商店，換個位置再試試。`, "life");
        } else {
          const pm = parkingList.meta || {};
          const statusBits = [
            pm.availableCount ? `有位 ${pm.availableCount}` : "",
            pm.unknownCount ? `即時未知 ${pm.unknownCount}` : "",
            pm.fullCount ? `已滿 ${pm.fullCount}` : "",
          ].filter(Boolean).join("・");
          const notes = [
            ...(parkingR.status === "rejected" ? ["停車資料源暫時失敗，先給便利商店（不偽造車位）"] : []),
            ...(convR.status === "rejected" ? ["便利商店暫時查不到，先給停車場"] : []),
            ...(pm.maxDaily ? [`🔴 附近當日最高收費 $${pm.maxDaily.amount}（${pm.maxDaily.name}），停之前請留意`] : []),
          ];
          const msgs = [{ type: "text", text: `🅿️ 附近停車場 ${parkingList.length} 個${statusBits ? `（${statusBits}）` : ""}＋四大超商 ${convList.length} 間（金色優選優先、其餘依直線距離；超商依直線距離）${notes.length ? "\n⚠️ " + notes.join("\n⚠️ ") : ""}：` }];
          if (parkingList.length) msgs.push(parkingFlex(parkingList));
          if (convList.length) msgs.push(convenienceFlex(convList));
          if (parkingList.length) msgs.push(lifeShareCard("🅿️ 附近停車場推薦",
            parkingList.slice(0, 3).map((x) => `🅿️ ${x.name}`).join("\n")
            + "\n\n加阿布吉好友，傳位置就能查附近停車場與即時車位！"));
          await replyMessages(event.replyToken, msgs, "life");
        }
      } else if (event.type === "message" && event.message?.type === "text") {
        const userId = event.source?.userId || "";
        const rawText = normalize(event.message.text);
        // 選單/功能指令優先於所有等待狀態：先清掉位置意圖，避免之後傳位置被舊意圖誤判
        const MENU_COMMANDS = ["分享好友","分享貼圖","找景點","景點","附近景點","找景點去玩","找美食","美食","附近吃的","找吃的","吃什麼","找停車","停車","停車場","找車位","管理者","coupon","Coupon","COUPON","優惠券","打包","打包區","打包下載","打包狀態","我的貼圖","貼圖教學","教學","做貼圖","貼圖","貼圖大亨","功能","選單","熱門影片","愛旅行","小教室","居家改造","學料理","露營趣","貴賓","垃圾車","換住址","電影情報站","電影","看電影","票房TOP10","票房top10","票房Top10","票房","電影票房","附近電影院","電影院","找電影院","扭蛋機","扭蛋","抽扭蛋","我的收藏","收藏","開啟扭蛋","關閉扭蛋","扭蛋管理","法拍屋","法拍","找法拍","找股票","股票優選","股票","優選10檔","我的追蹤","追蹤清單","新增追蹤","加追蹤","3D登山地圖","登山地圖","3D地圖"];
        const isMenuCommand = MENU_COMMANDS.includes(rawText) || /^(?:查股票|股票)\s*[0-9]{4,6}[A-Z]?$/i.test(rawText);
        if (isMenuCommand && userId) {
          // 等待跨區清除：選單指令屬哪一專區，就清其他專區的等待
          // （位置意圖/垃圾車/股票/扭蛋管理/貴賓/貼圖引導/密碼等待）
          try {
            await clearWaits(userId, zoneOfCommand(rawText));
            const db=getClient(); const u0=await getUser(db,userId);
            if (rawText !== "管理者" && isAwaitingAdmin(u0)) await clearAwaitingAdmin(db,userId);
            if (!["coupon","Coupon","COUPON","優惠券"].includes(rawText) && isAwaiting(u0))
              await upsertUser(db,userId,{awaiting_until:null});
          } catch (e) { console.error("menu clear waits failed", e.message); }
        }
        // 取消：清掉所有等待狀態，不當成密碼/住址/自訂輸入
        if (isCancelText(rawText) && userId) {
          let wasNaming = false;
          try { wasNaming = !!(await getState(getClient(), userId))?.data?.submitNameFlow; } catch {}
          try { await clearWaits(userId, null); }
          catch (e) { console.error("cancel clear waits failed", e.message); }
          await reply(event.replyToken, wasNaming
            ? "好的，已取消命名，這組沒有排入上架。之後想自動上架，再打「打包下載」命名同意即可。"
            : "好的，已取消目前的操作。需要什麼再點下方按鈕，或直接打字問我喔！", wasNaming ? "sticker" : true);
          return;
        }
        // GPX 連結（健行筆記）→ 自動抓路線，產生 3D 飛行預覽卡
        const bijiMatch = rawText.match(/hiking\.biji\.co[^\s]*[?&]id=(\d+)/);
        const gpxUrlMatch = !bijiMatch && rawText.match(/https?:\/\/[^\s]+\.gpx(?:\?[^\s]*)?/i);
        if (bijiMatch || gpxUrlMatch) {
          const srcUrl = bijiMatch
            ? `https://hiking.biji.co/index.php?q=trail&act=download_gpx&id=${bijiMatch[1]}`
            : gpxUrlMatch[0];
          let msgs = null;
          try {
            const res = await fetch(srcUrl, { signal: AbortSignal.timeout(15000),
              headers: { "User-Agent": "Mozilla/5.0 (compatible; AbujiBot/1.0)" } });
            if (res.ok) {
              const name = bijiMatch ? `biji-${bijiMatch[1]}.gpx`
                : `gpx-${crypto.createHash("sha256").update(srcUrl).digest("hex").slice(0, 12)}.gpx`;
              msgs = await gpxFlightMessages(await res.text(), name);
            }
          } catch (e) { console.error("gpx link fetch failed", e.message); }
          if (msgs) { await replyMessages(event.replyToken, msgs, "life"); return; }
          // 健行筆記下載需登入，機器人抓不到檔案：引導下載後把 GPX 檔傳給阿布吉，自動產生飛行
          await replyMessages(event.replyToken, [
            { type: "text", text: "🦅 收到你的登山路線了！健行筆記的 GPX 下載需要登入，我這邊抓不到檔案。\n\n只要兩步：\n1️⃣ 點下面「下載 GPX」存到手機\n2️⃣ 把 GPX 檔傳給阿布吉\n\n我立刻自動產生 3D 飛行預覽給你！" },
            { type: "flex", altText: "⛰️ 3D 登山飛行預覽", contents: {
              type: "bubble", size: "mega",
              hero: { type: "image", url: "https://abuji-line-bot.netlify.app/promo-sticker/hero-hiking.jpg",
                size: "full", aspectRatio: "1200:630", aspectMode: "cover" },
              body: { type: "box", layout: "vertical", spacing: "sm", contents: [
                { type: "text", text: "⛰️ 產生你的 3D 登山飛行", weight: "bold", size: "xl", color: "#1F2937", align: "center", wrap: true },
                { type: "text", text: "下載 GPX 後傳檔案給阿布吉，自動載入真軌跡產生飛行預覽＋距離爬升數據！",
                  size: "sm", color: "#6B7280", align: "center", wrap: true },
              ] },
              footer: { type: "box", layout: "vertical", spacing: "sm", contents: [
                { type: "button", style: "primary", color: "#06C755", height: "md",
                  action: { type: "uri", label: "⬇️ 下載 GPX", uri: srcUrl } },
                { type: "button", style: "secondary", height: "sm",
                  action: { type: "uri", label: "⛰️ 開 3D 登山地圖匯入", uri: "https://abuji-line-bot.netlify.app/hiking3d.html" } },
              ] },
              styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
            } },
          ], "life");
          return;
        }
        // 分享好友：各功能亮點 Flex 卡輪播，每張都能整張分享給好友
        if (["今日限免", "限免", "ios限免", "iOS限免"].includes(rawText)) {
          await handleIosFree(event.replyToken); return;
        }
        if (["人格測驗", "貼圖人格測驗", "測驗"].includes(rawText)) {
          await handleQuiz(event.replyToken, userId, "quiz:start"); return;
        }
        if (rawText === "分享好友" || rawText === "分享貼圖") {
          const features = [
            { img: "hero01.jpg", title: "🎆 讓自己的臉出現在貼圖小舖！",
              sub: "📸 一張照片　⏱️ 15 分鐘　🎉 40 張專屬貼圖",
              body: "每一張都是你本人，表情、動作、梗話張張不同。不用自己上架，阿布吉自動幫你送審，約 5 天後貼圖小舖就能買到「你自己」！",
              shareTitle: "一張照片15分鐘做40張貼圖" },
            { img: "hero-parking.jpg", title: "🅿️ 附近停車位，即時空位馬上看",
              sub: "有位／滿位／價格距離一次看清",
              body: "傳位置就給你最近 10 個停車場，即時空位、價格大字、當日最高價警示，不再繞圈找車位！",
              shareTitle: "附近停車位即時空位馬上看" },
            { img: "hero-scenic.jpg", title: "🏞️ 附近美食景點，傳位置馬上找",
              sub: "在地名店 · 夜市老街 · 距離一次看",
              body: "美食 10＋景點 10，照片、距離、導航一次給你，出門玩不用再做功課！",
              shareTitle: "附近美食景點傳位置馬上找" },
            { img: "hero-garbage.jpg", title: "🚛 垃圾車幾點來，即時位置看得到",
              sub: "全台班表 · 不再追垃圾車",
              body: "輸入住址或傳位置，整週班表＋即時狀態一次看，倒垃圾從容出門！",
              shareTitle: "垃圾車幾點來即時位置看得到" },
            { img: "hero-hiking.jpg", title: "⛰️ 3D 登山地圖，爬完生成飛行影片",
              sub: "記錄路線 · 分享你的山",
              body: "只按開始／結束自動記錄，結束生成 3D 飛行影片＋數據評價，山友必備！",
              shareTitle: "3D登山地圖爬完生成飛行影片" },
            { img: "hero-foreclosure.jpg", title: "🏠 法拍屋撿便宜，底價坪數一次看",
              sub: "依縣市查預計開拍 · 公告直連",
              body: "傳位置依縣市回預計開拍 10 間，底價、坪數、坪單價大字看清，司法院公告一鍵直連！",
              shareTitle: "法拍屋撿便宜底價坪數一次看" },
            { img: "hero-movie.jpg", title: "🎬 電影情報站，票房排行馬上看",
              sub: "附近影院 · 售票連結一次給",
              body: "累計票房 TOP10＋附近 10 間影院距離大字，售票連結直接點，看電影不用查半天！",
              shareTitle: "電影情報站票房排行馬上看" },
            { img: "hero-travel.jpg", title: "✈️ 旅遊頻道，熱門影片滑著看",
              sub: "愛旅行 · 露營趣 · 學料理",
              body: "六大分類影片輪播，熱門、旅行、露營、料理、居家改造、小教室，滑著看超療癒！",
              shareTitle: "旅遊頻道熱門影片滑著看" },
            { img: "hero-stock.jpg", title: "📈 台股優選 10 檔，每天幫你挑好",
              sub: "法人動向 · 評分判讀 · 追蹤效益",
              body: "台灣電子股每天優選 10 檔，前 2 名金色標示，簡卡看關鍵、詳細看判讀新聞，還能追蹤效益。（非投資建議）",
              shareTitle: "台股優選10檔每天幫你挑好" },
          ];
          const bubbles = features.map((f) => {
            const imgUrl = f.img ? "https://abuji-line-bot.netlify.app/promo-sticker/" + f.img : null;
            const liffUrl = "https://liff.line.me/2013509318-yPtBuG9o?"
              + (imgUrl ? "img=" + encodeURIComponent(imgUrl) + "&" : "")
              + "title=" + encodeURIComponent(f.shareTitle)
              + "&body=" + encodeURIComponent(f.title + "\n" + f.sub + "\n" + f.body);
            return {
              type: "bubble", size: "mega",
              ...(imgUrl ? { hero: { type: "image", url: imgUrl, size: "full", aspectRatio: "1200:630", aspectMode: "cover" } } : {}),
              body: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "20px", backgroundColor: "#FFF7ED", contents: [
                { type: "text", text: f.title, weight: "bold", size: "lg", color: "#1A1A1A", wrap: true },
                { type: "text", text: f.sub, weight: "bold", size: "sm", color: "#E65100", wrap: true },
                { type: "text", text: f.body, size: "sm", color: "#555555", wrap: true },
              ] },
              footer: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "16px", backgroundColor: "#FFF7ED", contents: [
                { type: "button", style: "primary", color: "#06C755", height: "md", action: { type: "uri", label: "📤 分享給好友", uri: liffUrl } },
                { type: "button", style: "secondary", height: "sm", action: { type: "uri", label: "➕ 加阿布吉好友", uri: "https://line.me/R/ti/p/@601utkfi" } },
              ] },
            };
          });
          await replyMessages(event.replyToken, [
            { type: "text", text: "📤 阿布吉每個功能都是亮點！左右滑，挑一張分享給好友 👇" },
            { type: "flex", altText: "阿布吉功能亮點分享卡：做貼圖、找停車、找景點、垃圾車、3D登山、法拍屋、電影、旅遊、股票", contents: { type: "carousel", contents: bubbles } },
          ], true);
          return;
        }
        if (["找景點", "景點", "附近景點", "找景點去玩"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"scenic",locIntentUntil:Date.now()+LOC_WAIT_TTL_MS},prev); } catch (e) { console.error("loc intent set failed", e.message); throw e; }
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🏞️ 傳位置，給你附近美食 10＋景點 10（含照片/距離/導航）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }
        if (["找美食", "美食", "附近吃的", "找吃的", "吃什麼"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"scenic",locIntentUntil:Date.now()+LOC_WAIT_TTL_MS},prev); } catch (e) { console.error("loc intent set failed", e.message); throw e; }
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🏞️ 傳位置，給你附近美食 10＋景點 10（含照片/距離/導航）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }
        if (["找停車", "停車", "停車場", "找車位"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"parking",locIntentUntil:Date.now()+LOC_WAIT_TTL_MS},prev); } catch (e) { console.error("loc intent set failed", e.message); throw e; }
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🅿️ 傳位置，給你最近 10 個有空位停車場（價格/當日上限）＋10 間超商（廁所/ATM）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }

        if (["法拍屋", "法拍", "找法拍"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"auction",locIntentUntil:Date.now()+LOC_WAIT_TTL_MS},prev); } catch (e) { console.error("loc intent set failed", e.message); throw e; }
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🏠 傳位置，給你該縣市預計開拍法拍屋 10 間（2-4拍、點交、全部產權）＋近期透天成交參考 10 筆（實價登錄、備註未標親友/特殊關係）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }
        if (["3D登山地圖", "登山地圖", "3D地圖"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"hiking",locIntentUntil:Date.now()+LOC_WAIT_TTL_MS},prev); } catch (e) { console.error("loc intent set failed", e.message); throw e; }
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "⛰️ 傳位置，給你 3D 地形地圖（目前海拔＋附近山峰，可旋轉縮放）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }
        if (["電影情報站", "電影", "看電影"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"movie",locIntentUntil:Date.now()+LOC_WAIT_TTL_MS},prev);
          } catch (e) { console.error("movie intent set failed", e.message); }
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🎬 電影情報站：看台灣票房 TOP10（2016 以來累計，週更新），或傳位置找附近電影院（場次/售票連官方頁）：",
            quickReply: { items: [
              { type: "action", action: { type: "message", label: "🏆 票房TOP10", text: "票房TOP10" } },
              { type: "action", action: { type: "message", label: "🎬 附近電影院", text: "附近電影院" } },
            ] },
          }], false);
          return;
        }
        if (["票房TOP10", "票房top10", "票房Top10", "票房", "電影票房"].includes(rawText)) {
          try {
            const data = await fetchBoxOfficeTop10();
            await replyMessages(event.replyToken, [
              { type: "text", text: `🏆 台灣票房 TOP10（${data.start} 以來累計，資料至 ${data.end}，來源：國家電影及視聽文化中心）：` },
              boxOfficeFlex(data),
              featureShareCard("movie"),
            ], "life");
          } catch (e) { console.error("box office failed", e.message); await reply(event.replyToken, "🎬 票房資料暫時查不到，請稍後再試。", "life"); }
          return;
        }
        if (["附近電影院", "電影院", "找電影院"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"movie",locIntentUntil:Date.now()+LOC_WAIT_TTL_MS},prev); } catch (e) { console.error("loc intent set failed", e.message); throw e; }
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🎬 傳位置，給你附近 10 間電影院（距離/地址/導航，場次請點官方連結）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }
        if (["找股票", "股票優選", "股票", "優選10檔"].includes(rawText)) {
          await handleStockTop10(event.replyToken, userId);
          return;
        }
        if (["新增追蹤", "加追蹤"].includes(rawText) && userId) {
          await handleStockAddEntry(event.replyToken, userId);
          return;
        }
        // 新增追蹤等待中：純代號直接加入；打錯保留等待引導重輸（選單指令已在上方優先處理）
        if (userId && /^[0-9]{4,6}[A-Za-z]?$/.test(rawText)) {
          try {
            const stA = await getState(getClient(), userId);
            if ((stA?.data?.stockAwaitUntil || 0) > Date.now() && stA?.step !== "awaiting_custom") {
              await handleStockAddCode(event.replyToken, userId, rawText.toUpperCase());
              return;
            }
          } catch (e) { console.error("stock await check failed", e.message); }
        }
        const stockCodeMatch = rawText.match(/^(?:查股票|股票)\s*([0-9]{4,6}[A-Z]?)$/i);
        if (stockCodeMatch && userId) {
          await handleStockPostback(event.replyToken, userId, `stock:detail:${stockCodeMatch[1].toUpperCase()}`);
          return;
        }
        if (["我的追蹤", "追蹤清單"].includes(rawText) && userId) {
          await handleStockWatchList(event.replyToken, userId);
          return;
        }
        if (["垃圾車","換住址"].includes(rawText) && userId) {
          try {
            const db=getClient();
            const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId)]);
            const saved=prev?.data?.garbage;
            if (rawText==="垃圾車" && saved?.lat) {
              const garbageText2 = await garbageReport(saved.address,saved.lat,saved.lng);
              await replyMessages(event.replyToken, [
                { type: "text", text: garbageText2 },
                lifeShareCard("🚛 垃圾車時間", garbageText2 + "\n\n加阿布吉好友，查你家垃圾車時間！"),
              ], "life");
            } else {
              await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"garbage",locIntentUntil:Date.now()+LOC_WAIT_TTL_MS,garbageAwait:true,garbageAwaitUntil:Date.now()+LOC_WAIT_TTL_MS},prev);
              await replyMessages(event.replyToken,[{type:"text",text:"🚛 輸入住址（縣市+區+路名+號）或傳位置，查整週班表＋即時狀態，住址會存起來。",quickReply:{items:[{type:"action",action:{type:"location",label:"📍 傳送位置"}}]}}],false);
            }
          } catch(e){ console.error("garbage failed",e.message); await reply(event.replyToken,"🚛 垃圾車查詢失敗，請稍後再試。","life"); }
          return;
        }
        // 新增追蹤等待中輸入非代號：引導重輸，不落入密碼/AI（問句除外，讓 AI 回答）
        if (userId && !isQuestionLike(rawText)) {
          try {
            const stA = await getState(getClient(), userId);
            if ((stA?.data?.stockAwaitUntil || 0) > Date.now()
                && !["awaiting_custom","guided","awaiting_photo","awaiting_style","awaiting_photo_style"].includes(stA?.step)) {
              await replyMessages(event.replyToken, [{ type: "text",
                text: "➕ 請輸入股票代號（4-6 碼數字，例：2330），或點下方範例；不想加了點「❌ 取消」。",
                quickReply: stockAddQuickReply() }], false);
              return;
            }
          } catch (e) { console.error("stock await check failed", e.message); }
        }
        // 管理者入口：輸入管理密碼後給後台連結
        if (rawText === "管理者" && userId) {
          try {
            const guard = await authGuardCheck(getClient(), userId, "admin");
            if (guard.locked) {
              await reply(event.replyToken, "🔒 管理者密碼錯誤次數太多，請 30 分鐘後再試。", "travel");
              return;
            }
            await setAwaitingAdmin(getClient(), userId);
            await reply(event.replyToken, "🔐 請輸入管理者密碼：", false);
          } catch (err) {
            console.error("admin entry failed", err.message);
            await reply(event.replyToken, "🔐 管理者入口暫時無法開啟，請稍後再試。", "travel");
          }
          return;
        }
        // 狀態/用戶只查一次（平行），後面管理/扭蛋/coupon/引導/垃圾車/自訂等待共用，
        // 原本非指令文字依序查 5-6 次 Supabase 才走到 AI，是最明顯的卡頓來源
        let cachedUser = null, cachedState = null;
        if (userId && !isMenuCommand) { // 選單指令已在前面清等待，不必多查
          [cachedUser, cachedState] = await Promise.all([
            getUser(getClient(), userId),
            getState(getClient(), userId),
          ]);
        }
        // 密碼等待優先於貼圖引導自訂輸入：管理者/coupon/扭蛋管理/貴賓等待中，
        // 打字一律先走密碼驗證，絕不被引導自訂吃掉進 prompt/log
        const passwordWaiting = !!userId && (isAwaitingAdmin(cachedUser) || isAwaiting(cachedUser)
          || !!cachedState?.data?.gachaAdminAwait
          || (cachedState?.data?.vipAwaitUntil || 0) > Date.now());
        // 打包命名流程優先於貼圖引導自訂輸入（密碼等待除外，上面已優先）
        if (userId && !isMenuCommand && !passwordWaiting && cachedState?.data?.submitNameFlow) {
          try {
            if (await handleSubmitNameText(event.replyToken, userId, rawText,
                event.message.text.trim(), cachedState, context)) return;
          } catch (err) { await replyGateError(event.replyToken, userId, err); return; }
        }
        if (userId && !isMenuCommand && !passwordWaiting && cachedState
            && ["guided","awaiting_custom","awaiting_photo","awaiting_style","awaiting_photo_style"].includes(cachedState.step)) {
          try {
            const stG = cachedState;
            if (stG.step === "awaiting_custom" && !isQuestionLike(rawText)
                && stateFresh(stG, STICKER_WAIT_TTL_MS)) {
              await handleStickerPick(event.replyToken, userId, stG.data?.step || 0,
                event.message.text.trim(), context, event.webhookEventId || null);
              return;
            }
            if (stG.step === "guided" && stG.data?.step === -1) {
              const gmText = /打包/.test(rawText) ? "pack40" : /12/.test(rawText) ? "set12" : null;
              if (gmText) { await handleGenMode(event.replyToken, userId, gmText, undefined, event.webhookEventId || null); return; }
              await resumeFlow(event.replyToken, stG, "先選做貼圖方式喔："); return;
            }
            if (stG.step === "guided" && GUIDED_STEPS[stG.data?.step]?.options?.includes(rawText)) {
              await handleStickerPick(event.replyToken, userId, stG.data.step, rawText, context, event.webhookEventId || null);
              return;
            }
            if (stG.step === "awaiting_photo_style" || stG.step === "awaiting_style") {
              const styleKey = Object.entries(STYLES).find(([, v]) =>
                normalize(v.label) === rawText || normalize(v.label.replace(/^\S+\s*/, "")) === rawText)?.[0];
              if (styleKey) { await handleStickerStyle(event.replyToken, userId, styleKey, undefined, event.webhookEventId || null); return; }
            }
            if (isQuestionLike(rawText) || rawText.length > 80) {
              // 問句/長文不丟流程：保留已選，重發目前步驟（2026-12-26）
              await resumeFlow(event.replyToken, stG, "你的選擇都還在，先接著這一步選喔：");
              return;
            }
            if (stG.step === "guided" && !isQuestionLike(rawText) && rawText.length <= 80) {
              // 引導中直接打字：裝扮步＝自訂裝扮；主角/場景步打字由 pick 閘門導回照片/重問 5 小景
              await handleStickerPick(event.replyToken, userId, stG.data.step,
                event.message.text.trim(), context, event.webhookEventId || null);
              return;
            }
          } catch (err) { await replyGateError(event.replyToken, userId, err); return; }
        }
        if (userId) {
          const u = cachedUser;
          if (isAwaitingAdmin(u)) {
            if (isMenuCommand || isQuestionLike(rawText)) {
              // 問句/功能意圖不是密碼嘗試：清等待、往下走 AI 客服/選單（不計次）
              await clearAwaitingAdmin(getClient(), userId);
            } else {
              const guard = await authGuardCheck(getClient(), userId, "admin");
              await clearAwaitingAdmin(getClient(), userId);
              if (guard.locked) {
                await reply(event.replyToken, "🔒 管理者密碼錯誤次數太多，請 30 分鐘後再試。", "travel");
                return;
              }
              const ok = timingSafeEq(event.message.text.trim(), process.env.ADMIN_PASSWORD || "");
              const rec = await authGuardRecord(getClient(), userId, "admin", ok);
              if (ok) {
                await reply(event.replyToken, "✅ 驗證成功！點連結進入優惠券管理後台，登入時再輸入一次管理密碼：\nhttps://abuji-line-bot.netlify.app/admin.html\n\n🎰 扭蛋活動開關：打「開啟扭蛋」或「關閉扭蛋」，再輸入一次管理密碼即可。", "sticker");
              } else {
                await reply(event.replyToken, rec.locked
                  ? "🔒 管理者密碼錯誤次數太多，請 30 分鐘後再試。"
                  : `❌ 管理者密碼不正確（還剩 ${rec.remaining} 次機會）。`, "travel");
              }
              return;
            }
          }
        }
        // 扭蛋管理者開關：先打指令、再輸管理密碼（密碼不經 AI/coupon）
        if (["開啟扭蛋", "關閉扭蛋", "扭蛋管理"].includes(rawText) && userId) {
          try {
            const db = getClient();
            const guard = await authGuardCheck(db, userId, "admin");
            if (guard.locked) {
              await reply(event.replyToken, "🔒 管理者密碼錯誤次數太多，請 30 分鐘後再試。", "sticker");
              return;
            }
            const prev = await getState(db, userId);
            const open = rawText !== "關閉扭蛋";
            await setState(db, userId, prev?.step || "idle",
              { ...(prev?.data || {}), gachaAdminAwait: open ? "open" : "close",
                gachaAdminUntil: Date.now() + 10 * 60 * 1000 }, prev);
            const settings = await getGachaSettings(db);
            await reply(event.replyToken,
              `🎰 扭蛋活動目前${settings?.is_open ? "開放中" : "未開放"}。請輸入管理者密碼${rawText === "扭蛋管理" ? "（將開啟新一場活動）" : open ? "開啟新一場活動" : "關閉活動"}：`, false);
          } catch (e) { console.error("gacha admin entry failed", e.message);
            await reply(event.replyToken, "🎰 扭蛋管理暫時無法開啟，請稍後再試。", "sticker"); }
          return;
        }
        if (userId && !isMenuCommand) {
          const stGacha = cachedState;
          if (stGacha?.data?.gachaAdminAwait) {
            const action = stGacha.data.gachaAdminAwait;
            const pwOk = timingSafeEq(event.message.text.trim(), process.env.ADMIN_PASSWORD || "");
            const awaitFresh = stGacha.data.gachaAdminUntil
              ? Date.now() <= stGacha.data.gachaAdminUntil : stateFresh(stGacha, 10 * 60 * 1000);
            // 問句或等待過期（10 分鐘）不是密碼嘗試：清等待、往下走 AI 客服/其他流程，不吃掉這句
            if (!pwOk && (isQuestionLike(rawText) || !awaitFresh)) {
              await setState(getClient(), userId, stGacha.step || "idle",
                { ...(stGacha.data || {}), gachaAdminAwait: null, gachaAdminUntil: null }, stGacha);
              cachedState = { ...stGacha, data: { ...(stGacha.data || {}), gachaAdminAwait: null, gachaAdminUntil: null } };
            } else {
              const guard = await authGuardCheck(getClient(), userId, "admin");
              await setState(getClient(), userId, stGacha.step || "idle",
                { ...(stGacha.data || {}), gachaAdminAwait: null, gachaAdminUntil: null }, stGacha);
              cachedState = { ...stGacha, data: { ...(stGacha.data || {}), gachaAdminAwait: null, gachaAdminUntil: null } };
              if (guard.locked) {
                await reply(event.replyToken, "🔒 管理者密碼錯誤次數太多，請 30 分鐘後再試。", "sticker");
                return;
              }
              const rec = await authGuardRecord(getClient(), userId, "admin", pwOk);
              if (pwOk) {
                try {
                  const before = await getGachaSettings(getClient());
                  if (action === "open" && before?.is_open) {
                    await reply(event.replyToken, "🎰 扭蛋活動已經開放中了，沒有重置大家的抽獎次數。要結束請打「關閉扭蛋」。", "sticker");
                  } else if (action !== "open" && before && !before.is_open) {
                    await reply(event.replyToken, "🎰 扭蛋活動本來就未開放，現在是獎品募集狀態。", "sticker");
                  } else {
                    const settings = await setGachaOpen(getClient(), action === "open");
                    const pool = await listAvailablePrizes(getClient());
                    await reply(event.replyToken, settings.is_open
                      ? `🎰 扭蛋活動已開啟！獎品池 ${pool.length} 張，每人可抽 3 次（捐贈者 4 次）。用戶點「🎰 扭蛋機」就能抽。`
                      : "🎰 扭蛋活動已關閉，回到獎品募集狀態。", "sticker");
                  }
                } catch (e) {
                  console.error("gacha admin toggle failed", e.message);
                  await reply(event.replyToken, "🎰 開關失敗：獎品池資料表可能尚未建立，請先在 Supabase 執行 gacha.sql。", "sticker");
                }
              } else {
                await reply(event.replyToken, rec.locked
                  ? "🔒 管理者密碼錯誤次數太多，請 30 分鐘後再試，扭蛋活動未變更。"
                  : `❌ 管理者密碼不正確，扭蛋活動未變更（還剩 ${rec.remaining} 次機會）。`, "sticker");
              }
              return;
            }
          }
        }
        if (["扭蛋機", "扭蛋", "抽扭蛋"].includes(rawText) && userId) {
          await reply(event.replyToken, "🎰 扭蛋機先休息一下，之後再見！先來做貼圖吧 🎨", "sticker"); return;
        }
        if (rawText === "抽扭蛋" && userId) {
          await handleGachaPostback(event.replyToken, userId, "gacha:draw", event.webhookEventId || null, context); return;
        }
        if (["我的收藏", "收藏"].includes(rawText) && userId) {
          await handleGachaCollection(event.replyToken, userId); return;
        }
        // 貴賓專區：只有打「貴賓」進入 awaiting 狀態後，8 位數字才驗證；
        // env 未設 fail-closed 回暫停開放，不洩漏、不讀 config 答案/影片
        if (rawText === "貴賓" && userId) {
          const vip = vipConfig();
          if (!vip.ready) {
            await reply(event.replyToken, "👑 貴賓專區暫時未開放，請稍後再試。", "travel");
            return;
          }
          const guard = await authGuardCheck(getClient(), userId, "vip");
          if (guard.locked) {
            await reply(event.replyToken, "🔒 嘗試次數太多，請 30 分鐘後再輸入「貴賓」重新嘗試。", "travel");
            return;
          }
          const dbV = getClient(); const prevV = await getState(dbV, userId);
          await setState(dbV, userId, prevV?.step || "idle",
            { ...(prevV?.data || {}), vipAwaitUntil: Date.now() + 10 * 60 * 1000 }, prevV);
          await reply(event.replyToken, (replies.vip || {}).question || "請輸入 8 個數字", false);
          return;
        }
        if (userId && !isMenuCommand && (cachedState?.data?.vipAwaitUntil || 0) > Date.now()) {
          if (!/^\d{8}$/.test(rawText)) {
            await reply(event.replyToken, "👑 請輸入 8 位數字，或打「取消」離開貴賓專區。", false);
            return;
          }
          const vip = vipConfig();
          const dbV = getClient();
          if (!vip.ready) {
            const prevV = await getState(dbV, userId);
            await setState(dbV, userId, prevV?.step || "idle",
              { ...(prevV?.data || {}), vipAwaitUntil: null }, prevV);
            await reply(event.replyToken, "👑 貴賓專區暫時未開放，請稍後再試。", "travel");
            return;
          }
          const guard = await authGuardCheck(dbV, userId, "vip");
          if (guard.locked) {
            await reply(event.replyToken, "🔒 嘗試次數太多，請 30 分鐘後再輸入「貴賓」重新嘗試。", "travel");
            return;
          }
          const ok = timingSafeEq(rawText, vip.answer);
          const rec = await authGuardRecord(dbV, userId, "vip", ok);
          if (ok) {
            const prevV = await getState(dbV, userId);
            await setState(dbV, userId, prevV?.step || "idle",
              { ...(prevV?.data || {}), vipAwaitUntil: null }, prevV);
            await handleVip(event.replyToken, context);
          } else if (rec.locked) {
            const prevV = await getState(dbV, userId);
            await setState(dbV, userId, prevV?.step || "idle",
              { ...(prevV?.data || {}), vipAwaitUntil: null }, prevV);
            await reply(event.replyToken, "🔒 嘗試次數太多，請 30 分鐘後再輸入「貴賓」重新嘗試。", "travel");
          } else {
            await reply(event.replyToken,
              `${(replies.vip || {}).wrong || "日期不正確"}（還剩 ${rec.remaining} 次機會）`, false);
          }
          return;
        }
        // Coupon 入口
        if (["coupon", "Coupon", "COUPON", "優惠券"].includes(rawText)) {
          await handleCouponEntry(event.replyToken, userId);
          return;
        }
        if (userId && isQuestionLike(rawText)) {
          try { const uq = cachedUser;
            if (isAwaiting(uq)) { await upsertUser(getClient(), userId, { awaiting_until: null }).catch(() => {}); if (cachedUser) cachedUser = { ...cachedUser, awaiting_until: null }; }
          } catch {}
        }
        // Coupon awaiting 狀態：任何文字都先驗 coupon 密碼（env 密碼不限 8 位），
        // 不落引導/AI/log；問句已在上方清等待走 AI
        if (userId && !isMenuCommand && isAwaiting(cachedUser)) {
          await handleCouponPassword(event.replyToken, userId, event.message.text.trim());
          return;
        }
        if (["打包", "打包區", "打包下載", "打包狀態"].includes(rawText) && userId) {
          const db = getClient();
          const st = await getState(db, userId);
          const ap = st?.data?.autoPackProgress;
          if (ap?.stage === "generating" && Date.now() - (ap.updatedAt || 0) < 15 * 60 * 1000) {
            await reply(event.replyToken, `📦 一次打包輸出進行中：第 ${ap.batch || 1}/4 批，已完成 ${ap.done || 0}/40 張。完成後自動入打包區並產出 zip，再點「打包下載」取得。`, "sticker");
            return;
          }
          if (ap?.stage === "failed" && rawText !== "打包下載") {
            await reply(event.replyToken, "📦 上次一次打包輸出失敗，打包區原清單未被取代。打「重生貼圖」可用原選擇再試一次，或點「🎨 做貼圖」重新選。", "sticker");
            return;
          }
          const { pack } = await reconcilePack(db, userId,
            st?.data?.pack || (st?.step === "pack" ? st.data : { selected: [], main: null, tab: null }), st, { rescue: false });
          if (rawText === "打包下載") {
            if (pack.selected.length !== 40) {
              await reply(event.replyToken, `📦 打包區目前 ${pack.selected.length}/40 張${pack.selected.length < 40 ? `，還差 ${40 - pack.selected.length} 張。在「🖼️ 我的貼圖」按「✅ 入選」集中滿 40 張` : "，超過 40 張，請先移除多餘的"}。`, "sticker");
            } else if (!pack.main || !pack.selected.includes(pack.main) || !pack.tab || !pack.selected.includes(pack.tab)) {
              await handlePackPreview(event.replyToken, userId, !pack.main ? "main" : "tab", pack);
            } else {
              try {
                await handlePackDownload(event.replyToken, userId, st, pack);
              } catch (err) {
                console.error("pack failed", err.message);
                await reply(event.replyToken, "📦 打包失敗，請稍後再輸入「打包下載」試一次。", "sticker");
              }
            }
          } else { // 滿 40 也先呈現預覽＋「➡️ 下一步」按鈕，由用戶點進下階段
            await handlePackPreview(event.replyToken, userId);
          }
          return;
        }
        if (["我的貼圖"].includes(rawText) && userId) {
          await handleMyStickers(event.replyToken, userId);
          return;
        }
        if (["貼圖教學", "教學"].includes(rawText)) {
          await reply(event.replyToken, `📖 阿布吉做貼圖教學（手機/電腦都可看）：\n${TUTORIAL_URL}\n\n照著做：做貼圖 → 拍照或從相簿選照片 → 真人風格 → 裝扮 → 5 種情境小景選 1 種 → 入選集中 40 張 → 打包區選主圖標籤 → 自動下載 zip。`, "sticker");
          return;
        }
        if (rawText === "重生貼圖" && userId) {
          const dbR = getClient(); const stR2 = await getState(dbR, userId);
          const lg2 = stR2?.data?.lastGen;
          if (!lastGenFresh(lg2)) await reply(event.replyToken, "🎨 上次的選擇已過期（保留 24 小時），請點「🎨 做貼圖」重新選。", "sticker");
          else {
            let pu2 = null;
            if (lg2.photoPath) pu2 = await signStickerImage(lg2.photoPath).catch(() => null);
            await handleStickerSubject(event.replyToken, userId, lg2.subject, lg2.style, context, lg2.mode || "set", pu2, event.webhookEventId || null, lg2.displayName, lg2.sceneMode || null, lg2.scene || null);
          }
          return;
        }
        if (["做貼圖", "貼圖", "貼圖大亨"].includes(rawText) && userId) {
          await handleStickerEntry(event.replyToken, userId, event.webhookEventId || null);
          return;
        }

        // 貼圖引導中手打選項文字也要能前進，不要落入 AI 客服把流程弄丟
        // （密碼等待中不走這裡，密碼優先已在上方處理）
        if (userId && !isMenuCommand && !passwordWaiting) {
          try {
            const stG = cachedState;
            if (stG?.step === "guided" && GUIDED_STEPS[stG.data?.step]?.options?.includes(rawText)) {
              await handleStickerPick(event.replyToken, userId, stG.data.step, rawText, context, event.webhookEventId || null);
              return;
            }
            if (stG?.step === "awaiting_photo_style" || stG?.step === "awaiting_style") {
              const styleKey = Object.entries(STYLES).find(([, v]) =>
                normalize(v.label) === rawText || normalize(v.label.replace(/^\S+\s*/, "")) === rawText)?.[0];
              if (styleKey) { await handleStickerStyle(event.replyToken, userId, styleKey, undefined, event.webhookEventId || null); return; }
            }
            if (stG?.step === "awaiting_photo" && !isQuestionLike(rawText)) {
              await replyMessages(event.replyToken, [{ type: "text",
                text: "📸 我在等主角照片喔：點下方「🖼️ 從相簿選」或「📷 直接拍照」，不想做了點「❌ 取消」。",
                quickReply: photoQuickReply() }], false);
              return;
            }
          } catch (err) { await replyGateError(event.replyToken, userId, err); return; }
        }
        if (userId && !isMenuCommand) {
          try {
            const st0 = cachedState;
            const garbageFresh = st0?.data?.garbageAwaitUntil
              ? Date.now() <= st0.data.garbageAwaitUntil : stateFresh(st0, LOC_WAIT_TTL_MS);
            if (st0?.data?.garbageAwait && (!garbageFresh || isQuestionLike(rawText))) {
              await setState(getClient(),userId,st0.step||"idle",{...st0.data,garbageAwait:false,garbageAwaitUntil:null,locIntent:null,locIntentUntil:null},st0);
            } else if (st0?.data?.garbageAwait && !isAddressLike(rawText)) {
              await replyMessages(event.replyToken,[{type:"text",text:"🚛 請輸入完整住址（縣市+區+路名+號），或傳位置給我；不想查了打「取消」。",quickReply:{items:[{type:"action",action:{type:"location",label:"📍 傳送位置"}}]}}],false); return;
            } else if (st0?.data?.garbageAwait) {
              const g = await geocodeAddress(event.message.text.trim());
              if (!g) { await reply(event.replyToken,"🚛 找不到這個住址，請確認縣市+區+路名，或點「垃圾車」後傳位置給我。","life"); return; }
              const db=getClient();
              await setState(db,userId,st0.step||"idle",{...st0.data,garbageAwait:false,garbageAwaitUntil:null,locIntent:null,locIntentUntil:null,garbage:{address:event.message.text.trim(),lat:g.lat,lng:g.lng}},st0);
              const garbageText3 = await garbageReport(event.message.text.trim(),g.lat,g.lng);
              await replyMessages(event.replyToken, [
                { type: "text", text: garbageText3 },
                lifeShareCard("🚛 垃圾車時間", garbageText3 + "\n\n加阿布吉好友，查你家垃圾車時間！"),
              ], "life");
              return;
            }
          } catch(e){ console.error("garbage addr failed",e.message); }
        }
        if (userId && !isMenuCommand) {
          try {
            const st = cachedState;
            if (["awaiting_custom","awaiting_subject"].includes(st?.step)
                && (isQuestionLike(rawText) || !stateFresh(st, STICKER_WAIT_TTL_MS))) {
              // 問句不是自訂內容；過期等待也不再劫持文字，清掉往下走 AI 客服
              await setState(getClient(), userId, "idle", { ...(st.data || {}), locIntent: null, garbageAwait: false });
            } else if (st?.step === "awaiting_custom") {
              await handleStickerPick(event.replyToken, userId, st.data?.step || 0, event.message.text.trim(), context, event.webhookEventId || null);
              return;
            } else if (st?.step === "awaiting_subject") {
              // 照片-only：舊自訂主角等待一律清掉導回照片，不生成
              await setState(getClient(), userId, "idle", keptStateData(st.data || {}), st).catch(() => {});
              await reply(event.replyToken, "📸 現在做貼圖只能用照片當主角喔。請點「🎨 做貼圖」，直接拍照或從相簿選照片。", "sticker");
              return;
            }
          } catch (err) { console.error("sticker state check failed", err.message); }
        }
        const r = pickReply(event.message.text);
        if (r.flex && r.flex.startsWith("category:")) {
          await handleCategory(event.replyToken, context, r.flex.slice(9));
        } else if (r.flex) {
          // 熱門影片要抓 YouTube，放到背景跑，webhook 立刻回應
          await handleHotVideos(event.replyToken, context);
        } else if (r.ai) {
          const aiText = await askAi(event.message.text);
          await reply(event.replyToken, aiText || r.text, true);
        } else {
          await reply(event.replyToken, r.text, r.quick);
        }
      } else if (event.type === "message" && event.message?.type === "audio") {
        // 語音訊息：MiniMax ASR 辨識後走同一套客服；辨識不可用時回文字引導
        try {
          const content = await lineFetch(
            `https://api-data.line.me/v2/bot/message/${event.message.id}/content`,
            { headers: { Authorization: `Bearer ${TOKEN}` } }, 15000);
          if (!content.ok) throw new Error(`line content ${content.status}`);
          const buf = Buffer.from(await content.arrayBuffer());
          const transcript = await transcribeAudio(buf);
          if (!transcript) {
            await reply(event.replyToken,
              "🎙️ 收到語音！目前語音辨識暫時無法使用，請改用文字告訴我，或點下方按鈕選功能（做貼圖／找停車／找景點／Coupon）。", true);
          } else {
            // 語音辨識文字也走引導推進（選項/風格/自訂），不只落 AI 客服
            const uidV = event.source?.userId || "";
            const stV = uidV ? await getState(getClient(), uidV) : null;
            const tV = normalize(transcript);
            if (stV?.step === "awaiting_custom" && stateFresh(stV, STICKER_WAIT_TTL_MS)) {
              await handleStickerPick(event.replyToken, uidV, stV.data?.step || 0, transcript.trim(), context, event.webhookEventId || null);
            } else if (stV?.step === "guided" && GUIDED_STEPS[stV.data?.step]?.options?.includes(tV)) {
              await handleStickerPick(event.replyToken, uidV, stV.data.step, tV, context, event.webhookEventId || null);
            } else if (stV?.step === "awaiting_photo_style" || stV?.step === "awaiting_style") {
              const skV = Object.entries(STYLES).find(([, v]) =>
                normalize(v.label) === tV || normalize(v.label.replace(/^\S+\s*/, "")) === tV)?.[0];
              if (skV) await handleStickerStyle(event.replyToken, uidV, skV);
              else await reply(event.replyToken, `🎙️「${transcript}」\n請點下方風格按鈕選一個喔。`, "sticker");
            } else if (tV === "貴賓" || /^\d{8}$/.test(tV)) {
              // 語音不觸發貴賓驗證：請打字輸入「貴賓」再輸入數字
              await reply(event.replyToken, "👑 貴賓專區請打字輸入「貴賓」，再輸入 8 位數字喔。", "travel");
            } else {
            const r = pickReply(transcript);
            if (r.ai) {
              const aiText = await askAi(transcript);
              await reply(event.replyToken, `🎙️「${transcript}」\n\n${aiText || r.text}`, true);
            } else if (r.flex) {
              await reply(event.replyToken, `🎙️「${transcript}」\n點下方對應按鈕就能打開喔！`, true);
            } else {
              await reply(event.replyToken, `🎙️「${transcript}」\n\n${r.text}`, r.quick);
            }
            }
          }
        } catch (err) {
          console.error("audio failed", err.message);
          await reply(event.replyToken,
            "🎙️ 語音讀取失敗，請改用文字告訴我，或點下方按鈕選功能。", true);
        }
      } else if (event.type === "postback") {
        const data = event.postback?.data || "";
        if (data === "切換到生活助手") {
          try { await clearWaits(event.source?.userId||"", "life"); } catch (e) { console.error("zone switch clear failed", e.message); }
          await reply(event.replyToken, "🏞️ 生活助手：找股票（電子股優選10檔）、➕ 新增追蹤（輸入代號加入）、📊 我的追蹤（看效益）、找停車（空位/價格/超商）、找景點（美食+景點各10）、垃圾車班表、法拍屋（預計開拍+透天成交參考）、⛰️ 3D登山地圖（傳位置看3D地形/海拔）、電影情報站（票房/附近影院）。", "life");
          return;
        }
        if (data === "切換到旅遊頻道") {
          try { await clearWaits(event.source?.userId||"", "travel"); } catch (e) { console.error("zone switch clear failed", e.message); }
          await reply(event.replyToken, "✈️ 旅遊頻道：熱門影片、愛旅行、露營趣、居家改造、學料理、小教室、Coupon。", "travel");
          return;
        }
        if (data === "切換到貼圖專區") {
          try { await clearWaits(event.source?.userId||"", "sticker"); } catch (e) { console.error("zone switch clear failed", e.message); }
          await reply(event.replyToken, "🎨 貼圖專區：用你的照片當主角做貼圖，一次 12 張或一次打包 40 張，挑滿 40 打包上架，新手先看貼圖教學。", "sticker");
          return;
        }
        if (data.startsWith("quiz:")) {
          await handleQuiz(event.replyToken, event.source?.userId || "", data);
          return;
        }
        if (data.startsWith("stock:")) {
          await handleStockPostback(event.replyToken, event.source?.userId || "", data);
          return;
        }
        if (data.startsWith("gacha:")) {
          await handleGachaPostback(event.replyToken, event.source?.userId || "", data, event.webhookEventId || null, context);
          return;
        }
        if (data.startsWith("coupon:")) {
          await handleCouponPostback(
            event.replyToken,
            event.source?.userId || "",
            data
          );
          return;
        }
        if (data === "sticker:regen") {
          try { const db = getClient(); const uidR = event.source?.userId || "";
            const stR = await getState(db, uidR); const lg = stR?.data?.lastGen;
            if (!lastGenFresh(lg)) { await reply(event.replyToken, "🎨 上次的選擇已過期（保留 24 小時），請點「🎨 做貼圖」重新選。", "sticker"); return; }
            let photoUrlR = null;
            if (lg.photoPath) photoUrlR = await signStickerImage(lg.photoPath).catch(() => null);
            await handleStickerSubject(event.replyToken, uidR, lg.subject, lg.style, context, lg.mode || "set",
              photoUrlR, event.webhookEventId || null, lg.displayName, lg.sceneMode || null, lg.scene || null);
          } catch (err) { console.error("regen failed", err.message);
            await reply(event.replyToken, "🎨 重生失敗，請稍後再試。", "sticker"); }
          return;
        }
        if (data === "sticker:declinephoto") {
          try { const db = getClient(); const uidD = event.source?.userId || "";
            const prevD = await getState(db, uidD);
            if (prevD) { const { pendingPhotoPath, ...restD } = prevD.data || {};
              await setState(db, uidD, prevD.step || "idle", restD, prevD); }
          } catch (e) { console.error("decline photo failed", e.message);
            await reply(event.replyToken, "📸 剛才連線不穩，請再按一次「不用」。", "sticker"); return; }
          await reply(event.replyToken, "好的，不用這張照片。想做貼圖點「🎨 做貼圖」就好。", "sticker");
          return;
        }
        if (data === "sticker:cancel") {
          try { await clearWaits(event.source?.userId || "", null); }
          catch (e) { console.error("sticker cancel failed", e.message);
            await reply(event.replyToken, "🎨 剛才連線不穩，請再按一次取消。", "sticker"); return; }
          await reply(event.replyToken, "好的，已取消做貼圖。想再做點「🎨 做貼圖」就好。", "sticker");
          return;
        }
        if (data === "sticker:packnext") {
          try {
            const db = getClient();
            const uidN = event.source?.userId || "";
            const stN = await getState(db, uidN);
            const { pack: packN } = await reconcilePack(db, uidN,
              stN?.data?.pack || (stN?.step === "pack" ? stN.data : { selected: [], main: null, tab: null }), stN, { rescue: false });
            if (packN.selected.length !== 40) await handlePackPreview(event.replyToken, uidN, null, packN);
            else if (!packN.main || !packN.selected.includes(packN.main)) await handlePackPreview(event.replyToken, uidN, "main", packN);
            else if (!packN.tab || !packN.selected.includes(packN.tab)) await handlePackPreview(event.replyToken, uidN, "tab", packN);
            else {
              // 「➡️ 下一步：打包下載」與打字「打包下載」同一入口：先命名同意自動上架
              await handlePackDownload(event.replyToken, uidN, stN, packN);
            }
          } catch (err) {
            console.error("packnext failed", err.message);
            await reply(event.replyToken, "📦 進到下一步失敗，請點「📦 打包區」再試一次。", "sticker");
          }
          return;
        }
        if (data.startsWith("sticker:packmove:")) {
          try {
            const db = getClient();
            const uid3 = event.source?.userId || "";
            const st3 = await getState(db, uid3);
            const pack3 = st3?.data?.pack || { selected: [], main: null, tab: null };
            const rest3 = data.slice("sticker:packmove:".length);
            const cut3 = rest3.lastIndexOf(":");
            const target3 = decodeURIComponent(rest3.slice(0, cut3));
            const dir3 = Number(rest3.slice(cut3 + 1));
            // 新卡帶 path（舊預覽卡可連續移動同一張）；舊卡帶數字 index 仍相容
            const idx = /^\d+$/.test(target3) ? Number(target3) : pack3.selected.indexOf(target3);
            const j = idx + dir3;
            if (idx < 0 || j < 0 || idx >= pack3.selected.length || j >= pack3.selected.length) return; // 靜默不跳底
            [pack3.selected[idx], pack3.selected[j]] = [pack3.selected[j], pack3.selected[idx]];
            await setState(db, uid3, st3?.step || "pack", { ...(st3?.data || {}), photos: st3?.data?.photos || [], pack: pack3 }, st3);
            return; // 靜默移動不跳底，可連續移同一張，看順序點查看預覽
          } catch (err) {
            console.error("packmove failed", err.message);
            await reply(event.replyToken, "📦 移動失敗，請輸入「打包」再試。", "sticker");
          }
          return;
        }
        if (data.startsWith("sticker:usephoto:")) {
          try {
            const db = getClient();
            const uid2 = event.source?.userId || "";
            const st2 = await getState(db, uid2);
            const rest2 = data.slice(17);
            const cut2 = rest2.lastIndexOf(":");
            const hasFlow2 = cut2 > 0 && /^[0-9a-f]{12}$/.test(rest2.slice(cut2 + 1));
            const path2 = decodeURIComponent(hasFlow2 ? rest2.slice(0, cut2) : rest2);
            const flow2 = hasFlow2 ? rest2.slice(cut2 + 1) : null;
            // 只准用自己最近上傳的照片，舊卡/偽造 postback 不能簽別人的圖
            const ownPhotos = (st2?.data?.photos || []).map((p) => p.path);
            if (!path2.startsWith(`${uid2}/photo-`) || !ownPhotos.includes(path2)) {
              await reply(event.replyToken, "📸 這張照片已經不在最近上傳清單了，請重新上傳。", "sticker");
              return;
            }
            // 舊卡防復活：帶 flowId 必須同輪且在等照片；沒帶只准直接傳圖的確認卡
            // （pendingPhotoPath 相符），取消後或引導中途的舊 usephoto 一律拒絕
            const flowOk2 = flow2
              ? (st2?.step === "awaiting_photo" && st2?.data?.flowId === flow2 && !flowExpired(st2.data))
              : st2?.data?.pendingPhotoPath === path2;
            if (!flowOk2) {
              await reply(event.replyToken, "📸 這顆照片按鈕已經過期了，請點「🎨 做貼圖」重新開始。", "sticker");
              return;
            }
            const photoUrl2 = await signStickerImage(path2);
            if (!decodeURIComponent(photoUrl2).includes(path2))
              throw new Error(`usephoto signed url mismatch ${path2}`);
            console.log("[sticker] usephoto bound path=", path2);
            const flowId2 = flow2 || newFlowId();
            const { style: _s2, outfit: _o2, scene: _c2, sceneMode: _sm2, pendingPhotoPath: _pp2, ...keep2 } = st2?.data || {};
            const base2 = { ...keep2, mode: keep2.genMode === "pack40" ? "pack40" : "set",
              step: 0, sceneMode: "vignette", flowId: flowId2,
              flowExpiresAt: Date.now() + FLOW_TTL_MS,
              subject: PHOTO_SUBJECT, photoUrl: photoUrl2, photoPath: path2 };
            // 照片一律明確選真人專屬風格，舊卡通風格預選不跳過（同上）。
            await setState(db, uid2, "awaiting_photo_style", { ...base2, __restart: true }, st2);
            await replyMessages(event.replyToken, [{ type: "text",
              text: "📸 好，用這張照片！選一個真人照片專屬風格（保留本人臉型髮型五官）：",
              quickReply: styleQuickReply(true, flowId2) }], false);
          } catch (err) {
            console.error("usephoto failed", err.message);
            await reply(event.replyToken, "📸 照片讀取失敗，請重新上傳。", "sticker");
          }
          return;
        }
        if (data.startsWith("sticker:genmode:")) {
          const parts = data.split(":");
          const flowG = parts[3] && /^[0-9a-f]{12}$/.test(parts[3]) ? parts[3] : null;
          await handleGenMode(event.replyToken, event.source?.userId || "", parts[2], flowG, event.webhookEventId || null);
          return;
        }
        if (data.startsWith("sticker:pick:")) {
          const parts = data.split(":");
          const idx = Number(parts[2]);
          const hasFlow = parts.length > 4 && /^[0-9a-f]{12}$/.test(parts[parts.length - 1]);
          const val = decodeURIComponent(parts.slice(3, hasFlow ? -1 : undefined).join(":") || "");
          await handleStickerPick(event.replyToken, event.source?.userId || "", idx, val, context,
            event.webhookEventId || null, hasFlow ? parts[parts.length - 1] : null);
          return;
        }
        if (data.startsWith("sticker:scenemode:")) {
          // 純白/小景切換已移除：舊切換卡一律重問 5 種情境小景，不生成
          const parts = data.split(":");
          const flowM = parts[3] && /^[0-9a-f]{12}$/.test(parts[3]) ? parts[3] : null;
          await handleStickerPick(event.replyToken, event.source?.userId || "", 2,
            parts[2] === "white" ? "純白背景" : "情境小景模式", context,
            event.webhookEventId || null, flowM);
          return;
        }
        if (data.startsWith("sticker:custom:")) {
          const parts = data.split(":");
          const idx = Number(parts[2]);
          const flowC = parts[3] && /^[0-9a-f]{12}$/.test(parts[3]) ? parts[3] : null;
          try {
            const db = getClient();
            const uidCu = event.source?.userId || "";
            const st = await getState(db, uidCu);
            const okCu = (st?.step === "guided" || st?.step === "awaiting_custom")
              && st?.data?.step === idx && idx === 1
              && flowHeal(st.data, flowC, (st?.step === "guided" || st?.step === "awaiting_custom") && st?.data?.step === idx, "custom") && !flowExpired(st.data);
            if (!okCu) {
              if (!(await resumeFlow(event.replyToken, st)))
                await reply(event.replyToken, "🎨 這顆按鈕已經過期了，請點「🎨 做貼圖」重新開始。", "sticker");
              return;
            }
            await setState(db, uidCu, "awaiting_custom",
              { ...(st?.data || {}), step: idx, flowExpiresAt: Date.now() + FLOW_TTL_MS }, st);
          } catch (err) {
            console.error("custom entry failed", err.message);
            await reply(event.replyToken, "🎨 貼圖大亨暫時無法開啟，請稍後再試。", "sticker");
            return;
          }
          await reply(event.replyToken, "✏️ 請打字輸入你的想法：", false);
          return;
        }

        if (/^sticker:(batchmode|batchtoggle:|batchall|batchclear|batchoff|batchdelete|batchdeleteconfirm|undodelete|packbatchmode|packbatchtoggle:|packbatchall|packbatchclear|packbatchoff|packbatchremove|packbatchremoveconfirm|packundo)/.test(data)) {
          const uidB = event.source?.userId || "";
          try {
            const db = getClient();
            const st = await getState(db, uidB);
            const d = { ...(st?.data || {}) };
            let packB = d.pack || (st?.step === "pack" ? d : { selected: [], main: null, tab: null });
            if (data.startsWith("sticker:packbatch")) {
              const recB = await reconcilePack(db, uidB, packB, st, { rescue: false });
              packB = recB.pack; d.pack = packB;
              d.batchPack = (d.batchPack || []).filter((x) => packB.selected.includes(x));
            }
            const save = async (patch) => setState(db, uidB, st?.step || "idle", { ...d, ...patch }, st);
            const light = async (text, qr) => replyMessages(event.replyToken, [{ type:"text", text, quickReply: qr }], false);
            if (data === "sticker:batchmode") { await save({ batchDel: [] }); await handleMyStickers(event.replyToken, uidB, true); return; }
            if (data === "sticker:batchoff") { await save({ batchDel: [] }); await handleMyStickers(event.replyToken, uidB, false); return; }
            if (data.startsWith("sticker:batchtoggle:")) {
              const path = decodeURIComponent(data.slice(20));
              if (!ownStickerPath(uidB, path)) return;
              const sel = new Set(d.batchDel || []); sel.has(path) ? sel.delete(path) : sel.add(path);
              await save({ batchDel: [...sel] });
              return; // 靜默勾選：不回新訊息就不跳底，張數在按「刪除已勾選」確認時顯示
            }
            if (data === "sticker:batchall" || data === "sticker:batchclear") {
              let sel = [];
              if (data === "sticker:batchall") {
                const sets = await db.select("sticker_sets", `line_user_id=eq.${encodeURIComponent(uidB)}&status=eq.done&select=id&limit=1000`).catch(()=>[]);
                // 全選就是全部（含上限改 12 前的舊圖），不可只選顯示的 12 張，否則刪完更舊的又被擠出來
                const imgs = sets?.length ? await db.select("sticker_images", `set_id=in.(${sets.map(x=>x.id).join(",")})&select=storage_path&order=created_at.desc&limit=1000`).catch(()=>[]) : [];
                sel = (imgs||[]).map(x=>x.storage_path).filter(x=>ownStickerPath(uidB,x));
              }
              await save({ batchDel: sel });
              await light(sel.length ? `☑️ 已全選 ${sel.length} 張，點下方「刪除已勾選」確認刪除。` : "🧹 已清除勾選。", batchDelQR(sel.length)); return;
            }
            if (data === "sticker:batchdelete") {
              const n = (d.batchDel||[]).length;
              if (!n) { await light("還沒勾選任何貼圖，先在上方卡片勾選，或點「全選」。", batchDelQR(0)); return; }
              await light(`確定刪除已勾選的 ${n} 張貼圖嗎？刪掉就沒了、無法復原。`,
                { items:[pb(`✅ 確認刪除${n}張`,"sticker:batchdeleteconfirm","確認批次刪除"),pb("取消","sticker:batchmode","取消批次刪除")] }); return;
            }
            if (data === "sticker:batchdeleteconfirm") {
              const allPaths = [...new Set(d.batchDel||[])].filter(x=>ownStickerPath(uidB,x));
              // available 扭蛋獎品來源圖保護：不刪，獎品池不可指向不存在檔案
              const donatedB = new Set((await listMyDonations(db, uidB))
                .filter((r) => r.status === "available").map((r) => r.source_path));
              const paths = allPaths.filter((x) => !donatedB.has(x));
              const protectedN = allPaths.length - paths.length;
              if (!paths.length) { await light(protectedN
                ? `🎁 勾選的 ${protectedN} 張是扭蛋獎品來源圖，已保護不刪。先撤回捐贈再刪。`
                : "沒有可刪除的勾選貼圖。", batchDelQR(0)); return; }
              await cleanLegacyTrash(db, uidB, d);
              const deleted = await hardDeleteStickers(db, paths);
              const packAfterDel = normalizePack({ selected: (packB.selected || []).filter((x) => !paths.includes(x)),
                main: packB.main, tab: packB.tab, removed: packB.removed });
              await save({ batchDel: [], trash: [], lastTrashBatch: [], __trashReplace: true, pack: packAfterDel });
              await light((deleted.length === paths.length ? `🗑️ 已刪除 ${deleted.length} 張。` : `🗑️ 已刪除 ${deleted.length}/${paths.length} 張，其餘請再試一次。`)
                + (protectedN ? `（${protectedN} 張扭蛋獎品來源圖已保護不刪）` : ""),
                { items:[pb("🗑️ 批次刪除","sticker:batchmode"),...quickReplyItems("sticker")] }); return;
            }
            if (data === "sticker:undodelete") {
              await cleanLegacyTrash(db, uidB, d);
              await save({ trash: [], lastTrashBatch: [], __trashReplace: true });
              await reply(event.replyToken,"🗑️ 刪掉就刪掉了，沒有復原。","sticker"); return;
            }
            if (data === "sticker:packbatchmode") { await save({ batchPack: [] }); await handlePackPreview(event.replyToken, uidB, null, packB, true); return; }
            if (data === "sticker:packbatchoff") { await save({ batchPack: [] }); await handlePackPreview(event.replyToken, uidB, null, packB, false); return; }
            if (data.startsWith("sticker:packbatchtoggle:")) {
              const path = decodeURIComponent(data.slice(24));
              const sel = new Set(d.batchPack || []);
              if (packB.selected.includes(path)) sel.has(path) ? sel.delete(path) : sel.add(path);
              await save({ batchPack: [...sel] });
              return; // 靜默勾選不跳底，張數在確認移除時顯示
            }
            if (data === "sticker:packbatchall" || data === "sticker:packbatchclear") {
              const sel = data === "sticker:packbatchall" ? [...packB.selected] : [];
              await save({ batchPack: sel });
              await light(sel.length ? `☑️ 已全選打包區 ${sel.length} 張，點下方「移除已勾選」確認移除。` : "🧹 已清除勾選。", batchPackQR(sel.length)); return;
            }
            if (data === "sticker:packbatchremove") {
              const sel = [...new Set(d.batchPack||[])].filter(x=>packB.selected.includes(x));
              if (!sel.length) { await light("還沒勾選任何貼圖，先在上方卡片勾選，或點「全選」。", batchPackQR(0)); return; }
              await light(`確定移除已勾選的 ${sel.length} 張嗎？移除就刪掉、無法復原。`,
                { items:[pb(`✅ 確認移除${sel.length}張`,"sticker:packbatchremoveconfirm","確認批次移除"),pb("取消","sticker:packbatchmode","取消批次移除")] }); return;
            }
            if (data === "sticker:packbatchremoveconfirm") {
              const donatedB = new Set((await listMyDonations(db, uidB))
                .filter((r) => r.status === "available").map((r) => r.source_path));
              const sel = [...new Set(d.batchPack||[])]
                .filter(x=>packB.selected.includes(x) && ownPackPath(uidB,x) && !donatedB.has(x));
              if (!sel.length) { await light("沒有可移除的勾選貼圖（扭蛋獎品來源圖受保護）。", batchPackQR(0)); return; }
              packB.selected = packB.selected.filter(x=>!sel.includes(x));
              packB.removed = [...new Set([...(packB.removed || []), ...sel])]; // tombstone：救援不復活
              packB.rescueDone = true; // 用戶已在管理打包區，救援永不再掃回舊圖
              if (sel.includes(packB.main)) packB.main = null;
              if (sel.includes(packB.tab)) packB.tab = null;
              const delB = await hardDeleteStickers(db, sel); // 真刪 pack/ 複製份
              const failB = sel.filter((x) => !delB.includes(x));
              if (failB.length) await hardDeleteStickers(db, failB); // 失敗重刪一次，殘檔由 tombstone 掃除
              await save({ pack: packB, batchPack: [], lastPackRemoved: [] });
              await replyPackLight(event.replyToken, packB, `❌ 已移除 ${sel.length} 張。`); return;
            }
            if (data === "sticker:packundo") {
              await reply(event.replyToken,"❌ 移除就刪掉了，沒有復原。","sticker"); return;
            }
          } catch (err) {
            console.error("batch delete failed", err.message);
            await reply(event.replyToken, "🗑️ 批次操作失敗，請稍後再試。", "sticker").catch(()=>{});
          }
          return;
        }
        if (data.startsWith("sticker:delete:")) {
          const path = decodeURIComponent(data.slice(15));
          const uidDel = event.source?.userId || "";
          try {
            if (!ownStickerPath(uidDel, path)) { await reply(event.replyToken, "這張貼圖無法剔除。", "sticker"); return; }
            const db = getClient();
            const st = await getState(db, uidDel);
            const donatedDel = (await listMyDonations(db, uidDel))
              .some((r) => r.status === "available" && r.source_path === path);
            if (donatedDel) {
              await reply(event.replyToken, "🎁 這張是扭蛋獎品來源圖，已保護不刪。先到「🎰 扭蛋機」撤回捐贈再剔除。", "sticker");
              return;
            }
            await cleanLegacyTrash(db, uidDel, st?.data || {});
            const deleted = await hardDeleteStickers(db, [path]);
            if (!deleted.length) throw new Error("hard delete failed");
            const packDel = normalizePack({ selected: (st?.data?.pack?.selected || []).filter((x) => x !== path),
              main: st?.data?.pack?.main, tab: st?.data?.pack?.tab, removed: st?.data?.pack?.removed });
            await setState(db, uidDel, st?.step || "idle",
              { ...(st?.data || {}), trash: [], lastTrashBatch: [], __trashReplace: true, pack: packDel,
                batchDel: (st?.data?.batchDel || []).filter((x) => x !== path) }, st);
            console.log(`[sticker] delete ok hard=${path}`);
            await replyMessages(event.replyToken, [{ type: "text", text: "🗑️ 已剔除",
              quickReply: { items: quickReplyItems("sticker") } }], false);
            return;
          } catch (err) {
            console.error("sticker delete failed", err.message);
            await reply(event.replyToken, "🗑️ 剔除失敗，請稍後再試。", "sticker");
          }
          return;
        }
        if (data.startsWith("sticker:packpick:") || data.startsWith("sticker:packremove:") || data.startsWith("sticker:main:") || data.startsWith("sticker:tab:")) {
          const kind = data.split(":")[1];
          const path = decodeURIComponent(data.slice(data.indexOf(":", 8) + 1));
          const db = getClient();
          const st = await getState(db, event.source?.userId || "");
          const uidPick = event.source?.userId || "";
          let { pack } = await reconcilePack(db, uidPick,
            st?.data?.pack || (st?.step === "pack" ? st.data : { selected: [], main: null, tab: null }), st, { rescue: false });
          const packPath = path.includes("/pack/") ? path
            : `${uidPick}/pack/${path.split("/").pop()}`;
          // path 嚴格驗 own path 防穿越/偽造：入選只准自己的原圖，
          // 移除/主圖/標籤只准自己的打包路徑且必須在清單內
          if (kind === "packpick" && !ownStickerPath(uidPick, path)) {
            await replyPackLight(event.replyToken, pack, "⚠️ 這張貼圖無法入選。"); return;
          }
          if (kind !== "packpick" && !ownPackPath(uidPick, path)) {
            await replyPackLight(event.replyToken, pack, "⚠️ 這張不在打包區。"); return;
          }
          if ((kind === "main" || kind === "tab") && pack.selected.length !== 40) {
            await handlePackPreview(event.replyToken, uidPick, null, pack); return;
          }
          if (kind === "tab" && !(pack.main && pack.selected.includes(pack.main))) {
            await handlePackPreview(event.replyToken, uidPick, "main", pack); return;
          }
          if (kind === "packremove") {
            // 移除就刪掉：打包複製份真刪，不留、不復原；available 扭蛋來源圖保護不刪。
            // 不在清單（舊卡/救援檔）也一樣寫 tombstone＋刪檔，救援掃描不復活。
            const donatedRm = new Set((await listMyDonations(db, uidPick))
              .filter((r) => r.status === "available").map((r) => r.source_path));
            pack.selected = pack.selected.filter((p) => p !== packPath && p !== path);
            pack.removed = [...new Set([...(pack.removed || []), packPath, path])];
            pack.rescueDone = true; // 用戶已在管理打包區，救援永不再掃回舊圖
            const delTargets = [...new Set([packPath, path])]
              .filter((x) => ownPackPath(uidPick, x) && !donatedRm.has(x));
            const delRm = await hardDeleteStickers(db, delTargets); // 真刪 pack/ 複製份
            const failRm = delTargets.filter((x) => !delRm.includes(x));
            if (failRm.length) await hardDeleteStickers(db, failRm); // 失敗重刪一次，殘檔由 tombstone 掃除
            if (pack.main === packPath || pack.main === path) pack.main = null;
            if (pack.tab === packPath || pack.tab === path) pack.tab = null;
          } else if (kind === "packpick") {
            // 原則（洗歌定案）：入選＝搬到打包區，我的貼圖那張刪掉不要留。
            // 打包區只留複製份；已在打包區又按入選，一樣把我的貼圖原圖刪掉。
            // 原圖真刪，不留、不復原。
            const supaBase = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
            const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
            const headers = key.startsWith("sb_") ? { apikey: key, "Content-Type": "application/json" }
              : { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
            const copyToPack = async () => {
              const cp = await lineFetch(`${supaBase}/storage/v1/object/copy`, {
                method: "POST", headers,
                body: JSON.stringify({ bucketId: "sticker-images", sourceKey: path, destinationKey: packPath }),
              }).catch(() => null);
              if (!cp || !(cp.ok || cp.status === 409)) return false;
              // 409（目的地已存在）不代表那張就是這張圖：驗證目的地真的存在才算成功
              return (await verifyPackPathExists(packPath)) === true;
            };
            const donatedPick = new Set((await listMyDonations(db, uidPick))
              .filter((r) => r.status === "available").map((r) => r.source_path));
            const deleteOriginal = async () => {
              if (!ownStickerPath(uidPick, path) || path === packPath) return false;
              if (donatedPick.has(path)) return false; // 扭蛋獎品來源圖保護，原圖保留
              await Promise.all([
                lineFetch(`${supaBase}/storage/v1/object/sticker-images/${path}`,
                  { method: "DELETE", headers }).catch(() => {}),
                db.rest(`sticker_images?storage_path=eq.${encodeURIComponent(path)}`, { method: "DELETE" }).catch(() => {}),
              ]);
              return true;
            };
            const cleanState = () => {
              const d0 = st?.data || {};
              // 入選只 patch pack，不洗掉進行中的引導（2026-12-24 audit B7/B8）
              return { ...d0, photos: d0.photos || [], pack,
                trash: [], lastTrashBatch: [], __trashReplace: true,
                batchDel: (d0.batchDel || []).filter((x) => x !== path) };
            };
            // 存入後回讀驗證 selected 真的含 packPath 才算入選、才刪原圖；
            // 驗不到重讀重試一次，仍不到明示未完成（原圖留著可重按，不假裝成功）
            const saveAndVerifyPick = async () => {
              pack.removed = (pack.removed || []).filter((x) => x !== packPath && x !== path);
              await setState(db, uidPick, st?.step || "idle", cleanState(), st);
              let back = normalizePack((await getState(db, uidPick))?.data?.pack);
              if (back.selected.includes(packPath)) return back;
              const st2 = await getState(db, uidPick);
              const pack2 = normalizePack(st2?.data?.pack);
              if (!pack2.selected.includes(packPath) && pack2.selected.length < 40) {
                pack2.selected.push(packPath);
                pack2.removed = pack2.removed.filter((x) => x !== packPath);
                await setState(db, uidPick, st2?.step || "idle",
                  { ...(st2?.data || {}), photos: st2?.data?.photos || [], pack: pack2,
                    __trashReplace: true, trash: [], lastTrashBatch: [],
                    batchDel: (st2?.data?.batchDel || []).filter((x) => x !== path) }, st2);
                back = normalizePack((await getState(db, uidPick))?.data?.pack);
              }
              return back.selected.includes(packPath) ? back : null;
            };
            if (pack.selected.includes(packPath) || pack.selected.includes(path)) {
              // 入選是搬移不是開關：重送/連點不能把已入選的移出打包區。
              if (!pack.selected.includes(packPath)) {
                // 舊版複製失敗留下的原圖路徑：先補複製成打包複製份，成功才刪原圖，避免遺失
                if (!(await copyToPack())) {
                  await replyPackLight(event.replyToken, pack, "⚠️ 入選複製失敗，請再按一次入選。");
                  return;
                }
                pack.selected = pack.selected.map((x) => x === path ? packPath : x);
                if (pack.main === path) pack.main = packPath;
                if (pack.tab === path) pack.tab = packPath;
              }
              const verified = await saveAndVerifyPick();
              if (!verified) {
                await replyPackLight(event.replyToken, pack, "⚠️ 入選未完成，請再按一次入選。");
                return;
              }
              pack = verified;
              const deleted = await deleteOriginal();
              console.log(`[sticker] packpick already selected=${pack.selected.length} originalDeleted=${deleted}`);
              await replyPackLight(event.replyToken, pack, "✅ 這張已在打包區，我的貼圖那張已刪掉。");
              return;
            }
            else if (pack.selected.length >= 40) { await replyPackLight(event.replyToken, pack, "📦 已滿，先移除一張。"); return; }
            else {
              // 複製失敗就不入選（原圖留著可重按），絕不把原圖路徑放進打包區兩邊都留
              if (!(await copyToPack())) {
                await replyPackLight(event.replyToken, pack, "⚠️ 入選複製失敗，請再按一次入選。");
                return;
              }
              pack.selected.push(packPath);
              const verified = await saveAndVerifyPick();
              if (!verified) {
                console.error(`[sticker] packpick verify failed path=${packPath} selected=${pack.selected.length}`);
                await replyPackLight(event.replyToken, pack, "⚠️ 入選未完成，請再按一次入選。");
                return;
              }
              pack = verified;
              await deleteOriginal(); // 回讀確認入選後才刪原圖
              console.log(`[sticker] packpick ok selected=${pack.selected.length}`);
              await replyPackLight(event.replyToken, pack, "✅ 已入選。");
              return;
            }
          } else if (!pack.selected.includes(path)) {
            // 舊卡的主圖/標籤路徑已不在打包區（圖已刪）：不把殘留路徑塞回去
            await replyPackLight(event.replyToken, pack, "這張已不在打包區。"); return;
          } else if (kind === "main") { pack.main = path; }
          else { pack.tab = path; }
          const mergedTail = await setState(db, event.source?.userId || "", st?.step || "idle",
            { ...(st?.data || {}), photos: st?.data?.photos || [], pack }, st);
          if (mergedTail?.pack) pack = normalizePack(mergedTail.pack);
          if (kind === "packremove"
              && (pack.selected.includes(packPath) || pack.selected.includes(path))) {
            // 回讀仍在＝併發聯集把移除蓋掉：以最新狀態為 baseline 再移除一次
            const st2 = await getState(db, uidPick);
            const pack2 = normalizePack(st2?.data?.pack);
            pack2.selected = pack2.selected.filter((x) => x !== packPath && x !== path);
            pack2.removed = [...new Set([...pack2.removed, packPath, path])];
            pack2.rescueDone = true;
            if (pack2.main === packPath || pack2.main === path) pack2.main = null;
            if (pack2.tab === packPath || pack2.tab === path) pack2.tab = null;
            const m2 = await setState(db, uidPick, st2?.step || "idle",
              { ...(st2?.data || {}), photos: st2?.data?.photos || [], pack: pack2 }, st2);
            if (m2?.pack) pack = normalizePack(m2.pack);
          }
          if (kind === "main") { await handlePackPreview(event.replyToken, event.source?.userId || "", "tab", pack); return; }
          if (kind === "tab") {
            // 主圖＋標籤＋40 張齊了直接進命名流程：寫中文正式名稱、同意自動上架
            try {
              const uidTab = event.source?.userId || "";
              const stTab = await getState(db, uidTab);
              await handlePackDownload(event.replyToken, uidTab,
                stTab ? { ...stTab, data: { ...(stTab.data || {}), pack } } : stTab, pack);
            } catch (err) {
              console.error("auto pack failed", err.message);
              await reply(event.replyToken, "🏷️ 標籤圖確定！但進命名流程失敗，請點「📦 打包區」再試一次。", "sticker");
            }
            return;
          }
          if (kind === "packremove") {
            console.log(`[sticker] packremove ok selected=${pack.selected.length}`);
            await replyPackLight(event.replyToken, pack, "❌ 已移除"); return;
          }
          // 入選只回一行確認+數量條（滿40帶下一步QR），不跳整列預覽，用戶可在上方舊卡連續入選
          console.log(`[sticker] packpick ok selected=${pack.selected.length}`);
          await replyPackLight(event.replyToken, pack, "✅ 已入選。");
          return;
        }
        if (data.startsWith("sticker:animate:")) {
          // 動態按鈕已移除；舊卡仍可能觸發。做貼圖不用 MiniMax，明示暫停不排入生成。
          await reply(event.replyToken, "🎬 動態貼圖暫停中，先做靜態貼圖吧！點「🎨 做貼圖」開始。", "sticker");
          return;
        }
        if (data.startsWith("sticker:mode:")) {
          // 舊版模式按鈕已停用：不復活舊流程，引導從入口重來
          await reply(event.replyToken, "🎨 這顆是舊版按鈕，已經停用了。請點「🎨 做貼圖」開始，一次一組 12 張。", "sticker");
          return;
        }
        if (data.startsWith("sticker:style:")) {
          const parts = data.split(":");
          const flowS = parts[3] && /^[0-9a-f]{12}$/.test(parts[3]) ? parts[3] : null;
          await handleStickerStyle(event.replyToken, event.source?.userId || "", parts[2] || "", flowS, event.webhookEventId || null);
          return;
        }
        const r = pickReply(data);
        if (r.flex && r.flex.startsWith("category:")) {
          await handleCategory(event.replyToken, context, r.flex.slice(9));
        } else if (r.flex) {
          await handleHotVideos(event.replyToken, context);
        } else if (r.ai) {
          // 未知 postback（舊卡/偽造）：不觸發貴賓、不落 AI，回三區選單
          await reply(event.replyToken, "這個按鈕已經過期了，點下方選一個專區繼續喔！", true);
        } else {
          await reply(event.replyToken, r.text, r.quick);
        }
      }
     } catch (err) {
       // per-event 隔離：單一事件失敗不影響其他事件，webhook 永遠回 200
       console.error("[webhook] event failed", event?.type || null, err.message);
       try { await reply(event.replyToken, "🙏 阿布吉目前用量額度爆了（Supabase 免費額度用完），部分功能暫停中。我們正在處理，恢復後就能正常使用，謝謝你的耐心！", true); } catch {}
     }
    })
  );

  return new Response("ok", { status: 200 });
};
