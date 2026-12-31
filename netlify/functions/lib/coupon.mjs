// Coupon 優惠券共用邏輯（Supabase Postgres + Storage，REST fetch，零依賴）
// 環境變數：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY（只在後端使用）
// 資料表見 supabase/schema.sql；RLS 開啟且無公開 policy，僅 service role 可存取。
// QR 圖片存 private bucket "coupons"，顯示時產生 signed URL（15 分鐘）。
// 入口密碼只存 scrypt 慢雜湊（舊 salted SHA-256 驗證通過後自動升級），不存明文。
// 種子密碼只讀 env：COUPON_INITIAL_PASSWORD_HASH（scrypt 格式，優先）或
// COUPON_SEED_SALT+COUPON_SEED_HASH（舊 SHA-256 格式）；未設且 DB 無設定列時 fail-closed。
import crypto from "node:crypto";


export const AWAITING_MS = 10 * 60 * 1000;
export const LOCK_MS = 10 * 60 * 1000;
export const MAX_FAILS = 5;
export const SIGNED_URL_SECONDS = 900; // QR 簽名 15 分鐘
export const VERIFY_TTL_MS = 7 * 24 * 3600 * 1000; // 入口驗證效期 7 天，過期重輸密碼

export function hashPassword(password, salt) { // 舊格式，僅供相容驗證
  return crypto.createHash("sha256").update(`${salt}:${password}`).digest("hex");
}
// scrypt 慢雜湊：格式 scrypt$N$r$p$saltHex$hashHex，自帶 salt 存 password_hash 欄
export function scryptHash(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("hex")}$${hash.toString("hex")}`;
}
export function isScryptHash(v) { return String(v || "").startsWith("scrypt$"); }
export function verifyScrypt(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, N, r, p, saltHex, hashHex] = parts;
  try {
    const hash = crypto.scryptSync(String(password), Buffer.from(saltHex, "hex"),
      Buffer.from(hashHex, "hex").length, { N: Number(N), r: Number(r), p: Number(p) });
    return safeEqual(hash.toString("hex"), hashHex);
  } catch { return false; }
}
export function taipeiDateStr(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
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
  if (!settings?.password_hash) return false;
  if (isScryptHash(settings.password_hash)) return verifyScrypt(password, settings.password_hash);
  return safeEqual(hashPassword(password, settings.salt), settings.password_hash);
}
export function needsHashUpgrade(settings) {
  return Boolean(settings?.password_hash) && !isScryptHash(settings.password_hash);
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
  const seedHash = (process.env.COUPON_INITIAL_PASSWORD_HASH || process.env.COUPON_SEED_HASH || "").trim();
  const seedSalt = (process.env.COUPON_SEED_SALT || "").trim();
  if (!seedHash || (!isScryptHash(seedHash) && !seedSalt))
    throw new Error("coupon 入口密碼未初始化：請設定 env COUPON_INITIAL_PASSWORD_HASH（scrypt 格式）");
  const seed = { id: 1, password_hash: seedHash, salt: seedSalt || "scrypt", password_version: 1 };
  const inserted = await db.insert("coupon_settings", seed);
  return inserted[0] || seed;
}

export async function changePassword(db, newPassword) {
  const s = await getSettings(db);
  const rows = await db.update("coupon_settings", "id=eq.1", {
    password_hash: scryptHash(newPassword),
    salt: "scrypt",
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
      now - new Date(user.verified_at).getTime() < VERIFY_TTL_MS &&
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
// 計次競態防護：失敗計數用條件 PATCH（fail_count=eq.舊值）原子遞增，
// 平行請求只有一支能寫入，其餘重讀後重算，無法繞過鎖定。
export async function attemptPassword(db, lineUserId, password, now = Date.now()) {
  const settings = await getSettings(db);
  let user = await getUser(db, lineUserId);
  if (!user) user = await upsertUser(db, lineUserId, { fail_count: 0 });
  for (let attempt = 0; attempt < 4; attempt++) {
    if (user.locked_until && new Date(user.locked_until).getTime() > now) {
      return { ok: false, locked: true, settings };
    }
    if (verifyPassword(password, settings)) {
      // 舊 SHA-256 hash 驗證通過即升級 scrypt（不改 password_version，不踢掉已驗證者）
      if (needsHashUpgrade(settings)) {
        await db.update("coupon_settings", "id=eq.1",
          { password_hash: scryptHash(password), salt: "scrypt" }).catch(() => {});
      }
      await upsertUser(db, lineUserId, {
        verified_at: new Date(now).toISOString(),
        password_version: settings.password_version,
        fail_count: 0, locked_until: null, awaiting_until: null,
      });
      return { ok: true, locked: false, settings };
    }
    const fails = (user.fail_count || 0) + 1;
    const patch = fails >= MAX_FAILS
      ? { fail_count: 0, locked_until: new Date(now + LOCK_MS).toISOString(), awaiting_until: null, last_seen_at: new Date(now).toISOString() }
      : { fail_count: fails, last_seen_at: new Date(now).toISOString() };
    const rows = await db.update("coupon_users",
      `line_user_id=eq.${encodeURIComponent(lineUserId)}&fail_count=eq.${user.fail_count || 0}`, patch);
    if (rows && rows.length) {
      return fails >= MAX_FAILS
        ? { ok: false, locked: true, remaining: 0, settings }
        : { ok: false, locked: false, remaining: MAX_FAILS - fails, settings };
    }
    user = (await getUser(db, lineUserId)) || user; // 競態落敗：重讀最新計數再算
  }
  return { ok: false, locked: true, remaining: 0, settings }; // 連續競態保守視同鎖定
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
  const today = taipeiDateStr(now); // 效期以 Asia/Taipei 日期為準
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

export async function listUsers(db, { limit = 50, offset = 0 } = {}) {
  const lim = Math.max(1, Math.min(100, Number(limit) || 50));
  const off = Math.max(0, Number(offset) || 0);
  return (await db.select("coupon_users",
    `select=line_user_id,verified_at,fail_count,locked_until,last_seen_at&order=last_seen_at.desc&limit=${lim}&offset=${off}`)) || [];
}
export async function listRedemptions(db, { limit = 1000 } = {}) {
  const lim = Math.max(1, Math.min(5000, Number(limit) || 1000));
  return (await db.select("coupon_redemptions",
    `select=line_user_id,coupon_id,used_at&order=used_at.desc&limit=${lim}`)) || [];
}

export function couponStats(coupons, users, redemptions, now = new Date()) {
  const today = taipeiDateStr(now);
  const in7 = taipeiDateStr(new Date(now.getTime() + 7 * 864e5));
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

export function buildCouponCarousel(coupons, total = (coupons || []).length) {
  const all = coupons || [];
  const truncated = total > 12 || all.length > 12;
  const shown = all.slice(0, truncated ? 11 : 12); // 留一格給總數說明，不默默截斷
  const bubbles = shown.map((c) => {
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
      type: "bubble", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } },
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
        aspectRatio: "1:1", aspectMode: "fit", backgroundColor: "#FFF3E0",
        // 點圖片等同於「查看優惠券」
        action: { type: "postback", data: `coupon:view:${c.id}`, displayText: "查看優惠券" },
      };
    }
    return bubble;
  });
  if (truncated) bubbles.unshift({ type: "bubble", styles: { body: { backgroundColor: "#FFF7ED" }, footer: { backgroundColor: "#FFF7ED" } }, body: { type: "box", layout: "vertical", spacing: "sm", contents: [
    { type: "text", text: "🎟️ 優惠券錢包", weight: "bold", size: "lg", wrap: true },
    { type: "text", text: `共 ${total} 張，先顯示前 ${shown.length} 張。用完刪除後再開錢包，就會看到後面的券。`, size: "sm", color: TEXT_MUTED, wrap: true },
  ] } });
  return { type: "flex", altText: `優惠券錢包（共 ${total} 張）`, contents: { type: "carousel", contents: bubbles } };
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
