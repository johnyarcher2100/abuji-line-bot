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
  GUIDED_STEPS, guidedQuickReply, buildSubject, buildPackZip,
} from "./lib/sticker.mjs";
import { findParking, parkingFlex } from "./lib/parking.mjs";
import { findFood, foodFlex } from "./lib/food.mjs";
import { findScenic, scenicFlex } from "./lib/scenic.mjs";
import { findConvenience, convenienceFlex } from "./lib/convenience.mjs";
import { askAi, transcribeAudio } from "./lib/ai.mjs";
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

const TUTORIAL_URL = "https://muse.ai/s/a-bu-ji-zuo-tie-tu-jiao-xue-xnxa6xpf0aixakxx/fwkLFIOYedeU_ZGxKTZAGOEz5Wb09MrcVht803JhuAI";
function quickReplyItems(context = "default") {
  const sets = {
    sticker: [
      { label: "🎨 做貼圖", text: "做貼圖" }, { label: "🖼️ 我的貼圖", text: "我的貼圖" },
      { label: "📦 打包區", text: "打包區" }, { label: "🎰 扭蛋機", text: "扭蛋機" }, { label: "📖 貼圖教學", text: "貼圖教學" },
    ],
    // 排序原則：同功能三件套相鄰（找股票→新增追蹤→我的追蹤），再依選單順序接其他生活功能
    life: [
      { label: "📈 找股票", text: "找股票" }, { label: "➕ 新增追蹤", text: "新增追蹤" },
      { label: "📊 我的追蹤", text: "我的追蹤" }, { label: "🅿️ 找停車", text: "找停車" },
      { label: "🏞️ 找景點", text: "找景點" }, { label: "🚛 垃圾車", text: "垃圾車" },
      { label: "🏠 法拍屋", text: "法拍屋" }, { label: "⛰️ 3D登山地圖", text: "3D登山地圖" },
      { label: "🎬 電影情報站", text: "電影情報站" },
    ],
    stock: [
      { label: "📈 找股票", text: "找股票" }, { label: "➕ 新增追蹤", text: "新增追蹤" },
      { label: "📊 我的追蹤", text: "我的追蹤" }, { label: "🅿️ 找停車", text: "找停車" },
      { label: "🏞️ 找景點", text: "找景點" }, { label: "🚛 垃圾車", text: "垃圾車" },
      { label: "🏠 法拍屋", text: "法拍屋" }, { label: "⛰️ 3D登山地圖", text: "3D登山地圖" },
      { label: "🎬 電影情報站", text: "電影情報站" },
    ],
    travel: [
      { label: "🔥 熱門影片", text: "熱門影片" }, { label: "✈️ 愛旅行", text: "愛旅行" }, { label: "🏕️ 露營趣", text: "露營趣" },
      { label: "🏠 居家改造", text: "居家改造" }, { label: "🍳 學料理", text: "學料理" }, { label: "📚 小教室", text: "小教室" },
      { label: "🎟️ Coupon", text: "coupon" },
    ],
    video: [
      { label: "🔥 熱門影片", text: "熱門影片" }, { label: "✈️ 愛旅行", text: "愛旅行" },
      { label: "🏕️ 露營趣", text: "露營趣" }, { label: "🏠 居家改造", text: "居家改造" },
      { label: "🍳 學料理", text: "學料理" }, { label: "📚 小教室", text: "小教室" },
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
  await setAwaiting(db, userId);
  await reply(replyToken, COUPON_WELCOME, "travel");
  } catch (err) {
    console.error("coupon entry failed", err.message);
    await reply(replyToken, "🎟️ 優惠券中心暫時無法開啟，請稍後再試。", "travel");
  }
}

// awaiting 狀態下輸入 8 位數字 → 先驗 coupon 密碼
async function handleCouponPassword(replyToken, userId, text) {
  const db = getClient();
  const r = await attemptPassword(db, userId, text);
  if (r.ok) {
    await sendWallet(replyToken, db, userId, COUPON_SUCCESS);
  } else if (r.locked) {
    await reply(replyToken, "🔒 密碼錯誤次數太多，請 10 分鐘後再輸入「coupon」重新嘗試。", "travel");
  } else {
    await reply(replyToken, `❌ 密碼不正確，請再輸入一次（還剩 ${r.remaining} 次機會）。`, "travel");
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
    await reply(replyToken, COUPON_WELCOME, "travel");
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
// 照片步驟專用 Quick Reply：一鍵開相簿/相機，不用教用戶找「＋」，也不放會重啟流程的做貼圖鈕
function photoQuickReply() {
  return { items: [
    { type: "action", action: { type: "cameraRoll", label: "🖼️ 從相簿選" } },
    { type: "action", action: { type: "camera", label: "📷 直接拍照" } },
    { type: "action", action: { type: "postback", label: "❌ 取消", data: "sticker:cancel", displayText: "取消" } },
  ]};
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
// 📈 股票優選10檔 + 追蹤起點效益（生活助手；非投資建議，資料源 TWSE/FinMind）
async function handleStockTop10(replyToken, userId) {
  try {
    const db = getClient();
    const prev = userId ? await getState(db, userId).catch(() => null) : null;
    const watch = Object.fromEntries((prev?.data?.stockWatch || []).map((w) => [w.code, w]));
    const data = await fetchStockTop10();
    await replyMessages(replyToken, [
      { type: "text", text: `📈 股票優選10檔（台灣電子股・半年觀察・成本20萬換算）\n資料日 ${data.date}，自 ${data.universeCount} 檔電子股依營收/EPS毛利/法人/技術/估值評分排序，前2名金色優選。卡片只看關鍵數據，點「🔍 詳細分析」展開單股10張細節。\n${STOCK_DISCLAIMER}` },
      stockFlex(data, watch),
    ], "stock");
  } catch (e) {
    console.error("stock top10 failed", e.message);
    await reply(replyToken, "📈 股票資料暫時查不到（資料源忙碌），請稍後再試。", "stock");
  }
}
async function handleStockWatchList(replyToken, userId) {
  try {
    const db = getClient();
    const prev = await getState(db, userId).catch(() => null);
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
    const prev = await getState(db, userId).catch(() => null);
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
    const prev = await getState(db, userId).catch(() => null);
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
    const prev = await getState(db, userId).catch(() => null);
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
async function handleStickerEntry(replyToken, userId) {
  try {
    const db = getClient();
    const [, prev] = await Promise.all([
      ensureStickerUser(db, userId), getState(db, userId).catch(() => null)]);
    // 引導順序（2026-12-21 洗歌定案）：主角 → 風格 → 裝扮 → 場景
    const flowId = newFlowId();
    await setState(db, userId, "guided",
      { step: 0, mode: "set", flowId, flowExpiresAt: Date.now() + FLOW_TTL_MS }, prev);
    await replyMessages(replyToken, [{
      type: "text",
      text: `🎨 歡迎來到貼圖大亨！免費生成專屬貼圖，一次一組 12 張。\n\n${GUIDED_STEPS[0].question}`,
      quickReply: guidedQuickReply(0, flowId),
    }], false);
  } catch (err) {
    console.error("sticker entry failed", err.message);
    await reply(replyToken, "🎨 貼圖大亨暫時無法開啟，請稍後再試。", "sticker");
  }
}

async function handleStickerStyle(replyToken, userId, style, flowId = undefined) {
  try {
    const db = getClient();
    const [, prev] = await Promise.all([
      ensureStickerUser(db, userId), getState(db, userId).catch(() => null)]);
    const data = prev?.data || {};
    const fam = styleFamilyOf(style);
    const rejectExpired = async () => {
      await replyMessages(replyToken, [{ type: "text",
        text: "🎨 這顆風格按鈕已經過期了（上一輪的舊卡），請點「🎨 做貼圖」重新開始。" }], "sticker");
    };
    if (!prev || flowMismatch(data, flowId) || flowExpired(data)) { await rejectExpired(); return; }
    const photoIntent = prev.step === "awaiting_photo_style" || !!data.photoPath
      || data.subject === PHOTO_SUBJECT;
    const inFlow = ["awaiting_photo_style", "awaiting_style", "guided"].includes(prev.step);
    if (!inFlow) { await rejectExpired(); return; }
    // 家族不符/舊版 key：不自動轉換成用戶沒選的卡通化風格，回正確家族選單重選
    const familyOk = photoIntent ? fam === "photo"
      : (data.subject ? (fam === "cartoon" || fam === "legacy") : (fam === "photo" || fam === "cartoon"));
    if (!familyOk) {
      console.log("[sticker] style family mismatch rejected", style, "photoIntent=", photoIntent, "step=", prev.step);
      if (prev.step === "awaiting_photo_style" || prev.step === "awaiting_style") {
        await replyMessages(replyToken, [{ type: "text",
          text: photoIntent
            ? "📸 照片主角只能選真人照片專屬風格喔，請從下面選一個（保留本人臉型髮型五官）："
            : "🎨 卡通主角只能選卡通專屬風格喔，請從下面選一個：",
          quickReply: styleQuickReply(photoIntent, data.flowId) }], false);
      } else {
        const cur = Math.min(Math.max(data.step || 0, 0), GUIDED_STEPS.length - 1);
        await replyMessages(replyToken, [{ type: "text",
          text: `這個風格跟目前主角不合喔，主角不變，請接著選：\n\n${GUIDED_STEPS[cur].question}`,
          quickReply: guidedQuickReply(cur, data.flowId) }], false);
      }
      return;
    }
    const finalStyle = fam === "legacy" ? resolveStyleKey(style, false) : style;
    const flowExpiresAt = Date.now() + FLOW_TTL_MS;
    if ((prev.step === "awaiting_photo_style" || prev.step === "awaiting_style") && data.subject) {
      await setState(db, userId, "guided",
        { ...data, style: finalStyle, step: 1, mode: "set", flowExpiresAt }, prev);
      await replyMessages(replyToken, [{
        type: "text",
        text: `${styleLabel(finalStyle, photoIntent)} 好選擇！\n\n${GUIDED_STEPS[1].question}`,
        quickReply: guidedQuickReply(1, data.flowId),
      }], false);
      return;
    }
    if (prev.step === "guided" && Number.isInteger(data.step) && data.step >= 1 && data.subject) {
      const cur = Math.min(data.step, GUIDED_STEPS.length - 1);
      await setState(db, userId, "guided", { ...data, style: finalStyle, step: cur, flowExpiresAt }, prev);
      await replyMessages(replyToken, [{
        type: "text",
        text: `${photoIntent ? "📸 風格換好了，照片主角不變。" : "風格換好了，主角不變。"}\n\n${GUIDED_STEPS[cur].question}`,
        quickReply: guidedQuickReply(cur, data.flowId),
      }], false);
      return;
    }
    if (prev.step === "guided" && (data.step || 0) === 0 && !data.subject) {
      // 先選風格再選主角：只記下現行家族風格；主角家族不合時在選主角那步丟棄重選
      await setState(db, userId, "guided", { ...data, style: finalStyle, step: 0, mode: "set", flowExpiresAt }, prev);
      await replyMessages(replyToken, [{
        type: "text",
        text: `${styleLabel(finalStyle, fam === "photo")} 好選擇！\n\n${GUIDED_STEPS[0].question}`,
        quickReply: guidedQuickReply(0, data.flowId),
      }], false);
      return;
    }
    await rejectExpired();
  } catch (err) {
    console.error("sticker style failed", err.message);
    await reply(replyToken, "🎨 貼圖大亨暫時無法開啟，請稍後再試。", "sticker");
  }
}

async function handleStickerPick(replyToken, userId, stepIdx, value, context, webhookEventId = null, flowId = undefined) {
  try {
    const db = getClient();
    const [, st] = await Promise.all([
      ensureStickerUser(db, userId), getState(db, userId).catch(() => null)]);
    const data = st?.data || {};
    const restart = async () => {
      await replyMessages(replyToken, [{ type: "text",
        text: "🎨 這顆按鈕已經過期了（上一輪的舊卡或流程已中斷），請點「🎨 做貼圖」重新開始，我不會用殘缺的選擇生成喔。" }], "sticker");
    };
    const stepOk = (st?.step === "guided" || st?.step === "awaiting_custom") && data.step === stepIdx;
    if (!stepOk || flowMismatch(data, flowId) || flowExpired(data)) {
      // 舊卡/狀態遺失/不同輪/過期：絕不帶著殘缺資料往下走
      if (st?.step === "guided" && Number.isInteger(data.step) && !flowMismatch(data, flowId) && !flowExpired(data)) {
        const cur = Math.min(Math.max(data.step, 0), GUIDED_STEPS.length - 1);
        await replyMessages(replyToken, [{ type: "text",
          text: `先接著目前這一步選喔：\n\n${GUIDED_STEPS[cur].question}`,
          quickReply: guidedQuickReply(cur, data.flowId) }], false);
      } else await restart();
      return;
    }
    const cleanValue = String(value || "").trim().slice(0, 80);
    if (!cleanValue) { await restart(); return; }
    value = cleanValue;
    const flowExpiresAt = Date.now() + FLOW_TTL_MS;
    if (stepIdx === 0 && value === "📸 用照片當主角") {
      // 照片主角：清掉所有舊選擇（風格/裝扮/場景），照片確定後必須明確選真人風格
      const { style: _s, outfit: _o, scene: _c, subject: _j, photoPath: _p, photoUrl: _u, ...rest } = data;
      const photos = (Array.isArray(data.photos) ? data.photos : []).slice(0, 5);
      await setState(db, userId, "awaiting_photo",
        { ...rest, mode: "set", step: 0, flowExpiresAt }, st);
      if (photos.length) {
        const urls = await signStickerImages(photos.map((ph) => ph.path)).catch(() => []);
        const bubbles = photos.map((ph, i) => urls[i] ? {
          type: "bubble", size: "kilo",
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
            { type: "text", text: "📸 選一張之前的照片，或直接傳一張新的給我（會保留本人臉型、髮型、五官）：",
              quickReply: photoQuickReply() },
            { type: "flex", altText: "挑一張照片當主角",
              contents: { type: "carousel", contents: bubbles } },
          ], false);
          return;
        }
      }
      await replyMessages(replyToken, [{ type: "text",
        text: "📸 直接傳一張照片給我當主角吧！（會保留本人臉型、髮型、五官，不會變成卡通或動物）",
        quickReply: photoQuickReply() }], false);
      return;
    }
    const key = GUIDED_STEPS[stepIdx].key;
    const nextData = { ...data, [key]: value, mode: "set", flowExpiresAt };
    if (stepIdx === 0) {
      // 卡通/自訂主角：照片欄位清掉；預選的真人風格不適用丟棄重選，卡通/舊版風格保留
      delete nextData.photoPath; delete nextData.photoUrl;
      const fam = styleFamilyOf(nextData.style);
      if (fam === "photo" || !fam) delete nextData.style;
      else if (fam === "legacy") nextData.style = resolveStyleKey(nextData.style, false);
      if (!nextData.style) {
        await setState(db, userId, "awaiting_style", { ...nextData, step: 0 }, st);
        await replyMessages(replyToken, [{ type: "text",
          text: `${value} 好選擇！\n\n🎨 再選一個卡通專屬風格：`,
          quickReply: styleQuickReply(false, data.flowId) }], false);
        return;
      }
      nextData.step = 1;
      await setState(db, userId, "guided", nextData, st);
      await replyMessages(replyToken, [{ type: "text",
        text: `${value} 好選擇！\n\n${GUIDED_STEPS[1].question}`,
        quickReply: guidedQuickReply(1, data.flowId) }], false);
      return;
    }
    if (stepIdx < GUIDED_STEPS.length - 1) {
      const next = stepIdx + 1;
      nextData.step = next;
      await setState(db, userId, "guided", nextData, st);
      await replyMessages(replyToken, [{ type: "text",
        text: `${value} 好選擇！\n\n${GUIDED_STEPS[next].question}`,
        quickReply: guidedQuickReply(next, data.flowId) }], false);
      return;
    }
    // 最後一步（場景）：完整性閘門，缺主角/風格/裝扮/場景或家族不符都不生成
    const photoIntent = nextData.subject === PHOTO_SUBJECT || !!nextData.photoPath;
    const missing = !nextData.subject || !nextData.style || !nextData.outfit || !nextData.scene;
    if (missing) {
      console.error("[sticker] guided final incomplete, refused", JSON.stringify({
        hasSubject: !!nextData.subject, style: nextData.style || null,
        hasOutfit: !!nextData.outfit, hasScene: !!nextData.scene, photoIntent }));
      await restart();
      return;
    }
    const fam = styleFamilyOf(nextData.style);
    if (photoIntent && fam !== "photo") {
      // 照片主角卻是卡通/舊版風格：回真人風格選單重選，絕不自動轉換卡通化
      await setState(db, userId, "awaiting_photo_style", { ...nextData, step: 1 }, st);
      await replyMessages(replyToken, [{ type: "text",
        text: "📸 照片主角需要選真人照片專屬風格喔（保留本人長相），請選一個，選完接著選裝扮：",
        quickReply: styleQuickReply(true, data.flowId) }], false);
      return;
    }
    if (!photoIntent && fam !== "cartoon" && fam !== "legacy") {
      await setState(db, userId, "awaiting_style", { ...nextData, step: 0 }, st);
      await replyMessages(replyToken, [{ type: "text",
        text: "🎨 卡通主角需要選卡通專屬風格喔，請選一個，選完接著選裝扮：",
        quickReply: styleQuickReply(false, data.flowId) }], false);
      return;
    }
    let photoUrl = null;
    if (photoIntent) {
      if (nextData.photoPath) photoUrl = await signStickerImage(nextData.photoPath).catch(() => null);
      if (!photoUrl) photoUrl = nextData.photoUrl || null;
      if (!photoUrl) {
        await setState(db, userId, "awaiting_photo",
          { ...nextData, subject: PHOTO_SUBJECT, step: 0, photoPath: null, photoUrl: null }, st);
        await replyMessages(replyToken, [{ type: "text",
          text: "📸 找不到你剛才的照片了，請再傳一次照片給我，我不會用卡通主角代替喔。",
          quickReply: photoQuickReply() }], false);
        return;
      }
    }
    const finalStyle = fam === "legacy" ? resolveStyleKey(nextData.style, false) : nextData.style;
    console.log("[sticker] guided final subject=", nextData.subject, "style=", finalStyle,
      "outfit=", nextData.outfit, "scene=", nextData.scene, "photoMode=", !!photoUrl);
    const displayName = [photoIntent ? "📸 照片主角" : nextData.subject,
      styleLabel(finalStyle, photoIntent), nextData.outfit, nextData.scene].join("・");
    await handleStickerSubject(replyToken, userId, buildSubject(nextData), finalStyle, context, "set", photoUrl, webhookEventId, displayName);
  } catch (err) {
    console.error("sticker pick failed", err.message);
    await reply(replyToken, "🎨 貼圖大亨暫時無法開啟，請稍後再試。", "sticker");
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
function ownStickerPath(uid,path){return !!uid&&path.startsWith(uid+"/")&&!path.includes("/pack/")&&!path.split("/").pop().startsWith("photo-");}

// ── 打包區校正（2026-12-20 洗歌實測：沒圖卻顯示 7/40）──
// 數量來源是 state.data.pack.selected 路徑陣列，圖檔被刪（我的貼圖真刪/孤兒清理/
// 舊版原圖路徑殘留）後路徑還在，預覽簽不到圖就跳過卡片、數字卻照算。
// 開打包區先向 Storage 核對每個路徑真的存在，不存在的殘留清掉並存回；
// 查詢失敗（暫時性）絕不亂刪，保留原清單。主圖/標籤不在清單內一併清掉。
// [pack-reconcile:start]
function normalizePack(raw) {
  const selected = [...new Set((Array.isArray(raw?.selected) ? raw.selected : [])
    .filter((x) => typeof x === "string" && x.includes("/")))];
  return { selected,
    main: selected.includes(raw?.main) ? raw.main : null,
    tab: selected.includes(raw?.tab) ? raw.tab : null };
}
async function listStoragePaths(prefix) {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_")
    ? { apikey: key, "Content-Type": "application/json" }
    : { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const r = await lineFetch(`${base}/storage/v1/object/list/sticker-images`, {
    method: "POST", headers,
    body: JSON.stringify({ prefix, limit: 1000 }),
  });
  if (!r.ok) throw new Error(`storage list ${r.status}`);
  const rows = await r.json();
  return (rows || []).filter((f) => f.name?.endsWith(".png")).map((f) => prefix + f.name);
}
async function reconcilePack(db, userId, rawPack, st = null) {
  let pack = normalizePack(rawPack);
  let removed = 0;
  if (pack.selected.length) {
    const prefixes = [...new Set(pack.selected.map((x) => x.slice(0, x.lastIndexOf("/") + 1)))];
    try {
      const lists = await Promise.all(prefixes.map((pfx) => listStoragePaths(pfx)));
      const existing = new Set(lists.flat());
      const kept = pack.selected.filter((x) => existing.has(x));
      removed = pack.selected.length - kept.length;
      pack = normalizePack({ selected: kept, main: pack.main, tab: pack.tab });
    } catch (e) {
      console.error("[sticker] pack reconcile list failed, keep as-is", e.message);
      return { pack, removed: 0, verified: false };
    }
  }
  const before = JSON.stringify(normalizePack(rawPack));
  if (JSON.stringify(pack) !== before || removed) {
    const baseData = (st?.step === "pack" && !st?.data?.pack) ? {} : { ...(st?.data || {}) };
    await setState(db, userId, st?.step || "pack",
      { ...baseData, pack,
        batchPack: (baseData.batchPack || []).filter((x) => pack.selected.includes(x)) }, st)
      .catch((e) => console.error("[sticker] pack reconcile save failed", e.message));
    console.log(`[sticker] pack reconcile kept=${pack.selected.length} removed=${removed}`);
  }
  return { pack, removed, verified: true };
}
// [pack-reconcile:end]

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
  const stPack = await getState(dbPack, userId).catch(() => null);
  const rawPack = packOverride || stPack?.data?.pack
    || (stPack?.step === "pack" ? stPack.data : { selected: [], main: null, tab: null });
  const { pack, removed: packRemoved } = await reconcilePack(dbPack, userId, rawPack, stPack);
  if (stage && pack.selected.length < 40) stage = null; // 校正後不滿 40，不進選主圖/標籤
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
    bubbles.push({ type: "bubble", size: "kilo",
      hero: { type: "image", url, size: "full", aspectRatio: "1:1", aspectMode: "fit",
        backgroundColor: "#FFFFFF", action: { type: "uri", label: "看大圖", uri: url } },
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
        : `📦 打包預覽：已選 ${pack.selected.length}/40 張。${packRemoved ? `（已清掉 ${packRemoved} 張不存在的殘留）` : ""}左右滑確認，⬅️➡️ 調順序，不喜歡按「❌ 移除」。` +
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

async function handleMyStickers(replyToken, userId, batch = false) {
  try {
    const db = getClient();
    const stMine = await getState(db, userId).catch(() => null);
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
      if (ageMs > 10 * 60 * 1000) {
        await reply(replyToken, "🎨 上次貼圖生成逾時了，請點「🎨 做貼圖」再試一次。", "sticker");
      } else {
        await reply(replyToken, "🎨 貼圖還在生成中，約 1 分鐘後再點「🖼️ 我的貼圖」取得。", "sticker");
      }
      return;
    }
    if (sets[0].status === "failed" && !sets.some((x) => x.status === "done")) {
      await reply(replyToken, "🎨 上次貼圖生成失敗，請點「🎨 做貼圖」再試一次。", "sticker");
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
          .filter((pp) => ownStickerPath(userId, pp) && !inPack.has(pp));
        if (orphans.length) {
          const gone = await hardDeleteStickers(db, orphans);
          console.log(`[sticker] orphan cleanup deleted=${gone.length}/${orphans.length}`);
        }
      } catch (e) { console.error("[sticker] orphan cleanup failed", e.message); }
    }
    if (!urls.length) {
      await reply(replyToken, totalImgs
        ? "🖼️ 貼圖讀取失敗，請稍後再試。"
        : "🖼️ 我的貼圖目前是空的（0 張）。點下方「🎨 做貼圖」做第一組吧！", "sticker");
      return;
    }
    const bubbles = urls.slice(0, 12).map(({ url: u, prompt, path }, i) => ({
      type: "bubble", size: "kilo",
      hero: { type: "image", url: u, size: "full", aspectRatio: "1:1", aspectMode: "fit",
        backgroundColor: "#FFFFFF", action: { type: "uri", label: "看大圖", uri: u } },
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
    const latestNote = sets[0].status === "failed"
      ? "⚠️ 你最新一組生成失敗了，下面是之前完成的。想再試點「🎨 做貼圖」。\n"
      : (sets[0].status === "generating" || sets[0].status === "pending")
        ? "🎨 你最新一組還在生成中，下面是之前完成的，約 1 分鐘後再點「🖼️ 我的貼圖」。\n" : "";
    await replyMessages(replyToken, [
      { type: "text", text: batch
        ? `🗑️ 批次刪除模式：左右滑勾選不要的（已勾 ${batchSel.length} 張），勾完點下方「刪除已勾選」確認後一次真刪、無法復原。`
        : `${latestNote}🖼️ 最新一組貼圖在這裡（共 ${bubbles.length} 張，上限 12 張），左右滑看。喜歡的按「✅ 入選」搬進打包區保留；沒入選的不用刪，下次做新的一組會直接換掉。` },
      ...carousels.map((c, i) => i === carousels.length - 1
        ? { ...c, quickReply: batch ? batchDelQR(batchSel.length)
            : { items: quickReplyItems("sticker") } } : c),
    ]);
  } catch (err) {
    console.error("my stickers failed", err.message);
    await reply(replyToken, "🖼️ 貼圖讀取失敗，請稍後再試。", "sticker").catch(() => {});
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
      backgroundColor: "#FFFFFF", action: { type: "uri", label: "看大圖", uri: url } },
    body: { type: "box", layout: "vertical", contents: [
      { type: "text", text: title, weight: "bold", size: "md", wrap: true },
      { type: "text", text: sub || " ", size: "xs", color: "#888888", wrap: true } ] },
    footer: { type: "box", layout: "vertical", spacing: "sm", contents: buttons.map((b) => ({
      type: "button", style: b.primary ? "primary" : "secondary", height: "sm",
      action: { type: "postback", label: b.label, data: b.data, ...(b.text ? { displayText: b.text } : {}) } })) } };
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
          const gs = await getGachaSettings(db).catch(() => null);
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
        st?.data?.pack || { selected: [], main: null, tab: null }, st);
      const packPath = `${userId}/pack/gacha-${prize.id}.png`;
      if (pack.selected.includes(packPath)) {
        await replyPackLight(replyToken, pack, "✅ 這張已在打包區。"); return;
      }
      if (pack.selected.length >= 40) {
        await replyPackLight(replyToken, pack, "📦 已滿，先移除一張。"); return;
      }
      const ok = await copyStickerObject(prize.storage_path, packPath);
      pack.selected.push(ok ? packPath : prize.storage_path);
      await setState(db, userId, st?.step || "idle", { ...(st?.data || {}), pack }, st);
      await replyPackLight(replyToken, pack, "✅ 收藏已入選。"); // 一行確認+數量，滿40自動帶下一步QR，不跳整列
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
async function handleStickerSubject(replyToken, userId, subject, style, context, mode = "single", photoUrl = null, webhookEventId = null, displayName = null) {
  if (!String(subject || "").trim() || String(subject).trim().startsWith("場景裝飾")) {
    console.log("[sticker] refuse generate: subject missing/scene-only", String(subject || "").slice(0, 60));
    await reply(replyToken, "🎨 主角選擇遺失了，我先不生成以免做錯主角。請點「🎨 做貼圖」重新選一次。", "sticker").catch(() => {});
    return;
  }
  const fam = styleFamilyOf(style);
  if (photoUrl && fam !== "photo") {
    // 照片主角配卡通/舊版/未知風格：停止，絕不自動轉換成未選的卡通化
    console.log("[sticker] refuse generate: photo with non-photo style", style);
    await reply(replyToken, "📸 照片主角需要真人照片專屬風格，這次先不生成以免變卡通。請點「🎨 做貼圖」重新選一次。", "sticker").catch(() => {});
    return;
  }
  if (!photoUrl && fam === "photo") {
    await reply(replyToken, "📸 照片不見了，請重新上傳一張主角照片，我再接著做，不會用卡通主角代替。", "sticker").catch(() => {});
    return;
  }
  if (!photoUrl && !fam) {
    await reply(replyToken, "🎨 風格選擇遺失了，我先不生成以免做錯。請點「🎨 做貼圖」重新選一次。", "sticker").catch(() => {});
    return;
  }
  if (fam === "legacy") style = resolveStyleKey(style, false);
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
    if (recent?.[0] && Date.now() - new Date(recent[0].created_at).getTime() < 2 * 60 * 1000
        && recent[0].status !== "failed") {
      console.log("[sticker] duplicate trigger skipped (recent)", subject);
      await replyMessages(replyToken, [{ type: "text",
        text: "🎨 已經在生成中了，約 1–2 分鐘後點「🖼️ 我的貼圖」取得。" }], "sticker").catch(() => {});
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
          prompt: photoUrl ? `【真人照片主角】${subject}` : subject,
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
      && Math.abs(new Date(x.created_at).getTime() - myAt) < 2 * 60 * 1000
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
        await clearState(db, userId, cur);
    } catch (e) { console.error("clear guided after insert failed", e.message); }
  } catch (err) {
    console.error("sticker set create failed", err.message);
    await reply(replyToken, "🎨 生成啟動失敗，這次沒有開始生成，你的選擇還在，請稍後再按一次場景。", "sticker").catch(() => {});
    return;
  }
  await replyMessages(replyToken, [{
    type: "text",
    // 確認訊息只顯示用戶選的名稱，絕不把 prompt/場景規則等內部文字顯示給用戶
    text: `🎨 收到！正在幫你生成「${displayName || "自訂主角"}」貼圖（${mode === "set" ? "一組 12 張" : "2 張"}），約 1–2 分鐘後點「🖼️ 我的貼圖」就能取得。\n提醒：「我的貼圖」只留最新 12 張，這組完成會換掉還沒入選的舊圖；已入選打包區的會保留。`,
  }], "sticker").catch(() => {});
  if (!setId) return;
  try {
    const site = (process.env.URL || "https://abuji-line-bot.netlify.app").replace(/\/+$/, "");
    const res = await lineFetch(`${site}/.netlify/functions/sticker-generate-background`, {
      method: "POST",
      headers: { "Content-Type": "application/json",
                 "x-internal-key": process.env.ADMIN_PASSWORD || "" },
      body: JSON.stringify({ setId, userId, style, subject, mode, photoUrl }),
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
        buildHotVideosCarousel(videos, hot.altText || "熱門影片", hot.moreCard || null),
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
      const vipIds = ((replies.vip || {}).videos || [])
        .map(youtubeId)
        .filter(Boolean);
      const videos = await fetchPlaylistVideosWithDetails(
        cat.playlistId,
        cat.limit || 6,
        vipIds
      );
      if (!videos.length) {
        await reply(replyToken, `🎬 ${name}\n${cat.playlistUrl || ""}`, "travel");
        return;
      }
      await replyFlex(
        replyToken,
        buildHotVideosCarousel(videos, cat.altText || name, cat.moreCard || null),
        `🎬 ${name}的影片來了！左右滑動挑喜歡的，最後一格「其他影片」有完整播放清單。\n想看別的分類，點下方按鈕切換。`
      );
    } catch (err) {
      console.error("category videos failed", name, err.message);
      await reply(replyToken, `🎬 ${name}\n${cat.playlistUrl || ""}`, "travel");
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
      const urls = vip.videos || [];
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

  // 1.5 貴賓專區謎題
  const vip = replies.vip || {};
  if (normalize(raw) === "貴賓") {
    return { text: vip.question || "請輸入 8 個數字", quick: "travel" };
  }
  if (/^\d{8}$/.test(normalize(raw))) {
    if (normalize(raw) === String(vip.answer || "")) {
      return { flex: "vip", quick: false };
    }
    return { text: vip.wrong || "日期不正確", quick: "travel" };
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
    return new Response("bad json", { status: 400 });
  }

  // LINE 的 Verify 請求 events 是空陣列，直接回 200
  const events = body.events || [];
  await Promise.all(
    events.map(async (event) => {
      if (!event.replyToken) return;
      if (event.type === "follow") {
        await reply(event.replyToken, replies.greeting, true);
      } else if (event.type === "message" && event.message?.type === "image") {
        const uid = event.source?.userId || "";
        try {
          const db = getClient();
          const st = await getState(db, uid).catch(() => null);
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
          const baseData = { ...prevData, photos,
            subject: PHOTO_SUBJECT, photoUrl, photoPath, photoMessageId: event.message.id };
          if (st?.step === "awaiting_photo" || st?.step === "awaiting_photo_style") {
            // 照片一律重新明確選真人專屬風格：舊的卡通風格預選不得跳過這步，
            // 否則用戶沒選 Q版/黏土也會被轉成對應真人卡通化風格（2026-12-23 洗歌回報）。
            // 舊裝扮/場景也清掉，避免殘留選擇混進這一輪。
            const { style: _os, outfit: _oo, scene: _oc, ...photoBase } = baseData;
            await setState(db, uid, "awaiting_photo_style",
              { ...photoBase, mode: "set", step: 0, flowExpiresAt: Date.now() + FLOW_TTL_MS }, st);
            await replyMessages(event.replyToken, [{
              type: "text", text: "📸 收到照片！先選一個真人照片專屬風格（一組 12 張，保留本人長相）：",
              quickReply: styleQuickReply(true, prevData.flowId),
            }], false);
          } else {
            // 不是在等照片時傳圖進來：先存最近 5 張並確認，不直接劫持目前流程，
            // 也不洗掉進行中的引導/等待（2026-12-24 audit F8/F9）
            await setState(db, uid, st?.step || "idle",
              { ...prevData, photos, pendingPhotoPath: photoPath }, st);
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
          if (st?.data?.locIntent && stateFresh(st, LOC_WAIT_TTL_MS)) intent = st.data.locIntent;
          // 意圖用過就清（所有 intent），下次傳位置不會重複舊意圖
          if (st?.data?.locIntent)
            await setState(getClient(), locUserId, st.step || "idle",
              { ...st.data, locIntent: null, garbageAwait: intent === "garbage" ? st.data.garbageAwait : false }, st);
        } catch {}
        if (intent === "garbage") {
          try {
            const db=getClient();
            const prev=locSt || await (async () => { await ensureStickerUser(db,locUserId); return getState(db,locUserId).catch(()=>null); })();
            const addr=event.message.address||"我的位置";
            await setState(db,locUserId,prev?.step||"idle",{...(prev?.data||{}),locIntent:null,garbage:{address:addr,lat:event.message.latitude,lng:event.message.longitude}});
            await reply(event.replyToken, await garbageReport(addr,event.message.latitude,event.message.longitude), "life");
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
          await replyMessages(event.replyToken, msgs, "life");
        }
      } else if (event.type === "message" && event.message?.type === "text") {
        const userId = event.source?.userId || "";
        const rawText = normalize(event.message.text);
        // 選單/功能指令優先於所有等待狀態：先清掉位置意圖，避免之後傳位置被舊意圖誤判
        const MENU_COMMANDS = ["分享好友","找景點","景點","附近景點","找景點去玩","找美食","美食","附近吃的","找吃的","吃什麼","找停車","停車","停車場","找車位","管理者","coupon","Coupon","COUPON","優惠券","打包","打包區","打包下載","打包狀態","我的貼圖","貼圖教學","教學","做貼圖","貼圖","貼圖大亨","功能","選單","熱門影片","愛旅行","小教室","居家改造","學料理","露營趣","貴賓","垃圾車","換住址","電影情報站","電影","看電影","票房TOP10","票房top10","票房Top10","票房","電影票房","附近電影院","電影院","找電影院","扭蛋機","扭蛋","抽扭蛋","我的收藏","收藏","開啟扭蛋","關閉扭蛋","扭蛋管理","法拍屋","法拍","找法拍","找股票","股票優選","股票","優選10檔","我的追蹤","追蹤清單","新增追蹤","加追蹤","3D登山地圖","登山地圖","3D地圖"];
        const isMenuCommand = MENU_COMMANDS.includes(rawText) || /^(?:查股票|股票)\s*[0-9]{4,6}[A-Z]?$/i.test(rawText);
        if (isMenuCommand && userId) {
          // 選單指令優先於所有等待：清位置意圖/垃圾車/貼圖自訂等待與密碼等待，
          // 避免之後的文字或位置被舊等待誤判（pack/photos/已存住址保留）。
          try { const db=getClient(); const [prev,u0]=await Promise.all([getState(db,userId).catch(()=>null),getUser(db,userId).catch(()=>null)]);
            const locCmd = ["找景點","景點","附近景點","找景點去玩","找美食","美食","附近吃的","找吃的","吃什麼","找停車","停車","停車場","找車位","附近電影院","電影院","找電影院","垃圾車","換住址","法拍屋","法拍","找法拍","3D登山地圖","登山地圖","3D地圖"].includes(rawText);
            if (prev && (prev.data?.locIntent || prev.data?.garbageAwait || prev.data?.gachaAdminAwait || ["awaiting_custom","awaiting_subject","awaiting_stock_code"].includes(prev.step))) {
              await setState(db,userId,["awaiting_custom","awaiting_subject","awaiting_stock_code"].includes(prev.step)?"idle":(prev.step||"idle"),
                {...(prev.data||{}),locIntent:locCmd?(prev.data?.locIntent||null):null,garbageAwait:false,gachaAdminAwait:null,stockAwaitUntil:null});
            }
            if (rawText !== "管理者" && isAwaitingAdmin(u0)) await clearAwaitingAdmin(db,userId).catch(()=>{});
            if (!["coupon","Coupon","COUPON","優惠券"].includes(rawText) && isAwaiting(u0)) await upsertUser(db,userId,{awaiting_until:null}).catch(()=>{});
          } catch {}
        }
        // 取消：清掉所有等待狀態，不當成密碼/住址/自訂輸入
        if (isCancelText(rawText) && userId) {
          try { const db=getClient(); const prev=await getState(db,userId).catch(()=>null);
            if (prev) await setState(db,userId,"idle",keptStateData(prev.data||{}));
            const u0=await getUser(db,userId).catch(()=>null);
            if (isAwaitingAdmin(u0)) await clearAwaitingAdmin(db,userId).catch(()=>{});
            if (isAwaiting(u0)) await upsertUser(db,userId,{awaiting_until:null}).catch(()=>{});
          } catch {}
          await reply(event.replyToken, "好的，已取消目前的操作。需要什麼再點下方按鈕，或直接打字問我喔！", true);
          return;
        }
        // 分享好友：給加好友連結 + 一鍵分享
        if (rawText === "分享好友") {
          await reply(event.replyToken,
            "📤 把阿布吉分享給好友吧！\n\n加好友連結：\nhttps://line.me/R/ti/p/@601utkfi\n\n一鍵分享給 LINE 好友：\nhttps://line.me/R/share?text=%E9%98%BF%E5%B8%83%E5%90%89%20LINE%20%E6%A9%9F%E5%99%A8%E4%BA%BA%EF%BC%9A%E7%9C%8B%E5%BD%B1%E7%89%87%E3%80%81%E9%A0%98%E5%84%AA%E6%83%A0%E5%88%B8%EF%BC%8C%E5%8A%A0%E5%A5%BD%E5%8F%8B%20%F0%9F%91%89%20https%3A//line.me/R/ti/p/%40601utkfi", true);
          return;
        }
        if (["找景點", "景點", "附近景點", "找景點去玩"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId).catch(()=>null)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"scenic"},prev); } catch {}
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🏞️ 傳位置，給你附近美食 10＋景點 10（含照片/距離/導航）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }
        if (["找美食", "美食", "附近吃的", "找吃的", "吃什麼"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId).catch(()=>null)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"scenic"},prev); } catch {}
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🏞️ 傳位置，給你附近美食 10＋景點 10（含照片/距離/導航）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }
        if (["找停車", "停車", "停車場", "找車位"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId).catch(()=>null)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"parking"},prev); } catch {}
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🅿️ 傳位置，給你最近 10 個有空位停車場（價格/當日上限）＋10 間超商（廁所/ATM）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }

        if (["法拍屋", "法拍", "找法拍"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId).catch(()=>null)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"auction"},prev); } catch {}
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "🏠 傳位置，給你該縣市預計開拍法拍屋 10 間（2-4拍、點交、全部產權）＋近期透天成交參考 10 筆（實價登錄、備註未標親友/特殊關係）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }
        if (["3D登山地圖", "登山地圖", "3D地圖"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId).catch(()=>null)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"hiking"},prev); } catch {}
          await replyMessages(event.replyToken, [{
            type: "text",
            text: "⛰️ 傳位置，給你 3D 地形地圖（目前海拔＋附近山峰，可旋轉縮放）：",
            quickReply: { items: [{ type: "action", action: { type: "location", label: "📍 傳送位置" } }] },
          }], false);
          return;
        }
        if (["電影情報站", "電影", "看電影"].includes(rawText)) {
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
            ], "life");
          } catch (e) { console.error("box office failed", e.message); await reply(event.replyToken, "🎬 票房資料暫時查不到，請稍後再試。", "life"); }
          return;
        }
        if (["附近電影院", "電影院", "找電影院"].includes(rawText)) {
          try { const db=getClient(); const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId).catch(()=>null)]);
            await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"movie"},prev); } catch {}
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
            const stA = await getState(getClient(), userId).catch(() => null);
            if ((stA?.data?.stockAwaitUntil || 0) > Date.now() && stA?.step !== "awaiting_custom") {
              await handleStockAddCode(event.replyToken, userId, rawText.toUpperCase());
              return;
            }
          } catch {}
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
            const [,prev]=await Promise.all([ensureStickerUser(db,userId),getState(db,userId).catch(()=>null)]);
            const saved=prev?.data?.garbage;
            if (rawText==="垃圾車" && saved?.lat) {
              await reply(event.replyToken, await garbageReport(saved.address,saved.lat,saved.lng), "life");
            } else {
              await setState(db,userId,prev?.step||"idle",{...(prev?.data||{}),locIntent:"garbage",garbageAwait:true},prev);
              await replyMessages(event.replyToken,[{type:"text",text:"🚛 輸入住址（縣市+區+路名+號）或傳位置，查整週班表＋即時狀態，住址會存起來。",quickReply:{items:[{type:"action",action:{type:"location",label:"📍 傳送位置"}}]}}],false);
            }
          } catch(e){ console.error("garbage failed",e.message); await reply(event.replyToken,"🚛 垃圾車查詢失敗，請稍後再試。","life"); }
          return;
        }
        // 新增追蹤等待中輸入非代號：引導重輸，不落入密碼/AI（問句除外，讓 AI 回答）
        if (userId && !isQuestionLike(rawText)) {
          try {
            const stA = await getState(getClient(), userId).catch(() => null);
            if ((stA?.data?.stockAwaitUntil || 0) > Date.now()
                && !["awaiting_custom","guided","awaiting_photo","awaiting_style","awaiting_photo_style"].includes(stA?.step)) {
              await replyMessages(event.replyToken, [{ type: "text",
                text: "➕ 請輸入股票代號（4-6 碼數字，例：2330），或點下方範例；不想加了點「❌ 取消」。",
                quickReply: stockAddQuickReply() }], false);
              return;
            }
          } catch {}
        }
        // 管理者入口：輸入管理密碼後給後台連結
        if (rawText === "管理者" && userId) {
          try {
            await setAwaitingAdmin(getClient(), userId);
            await reply(event.replyToken, "🔐 請輸入管理者密碼：", "travel");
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
            getUser(getClient(), userId).catch(() => null),
            getState(getClient(), userId).catch(() => null),
          ]);
        }
        // 做貼圖引導文字優先於密碼等待：引導選項/自訂內容不被管理者/扭蛋/coupon 密碼吃掉
        if (userId && !isMenuCommand && cachedState
            && ["guided","awaiting_custom","awaiting_photo","awaiting_style","awaiting_photo_style"].includes(cachedState.step)) {
          try {
            const stG = cachedState;
            if (stG.step === "awaiting_custom" && !isQuestionLike(rawText)
                && stateFresh(stG, STICKER_WAIT_TTL_MS)) {
              await handleStickerPick(event.replyToken, userId, stG.data?.step || 0,
                event.message.text.trim(), context, event.webhookEventId || null);
              return;
            }
            if (stG.step === "guided" && GUIDED_STEPS[stG.data?.step]?.options.includes(rawText)) {
              await handleStickerPick(event.replyToken, userId, stG.data.step, rawText, context, event.webhookEventId || null);
              return;
            }
            if (stG.step === "awaiting_photo_style" || stG.step === "awaiting_style") {
              const styleKey = Object.entries(STYLES).find(([, v]) =>
                normalize(v.label) === rawText || normalize(v.label.replace(/^\S+\s*/, "")) === rawText)?.[0];
              if (styleKey) { await handleStickerStyle(event.replyToken, userId, styleKey); return; }
            }
            if (stG.step === "guided" && !isQuestionLike(rawText) && rawText.length <= 80) {
              // 引導中直接打字＝自訂這一格（主角/裝扮/場景），文案本來就說可以自己打字
              await handleStickerPick(event.replyToken, userId, stG.data.step,
                event.message.text.trim(), context, event.webhookEventId || null);
              return;
            }
          } catch (err) { console.error("guided priority text route failed", err.message); }
        }
        if (userId) {
          const u = cachedUser;
          if (isAwaitingAdmin(u)) {
            const adminPw = process.env.ADMIN_PASSWORD || "";
            const ok = adminPw && event.message.text.trim() === adminPw;
            if (ok) {
              await clearAwaitingAdmin(getClient(), userId).catch(() => {});
              await reply(event.replyToken, "✅ 驗證成功！點連結進入優惠券管理後台，登入時再輸入一次管理密碼：\nhttps://abuji-line-bot.netlify.app/admin.html\n\n🎰 扭蛋活動開關：打「開啟扭蛋」或「關閉扭蛋」，再輸入一次管理密碼即可。", "sticker");
              return;
            }
            if (isMenuCommand || isQuestionLike(rawText)) {
              // 問句/功能意圖不是密碼嘗試：清等待、往下走 AI 客服/選單
              await clearAwaitingAdmin(getClient(), userId).catch(() => {});
            } else {
              await clearAwaitingAdmin(getClient(), userId).catch(() => {});
              await reply(event.replyToken, "❌ 管理者密碼不正確。", "sticker");
              return;
            }
          }
        }
        // 扭蛋管理者開關：先打指令、再輸管理密碼（密碼不經 AI/coupon）
        if (["開啟扭蛋", "關閉扭蛋", "扭蛋管理"].includes(rawText) && userId) {
          try {
            const db = getClient();
            const prev = await getState(db, userId).catch(() => null);
            const open = rawText !== "關閉扭蛋";
            await setState(db, userId, prev?.step || "idle",
              { ...(prev?.data || {}), gachaAdminAwait: open ? "open" : "close" });
            const settings = await getGachaSettings(db).catch(() => null);
            await reply(event.replyToken,
              `🎰 扭蛋活動目前${settings?.is_open ? "開放中" : "未開放"}。請輸入管理者密碼${rawText === "扭蛋管理" ? "（將開啟新一場活動）" : open ? "開啟新一場活動" : "關閉活動"}：`, "sticker");
          } catch { await reply(event.replyToken, "🎰 扭蛋管理暫時無法開啟，請稍後再試。", "sticker"); }
          return;
        }
        if (userId && !isMenuCommand) {
          const stGacha = cachedState;
          if (stGacha?.data?.gachaAdminAwait) {
            const action = stGacha.data.gachaAdminAwait;
            const pwOk = (process.env.ADMIN_PASSWORD || "") && event.message.text.trim() === process.env.ADMIN_PASSWORD;
            // 問句或等待過期（10 分鐘）不是密碼嘗試：清等待、往下走 AI 客服/其他流程，不吃掉這句
            if (!pwOk && (isQuestionLike(rawText) || !stateFresh(stGacha, 10 * 60 * 1000))) {
              await setState(getClient(), userId, stGacha.step || "idle",
                { ...(stGacha.data || {}), gachaAdminAwait: null }).catch(() => {});
              cachedState = { ...stGacha, data: { ...(stGacha.data || {}), gachaAdminAwait: null } };
            } else {
              await setState(getClient(), userId, stGacha.step || "idle",
                { ...(stGacha.data || {}), gachaAdminAwait: null }).catch(() => {});
              cachedState = { ...stGacha, data: { ...(stGacha.data || {}), gachaAdminAwait: null } };
              if (pwOk) {
                try {
                  const before = await getGachaSettings(getClient()).catch(() => null);
                  if (action === "open" && before?.is_open) {
                    await reply(event.replyToken, "🎰 扭蛋活動已經開放中了，沒有重置大家的抽獎次數。要結束請打「關閉扭蛋」。", "sticker");
                  } else if (action !== "open" && before && !before.is_open) {
                    await reply(event.replyToken, "🎰 扭蛋活動本來就未開放，現在是獎品募集狀態。", "sticker");
                  } else {
                    const settings = await setGachaOpen(getClient(), action === "open");
                    const pool = await listAvailablePrizes(getClient()).catch(() => []);
                    await reply(event.replyToken, settings.is_open
                      ? `🎰 扭蛋活動已開啟！獎品池 ${pool.length} 張，每人可抽 3 次（捐贈者 4 次）。用戶點「🎰 扭蛋機」就能抽。`
                      : "🎰 扭蛋活動已關閉，回到獎品募集狀態。", "sticker");
                  }
                } catch (e) {
                  console.error("gacha admin toggle failed", e.message);
                  await reply(event.replyToken, "🎰 開關失敗：獎品池資料表可能尚未建立，請先在 Supabase 執行 gacha.sql。", "sticker");
                }
              } else {
                await reply(event.replyToken, "❌ 管理者密碼不正確，扭蛋活動未變更。", "sticker");
              }
              return;
            }
          }
        }
        if (["扭蛋機", "扭蛋"].includes(rawText) && userId) {
          await handleGachaHome(event.replyToken, userId); return;
        }
        if (rawText === "抽扭蛋" && userId) {
          await handleGachaPostback(event.replyToken, userId, "gacha:draw", event.webhookEventId || null, context); return;
        }
        if (["我的收藏", "收藏"].includes(rawText) && userId) {
          await handleGachaCollection(event.replyToken, userId); return;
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
        // Coupon awaiting 狀態：8 位數字先驗 coupon 密碼（不影響貴賓謎題）
        if (/^\d{8}$/.test(rawText) && userId) {
          const user = cachedUser;
          if (isAwaiting(user)) {
            await handleCouponPassword(event.replyToken, userId, rawText);
            return;
          }
        }
        if (["打包", "打包區", "打包下載", "打包狀態"].includes(rawText) && userId) {
          const db = getClient();
          const st = await getState(db, userId);
          const { pack } = await reconcilePack(db, userId,
            st?.data?.pack || (st?.step === "pack" ? st.data : { selected: [], main: null, tab: null }), st);
          if (rawText === "打包下載") {
            if (pack.selected.length < 40) {
              await reply(event.replyToken, `📦 打包區目前 ${pack.selected.length}/40 張，還差 ${40 - pack.selected.length} 張。在「🖼️ 我的貼圖」按「✅ 入選」集中滿 40 張。`, "sticker");
            } else {
              try {
                const url = await buildPackZip(userId, pack.selected.slice(0, 40), pack.main, pack.tab);
                await reply(event.replyToken,
                  `📦 打包完成！40 張貼圖（370×320）＋ main.png 主圖（240×240）＋ tab.png 標籤圖（96×74），全部 PNG 去背 1MB 以下，可直接上傳 LINE Creators Market。\n下載 zip（7 天有效）：${url}\n\n不會自行下載/上架嗎？把這個網址傳給 LINE ID: johnyarcher，由 johnyarcher 協助上架，之後就能在 LINE Store 購買自己做的貼圖～`, "sticker");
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
          await reply(event.replyToken, `📖 阿布吉做貼圖教學（手機/電腦都可看）：\n${TUTORIAL_URL}\n\n照著做：做貼圖 → 入選集中 40 張 → 打包區選主圖標籤 → 自動下載 zip。`, "sticker");
          return;
        }
        if (["做貼圖", "貼圖", "貼圖大亨"].includes(rawText) && userId) {
          await handleStickerEntry(event.replyToken, userId);
          return;
        }

        // 貼圖引導中手打選項文字也要能前進，不要落入 AI 客服把流程弄丟
        if (userId && !isMenuCommand) {
          try {
            const stG = cachedState;
            if (stG?.step === "guided" && GUIDED_STEPS[stG.data?.step]?.options.includes(rawText)) {
              await handleStickerPick(event.replyToken, userId, stG.data.step, rawText, context, event.webhookEventId || null);
              return;
            }
            if (stG?.step === "awaiting_photo_style" || stG?.step === "awaiting_style") {
              const styleKey = Object.entries(STYLES).find(([, v]) =>
                normalize(v.label) === rawText || normalize(v.label.replace(/^\S+\s*/, "")) === rawText)?.[0];
              if (styleKey) { await handleStickerStyle(event.replyToken, userId, styleKey); return; }
            }
            if (stG?.step === "awaiting_photo" && !isQuestionLike(rawText)) {
              await replyMessages(event.replyToken, [{ type: "text",
                text: "📸 我在等主角照片喔：點下方「🖼️ 從相簿選」或「📷 直接拍照」，不想做了點「❌ 取消」。",
                quickReply: photoQuickReply() }], false);
              return;
            }
          } catch (err) { console.error("guided text route failed", err.message); }
        }
        if (userId && !isMenuCommand) {
          try {
            const st0 = cachedState;
            if (st0?.data?.garbageAwait && (!stateFresh(st0, LOC_WAIT_TTL_MS) || isQuestionLike(rawText))) {
              await setState(getClient(),userId,st0.step||"idle",{...st0.data,garbageAwait:false,locIntent:null});
            } else if (st0?.data?.garbageAwait && !isAddressLike(rawText)) {
              await reply(event.replyToken,"🚛 請輸入完整住址（縣市+區+路名+號），或傳位置給我；不想查了打「取消」。","life"); return;
            } else if (st0?.data?.garbageAwait) {
              const g = await geocodeAddress(event.message.text.trim());
              if (!g) { await reply(event.replyToken,"🚛 找不到這個住址，請確認縣市+區+路名，或點「垃圾車」後傳位置給我。","life"); return; }
              const db=getClient();
              await setState(db,userId,st0.step||"idle",{...st0.data,garbageAwait:false,locIntent:null,garbage:{address:event.message.text.trim(),lat:g.lat,lng:g.lng}});
              await reply(event.replyToken, await garbageReport(event.message.text.trim(),g.lat,g.lng), "life");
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
              if (styleFamilyOf(st.data?.style) === "photo" || !styleFamilyOf(st.data?.style)) {
                await setState(getClient(), userId, "idle", keptStateData(st.data || {}), st).catch(() => {});
                await reply(event.replyToken, "🎨 這是舊版留下的狀態，我先清掉以免做錯主角。請點「🎨 做貼圖」重新開始。", "sticker");
                return;
              }
              await handleStickerSubject(event.replyToken, userId, event.message.text.trim(), st.data.style, context, "single", null, event.webhookEventId || null);
              return;
            }
          } catch (err) { console.error("sticker state check failed", err.message); }
        }
        const r = pickReply(event.message.text);
        if (r.flex === "vip") {
          await handleVip(event.replyToken, context);
        } else if (r.flex && r.flex.startsWith("category:")) {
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
            const stV = uidV ? await getState(getClient(), uidV).catch(() => null) : null;
            const tV = normalize(transcript);
            if (stV?.step === "awaiting_custom" && stateFresh(stV, STICKER_WAIT_TTL_MS)) {
              await handleStickerPick(event.replyToken, uidV, stV.data?.step || 0, transcript.trim(), context, event.webhookEventId || null);
            } else if (stV?.step === "guided" && GUIDED_STEPS[stV.data?.step]?.options.includes(tV)) {
              await handleStickerPick(event.replyToken, uidV, stV.data.step, tV, context, event.webhookEventId || null);
            } else if (stV?.step === "awaiting_photo_style" || stV?.step === "awaiting_style") {
              const skV = Object.entries(STYLES).find(([, v]) =>
                normalize(v.label) === tV || normalize(v.label.replace(/^\S+\s*/, "")) === tV)?.[0];
              if (skV) await handleStickerStyle(event.replyToken, uidV, skV);
              else await reply(event.replyToken, `🎙️「${transcript}」\n請點下方風格按鈕選一個喔。`, "sticker");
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
          try { const db=getClient(); const uidS=event.source?.userId||""; const prev=await getState(db,uidS).catch(()=>null);
            if (prev?.data?.locIntent) await setState(db,uidS,prev.step||"idle",{...prev.data,locIntent:null},prev); } catch {}
          await reply(event.replyToken, "🏞️ 生活助手：找股票（電子股優選10檔）、➕ 新增追蹤（輸入代號加入）、📊 我的追蹤（看效益）、找停車（空位/價格/超商）、找景點（美食+景點各10）、垃圾車班表、法拍屋（預計開拍+透天成交參考）、⛰️ 3D登山地圖（傳位置看3D地形/海拔）、電影情報站（票房/附近影院）。", "life");
          return;
        }
        if (data === "切換到旅遊頻道") {
          try { const db=getClient(); const uidS=event.source?.userId||""; const prev=await getState(db,uidS).catch(()=>null);
            if (prev?.data?.locIntent) await setState(db,uidS,prev.step||"idle",{...prev.data,locIntent:null},prev); } catch {}
          await reply(event.replyToken, "✈️ 旅遊頻道：熱門影片、愛旅行、露營趣、居家改造、學料理、小教室、Coupon。", "travel");
          return;
        }
        if (data === "切換到貼圖專區") {
          try { const db=getClient(); const uidS=event.source?.userId||""; const prev=await getState(db,uidS).catch(()=>null);
            if (prev?.data?.locIntent) await setState(db,uidS,prev.step||"idle",{...prev.data,locIntent:null},prev); } catch {}
          await reply(event.replyToken, "🎨 貼圖專區：做貼圖一次 12 張，挑滿 40 打包上架，新手先看貼圖教學。", "sticker");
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
        if (data === "sticker:declinephoto") {
          try { const db = getClient(); const uidD = event.source?.userId || "";
            const prevD = await getState(db, uidD).catch(() => null);
            if (prevD) { const { pendingPhotoPath, ...restD } = prevD.data || {};
              await setState(db, uidD, prevD.step || "idle", restD, prevD); }
          } catch {}
          await reply(event.replyToken, "好的，不用這張照片。想做貼圖點「🎨 做貼圖」就好。", "sticker");
          return;
        }
        if (data === "sticker:cancel") {
          try { const db = getClient(); const uidC = event.source?.userId || "";
            const prevC = await getState(db, uidC).catch(() => null);
            await setState(db, uidC, "idle", keptStateData(prevC?.data || {}), prevC);
            const uC = await getUser(db, uidC).catch(() => null);
            if (isAwaitingAdmin(uC)) await clearAwaitingAdmin(db, uidC).catch(() => {});
            if (isAwaiting(uC)) await upsertUser(db, uidC, { awaiting_until: null }).catch(() => {});
          } catch {}
          await reply(event.replyToken, "好的，已取消做貼圖。想再做點「🎨 做貼圖」就好。", "sticker");
          return;
        }
        if (data === "sticker:packnext") {
          try {
            const db = getClient();
            const uidN = event.source?.userId || "";
            const stN = await getState(db, uidN);
            const { pack: packN } = await reconcilePack(db, uidN,
              stN?.data?.pack || (stN?.step === "pack" ? stN.data : { selected: [], main: null, tab: null }), stN);
            if (packN.selected.length < 40) await handlePackPreview(event.replyToken, uidN, null, packN);
            else if (!packN.main) await handlePackPreview(event.replyToken, uidN, "main", packN);
            else if (!packN.tab) await handlePackPreview(event.replyToken, uidN, "tab", packN);
            else {
              const url = await buildPackZip(uidN, packN.selected.slice(0, 40), packN.main, packN.tab);
              await reply(event.replyToken,
                `📦 打包完成！40 張貼圖＋ main.png 主圖＋ tab.png 標籤圖，可直接上傳 LINE Creators Market。\n下載 zip（7 天有效）：${url}\n\n不會自行下載/上架嗎？把這個網址傳給 LINE ID: johnyarcher，由 johnyarcher 協助上架，之後就能在 LINE Store 購買自己做的貼圖～`, "sticker");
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
            const flowId2 = flow2 || newFlowId();
            const { style: _s2, outfit: _o2, scene: _c2, pendingPhotoPath: _pp2, ...keep2 } = st2?.data || {};
            const base2 = { ...keep2, mode: "set", step: 0, flowId: flowId2,
              flowExpiresAt: Date.now() + FLOW_TTL_MS,
              subject: PHOTO_SUBJECT, photoUrl: photoUrl2, photoPath: path2 };
            // 照片一律明確選真人專屬風格，舊卡通風格預選不跳過（同上）。
            await setState(db, uid2, "awaiting_photo_style", base2, st2);
            await replyMessages(event.replyToken, [{ type: "text",
              text: "📸 好，用這張照片！選一個真人照片專屬風格（一組 12 張，保留本人臉型髮型五官）：",
              quickReply: styleQuickReply(true, flowId2) }], false);
          } catch (err) {
            console.error("usephoto failed", err.message);
            await reply(event.replyToken, "📸 照片讀取失敗，請重新上傳。", "sticker");
          }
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
        if (data.startsWith("sticker:custom:")) {
          const parts = data.split(":");
          const idx = Number(parts[2]);
          const flowC = parts[3] && /^[0-9a-f]{12}$/.test(parts[3]) ? parts[3] : null;
          try {
            const db = getClient();
            const uidCu = event.source?.userId || "";
            const st = await getState(db, uidCu);
            const okCu = (st?.step === "guided" || st?.step === "awaiting_custom")
              && st?.data?.step === idx && [0, 1, 2].includes(idx)
              && !flowMismatch(st.data, flowC) && !flowExpired(st.data);
            if (!okCu) {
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
          await reply(event.replyToken, "✏️ 請打字輸入你的想法：", "sticker");
          return;
        }

        if (/^sticker:(batchmode|batchtoggle:|batchall|batchclear|batchoff|batchdelete|batchdeleteconfirm|undodelete|packbatchmode|packbatchtoggle:|packbatchall|packbatchclear|packbatchoff|packbatchremove|packbatchremoveconfirm|packundo)/.test(data)) {
          const uidB = event.source?.userId || "";
          try {
            const db = getClient();
            const st = await getState(db, uidB).catch(() => null);
            const d = { ...(st?.data || {}) };
            let packB = d.pack || (st?.step === "pack" ? d : { selected: [], main: null, tab: null });
            if (data.startsWith("sticker:packbatch")) {
              const recB = await reconcilePack(db, uidB, packB, st);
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
              const paths = [...new Set(d.batchDel||[])].filter(x=>ownStickerPath(uidB,x));
              if (!paths.length) { await light("沒有可刪除的勾選貼圖。", batchDelQR(0)); return; }
              await cleanLegacyTrash(db, uidB, d);
              const deleted = await hardDeleteStickers(db, paths);
              const packAfterDel = normalizePack({ selected: (packB.selected || []).filter((x) => !paths.includes(x)),
                main: packB.main, tab: packB.tab });
              await save({ batchDel: [], trash: [], lastTrashBatch: [], __trashReplace: true, pack: packAfterDel });
              await light(deleted.length === paths.length ? `🗑️ 已刪除 ${deleted.length} 張。` : `🗑️ 已刪除 ${deleted.length}/${paths.length} 張，其餘請再試一次。`,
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
              const sel = [...new Set(d.batchPack||[])].filter(x=>packB.selected.includes(x));
              if (!sel.length) { await light("沒有可移除的勾選貼圖。", batchPackQR(0)); return; }
              packB.selected = packB.selected.filter(x=>!sel.includes(x));
              if (sel.includes(packB.main)) packB.main = null;
              if (sel.includes(packB.tab)) packB.tab = null;
              await hardDeleteStickers(db, sel.filter(x=>x.startsWith(uidB+"/")));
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
            const st = await getState(db, uidDel).catch(() => null);
            await cleanLegacyTrash(db, uidDel, st?.data || {});
            const deleted = await hardDeleteStickers(db, [path]);
            if (!deleted.length) throw new Error("hard delete failed");
            const packDel = normalizePack({ selected: (st?.data?.pack?.selected || []).filter((x) => x !== path),
              main: st?.data?.pack?.main, tab: st?.data?.pack?.tab });
            await setState(db, uidDel, st?.step || "idle",
              { ...(st?.data || {}), trash: [], lastTrashBatch: [], __trashReplace: true, pack: packDel,
                batchDel: (st?.data?.batchDel || []).filter((x) => x !== path) }, st).catch(()=>{});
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
          const { pack } = await reconcilePack(db, uidPick,
            st?.data?.pack || (st?.step === "pack" ? st.data : { selected: [], main: null, tab: null }), st);
          const packPath = path.includes("/pack/") ? path
            : `${uidPick}/pack/${path.split("/").pop()}`;
          if (kind === "packremove") {
            if (!pack.selected.includes(packPath) && !pack.selected.includes(path)) {
              await replyPackLight(event.replyToken, pack, "❌ 已移除"); return;
            }
            // 移除就刪掉：打包複製份真刪，不留、不復原
            pack.selected = pack.selected.filter((p) => p !== packPath && p !== path);
            await hardDeleteStickers(db, [packPath, path].filter((x) => x.startsWith(uidPick + "/")));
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
              return !!(cp && (cp.ok || cp.status === 409));
            };
            const deleteOriginal = async () => {
              if (!ownStickerPath(uidPick, path) || path === packPath) return false;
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
              const deleted = await deleteOriginal();
              await setState(db, uidPick, st?.step || "idle", cleanState(), st);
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
              await deleteOriginal();
            }
          } else if (!pack.selected.includes(path)) {
            // 舊卡的主圖/標籤路徑已不在打包區（圖已刪）：不把殘留路徑塞回去
            await replyPackLight(event.replyToken, pack, "這張已不在打包區。"); return;
          } else if (kind === "main") { pack.main = path; }
          else { pack.tab = path; }
          await setState(db, event.source?.userId || "", st?.step || "idle", { ...(st?.data || {}), photos: st?.data?.photos || [], pack,
            ...(kind === "packpick" ? { __trashReplace: true, trash: [], lastTrashBatch: [],
              batchDel: (st?.data?.batchDel || []).filter((x) => x !== path) } : {}), }, st);
          if (kind === "main") { await handlePackPreview(event.replyToken, event.source?.userId || "", "tab", pack); return; }
          if (kind === "tab") {
            // 主圖＋標籤＋40 張齊了就自動打包，不用用戶再輸入
            try {
              const url = await buildPackZip(event.source?.userId || "", pack.selected.slice(0, 40), pack.main, pack.tab);
              await reply(event.replyToken,
                `🏷️ 標籤圖確定！主圖＋標籤＋40 張都齊了，已自動打包完成 📦\n40 張貼圖（370×320）＋ main.png 主圖（240×240）＋ tab.png 標籤圖（96×74），全部 PNG 去背 1MB 以下，可直接上傳 LINE Creators Market 申請自製貼圖。\n下載 zip（7 天有效）：${url}\n\n不會自行下載/上架嗎？把這個網址傳給 LINE ID: johnyarcher，由 johnyarcher 協助上架，之後就能在 LINE Store 購買自己做的貼圖～`, "sticker");
            } catch (err) {
              console.error("auto pack failed", err.message);
              await reply(event.replyToken, "🏷️ 標籤圖確定！但自動打包失敗，請點「📦 打包區」再試一次。", "sticker");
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
          await handleStickerStyle(event.replyToken, event.source?.userId || "", parts[2] || "", flowS);
          return;
        }
        const r = pickReply(data);
        if (r.flex === "vip") {
          await handleVip(event.replyToken, context);
        } else if (r.flex && r.flex.startsWith("category:")) {
          await handleCategory(event.replyToken, context, r.flex.slice(9));
        } else if (r.flex) {
          await handleHotVideos(event.replyToken, context);
        } else {
          await reply(event.replyToken, r.text, r.quick);
        }
      }
    })
  );

  return new Response("ok", { status: 200 });
};
