// Coupon 優惠券共用邏輯（Supabase Postgres + Storage，REST fetch，零依賴）
// 環境變數：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY（只在後端使用）
// 資料表見 supabase/schema.sql；RLS 開啟且無公開 policy，僅 service role 可存取。
// QR 圖片存 private bucket "coupons"，顯示時產生 signed URL（1 小時）。
// 入口密碼只存 salted SHA-256 hash，不存明文。
import crypto from "node:crypto";

// 初始入口密碼的種子 hash（coupon_settings 空的時候用它初始化，之後後台可改）
const SEED_SALT = "01e2adc66cd9420095b121f1c58687ac";
const SEED_HASH =
  "fe3148737c9e31d9292611e10ccbbcf76f03a4d82266ff2a9d69bd81cabebae3";

export const AWAITING_MS = 10 * 60 * 1000;
export const LOCK_MS = 10 * 60 * 1000;
export const MAX_FAILS = 5;
export const SIGNED_URL_SECONDS = 3600;

export function hashPassword(password, salt) {
  return crypto.createHash("sha256").update(`${salt}:${password}`).digest("hex");
}
export function newSalt() {
  return crypto.randomBytes(16).toString("hex");
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
export function verifyPassword(password, settings) {
  if (!settings) return false;
  return safeEqual(hashPassword(password, settings.salt), settings.password_hash);
}

// ── Supabase REST client（fetchImpl 可注入供本機測試）──
export function createClient({
  url = process.env.SUPABASE_URL,
  key = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = fetch,
} = {}) {
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 未設定");
  // 容忍 SUPABASE_URL 誤填尾端斜線或 /rest/v1
  const base = String(url).trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  // 新版 sb_secret_ 金鑰不是 JWT，只能放 apikey header；
  // 若同時放 Authorization: Bearer 會被 Supabase 當 JWT 解析而拒絕（Invalid JWT）。
  // 舊版 service_role（eyJ 開頭的 JWT）則兩個 header 都帶，維持相容。
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(String(key).trim());
  const authHeaders = {
    apikey: key,
    ...(isJwt ? { Authorization: `Bearer ${key}` } : {}),
  };
  async function rest(path, { method = "GET", body, prefer } = {}) {
    const res = await fetchImpl(`${base}/rest/v1/${path}`, {
      signal: AbortSignal.timeout(8000), // Supabase 卡住不要拖到 reply token 過期
      method,
      headers: {
        ...authHeaders,
        "Content-Type": "application/json",
        ...(prefer ? { Prefer: prefer } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`Supabase ${method} ${path} ${res.status}: ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  return {
    base,
    rest,
    select: (table, query = "") => rest(`${table}${query ? `?${query}` : ""}`),
    insert: (table, row, prefer = "return=representation") =>
      rest(table, { method: "POST", body: row, prefer }),
    upsert: (table, row, onConflict) =>
      rest(`${table}?on_conflict=${onConflict}`, {
        method: "POST",
        body: row,
        prefer: "resolution=merge-duplicates,return=representation",
      }),
    update: (table, query, patch) =>
      rest(`${table}?${query}`, { method: "PATCH", body: patch, prefer: "return=representation" }),

    // Storage：上傳 QR 圖到 private bucket
    async uploadImage(path, buffer, contentType) {
      const res = await fetchImpl(`${base}/storage/v1/object/coupons/${path}`, {
        signal: AbortSignal.timeout(15000),
        method: "POST",
        headers: {
          ...authHeaders,
          "Content-Type": contentType,
          "x-upsert": "true",
        },
        body: buffer,
      });
      if (!res.ok) throw new Error(`Storage upload ${res.status}: ${await res.text()}`);
      return path;
    },
    // Storage：產生 signed URL（private bucket 顯示用）
    async signedUrl(path, expiresIn = SIGNED_URL_SECONDS) {
      const res = await fetchImpl(`${base}/storage/v1/object/sign/coupons/${path}`, {
        signal: AbortSignal.timeout(8000),
        method: "POST",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ expiresIn }),
      });
      if (!res.ok) throw new Error(`Storage sign ${res.status}: ${await res.text()}`);
      const data = await res.json();
      const signed = data.signedURL || data.signedUrl;
      if (!signed) throw new Error("Storage sign: no signedURL");
      return signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`;
    },
    // 批次簽名：整個錢包一次請求，不逐張簽 QR；失敗退回逐張並行
    async signedUrls(paths, expiresIn = SIGNED_URL_SECONDS) {
      if (!paths.length) return [];
      try {
        const res = await fetchImpl(`${base}/storage/v1/object/sign/coupons`, {
          signal: AbortSignal.timeout(8000),
          method: "POST",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ expiresIn, paths }),
        });
        if (!res.ok) throw new Error(`Storage batch sign ${res.status}`);
        const rows = await res.json();
        const byPath = new Map((rows || []).map((r) => [r.path, r.signedURL || r.signedUrl]));
        return paths.map((pp) => {
          const signed = byPath.get(pp);
          return signed ? (signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`) : null;
        });
      } catch {
        return Promise.all(paths.map((pp) => this.signedUrl(pp, expiresIn).catch(() => null)));
      }
    },
  };
}

let cached = null;
export function getClient() {
  if (!cached) cached = createClient();
  return cached;
}

// ── 設定 / 密碼 ──
export async function getSettings(db) {
  const rows = await db.select("coupon_settings", "id=eq.1");
  if (rows && rows.length) return rows[0];
  const seed = { id: 1, password_hash: SEED_HASH, salt: SEED_SALT, password_version: 1 };
  const inserted = await db.insert("coupon_settings", seed);
  return inserted[0] || seed;
}

export async function changePassword(db, newPassword) {
  const s = await getSettings(db);
  const salt = newSalt();
  const rows = await db.update("coupon_settings", "id=eq.1", {
    password_hash: hashPassword(newPassword, salt),
    salt,
    password_version: (s.password_version || 1) + 1,
  });
  return rows[0];
}

// ── 使用者狀態 ──
export async function getUser(db, lineUserId) {
  if (!lineUserId) return null;
  const rows = await db.select(
    "coupon_users",
    `line_user_id=eq.${encodeURIComponent(lineUserId)}`
  );
  return (rows && rows[0]) || null;
}

export async function upsertUser(db, lineUserId, patch) {
  const rows = await db.upsert(
    "coupon_users",
    { line_user_id: lineUserId, ...patch, last_seen_at: new Date().toISOString() },
    "line_user_id"
  );
  return rows[0];
}

export function isVerified(user, settings, now = Date.now()) {
  return Boolean(
    user &&
      user.verified_at &&
      user.password_version === settings.password_version &&
      !(user.locked_until && new Date(user.locked_until).getTime() > now)
  );
}
export function isAwaiting(user, now = Date.now()) {
  return Boolean(
    user && user.awaiting_until && new Date(user.awaiting_until).getTime() > now
  );
}

export async function setAwaiting(db, lineUserId, now = Date.now()) {
  return upsertUser(db, lineUserId, {
    awaiting_until: new Date(now + AWAITING_MS).toISOString(),
  });
}

// 嘗試密碼：回 { ok, locked, remaining }
export async function attemptPassword(db, lineUserId, password, now = Date.now()) {
  const settings = await getSettings(db);
  const user = (await getUser(db, lineUserId)) || {};
  if (user.locked_until && new Date(user.locked_until).getTime() > now) {
    return { ok: false, locked: true, settings };
  }
  if (verifyPassword(password, settings)) {
    await upsertUser(db, lineUserId, {
      verified_at: new Date(now).toISOString(),
      password_version: settings.password_version,
      fail_count: 0,
      locked_until: null,
      awaiting_until: null,
    });
    return { ok: true, locked: false, settings };
  }
  const fails = (user.fail_count || 0) + 1;
  if (fails >= MAX_FAILS) {
    await upsertUser(db, lineUserId, {
      fail_count: 0,
      locked_until: new Date(now + LOCK_MS).toISOString(),
      awaiting_until: null,
    });
    return { ok: false, locked: true, remaining: 0, settings };
  }
  await upsertUser(db, lineUserId, { fail_count: fails });
  return { ok: false, locked: false, remaining: MAX_FAILS - fails, settings };
}

// ── 優惠券 ──
export async function listCoupons(db) {
  return (
    (await db.select(
      "coupons",
      "status=neq.deleted&order=sort_order.asc,created_at.asc"
    )) || []
  );
}
export async function getCoupon(db, id) {
  if (!id) return null;
  const rows = await db.select("coupons", `id=eq.${encodeURIComponent(id)}`);
  const c = (rows && rows[0]) || null;
  return c && c.status !== "deleted" ? c : null;
}
export async function getUsedSet(db, lineUserId) {
  const rows =
    (await db.select(
      "coupon_redemptions",
      `line_user_id=eq.${encodeURIComponent(lineUserId)}&select=coupon_id`
    )) || [];
  return new Set(rows.map((r) => r.coupon_id));
}

// 該使用者現在可見：啟用中、在效期內、類型符合、自己還沒用完刪除
export function visibleCoupons(coupons, lineUserId, usedSet, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const used = usedSet || new Set();
  return (coupons || []).filter((c) => {
    if (c.status !== "active") return false;
    if (c.start_date && today < c.start_date) return false;
    if (c.expiry_date && today > c.expiry_date) return false;
    if (c.coupon_type === "unique" && c.assigned_user_id !== lineUserId) return false;
    if (used.has(c.id)) return false;
    return true;
  });
}

// 用完刪除：insert redemption，unique(line_user_id, coupon_id) 保證冪等
export async function markUsed(db, lineUserId, couponId) {
  const rows = await db.rest("coupon_redemptions?on_conflict=line_user_id,coupon_id", {
    method: "POST",
    body: { line_user_id: lineUserId, coupon_id: couponId },
    prefer: "resolution=ignore-duplicates,return=representation",
  });
  return { changed: Boolean(rows && rows.length) };
}

export async function listUsers(db) {
  return (await db.select("coupon_users", "order=last_seen_at.desc")) || [];
}
export async function listRedemptions(db) {
  return (await db.select("coupon_redemptions", "select=line_user_id,coupon_id,used_at")) || [];
}

export function couponStats(coupons, users, redemptions, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const in7 = new Date(now.getTime() + 7 * 864e5).toISOString().slice(0, 10);
  const live = coupons || [];
  return {
    total: live.length,
    active: live.filter((c) => c.status === "active").length,
    disabled: live.filter((c) => c.status === "disabled").length,
    shared: live.filter((c) => c.coupon_type === "shared").length,
    unique: live.filter((c) => c.coupon_type === "unique").length,
    usedMarks: (redemptions || []).length,
    verifiedUsers: (users || []).filter((u) => u.verified_at).length,
    expiringSoon: live.filter(
      (c) => c.status === "active" && c.expiry_date && c.expiry_date >= today && c.expiry_date <= in7
    ).length,
    expired: live.filter((c) => c.expiry_date && c.expiry_date < today).length,
  };
}

// ── Flex Carousel（沿用熱門影片卡片風格；coupon 需先附 image_url = signed URL）──
const TEXT_MUTED = "#888888";
const TEXT_PRIMARY = "#111111";
function clamp(str, max) {
  const s = String(str || "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

export function buildCouponCarousel(coupons) {
  const bubbles = (coupons || []).slice(0, 12).map((c) => {
    const body = {
      type: "box",
      layout: "vertical",
      contents: [
        {
          type: "text",
          text: clamp(c.coupon_name, 60) || "優惠券",
          weight: "bold",
          size: "md",
          color: TEXT_PRIMARY,
          wrap: true,
          maxLines: 2,
        },
      ],
    };
    if (c.description) {
      body.contents.push({
        type: "text", text: clamp(c.description, 80), size: "sm",
        color: TEXT_MUTED, wrap: true, maxLines: 3, margin: "sm",
      });
    }
    const meta = [
      c.expiry_date ? `有效期限：${c.expiry_date}` : null,
      c.usage_instructions ? clamp(c.usage_instructions, 60) : null,
    ].filter(Boolean).join("\n");
    if (meta) {
      body.contents.push({
        type: "text", text: meta, size: "xs",
        color: TEXT_MUTED, wrap: true, maxLines: 3, margin: "sm",
      });
    }
    const bubble = {
      type: "bubble",
      body,
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          {
            type: "button", style: "primary", height: "sm",
            action: { type: "postback", label: "🎟️ 查看優惠券", data: `coupon:view:${c.id}`, displayText: "查看優惠券" },
          },
          {
            type: "button", style: "secondary", height: "sm",
            action: { type: "postback", label: "🗑️ 用完刪除", data: `coupon:delete:${c.id}`, displayText: "用完刪除" },
          },
        ],
      },
    };
    if (c.image_url) {
      bubble.hero = {
        type: "image", url: c.image_url, size: "full",
        aspectRatio: "1:1", aspectMode: "fit", backgroundColor: "#FFFFFF",
        // 點圖片等同於「查看優惠券」
        action: { type: "postback", data: `coupon:view:${c.id}`, displayText: "查看優惠券" },
      };
    }
    return bubble;
  });
  return { type: "flex", altText: "優惠券錢包", contents: { type: "carousel", contents: bubbles } };
}

// ── 管理者入口 ──
export function isAwaitingAdmin(user, now = Date.now()) {
  return Boolean(user && user.awaiting_admin_until && new Date(user.awaiting_admin_until).getTime() > now);
}
export async function setAwaitingAdmin(db, lineUserId, now = Date.now()) {
  return upsertUser(db, lineUserId, { awaiting_admin_until: new Date(now + AWAITING_MS).toISOString() });
}
export async function clearAwaitingAdmin(db, lineUserId) {
  return upsertUser(db, lineUserId, { awaiting_admin_until: null });
}
