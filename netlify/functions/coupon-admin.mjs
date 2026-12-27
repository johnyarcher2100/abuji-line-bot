// Coupon 管理後台 API（Supabase 後端）
// 環境變數：COUPON_ADMIN_PASSWORD（與其他管理密碼分開，未設 fail-closed）、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY
// 請求：POST JSON，body { action, ... }；驗證二選一：header x-admin-password（相容舊 admin.html）
//   或先 action=login 換 session token（2 小時、HMAC 簽名、不含密碼本身）後帶 header x-admin-token。
//   admin.html 應改存 token 不要存密碼（前端另一包處理）。
// 上傳流程：admin.html → 本 API（驗管理密碼）→ 圖片進 Storage private bucket
//           + insert coupons 資料列
import crypto from "node:crypto";
import {
  getClient,
  listCoupons,
  getCoupon,
  listUsers,
  listRedemptions,
  couponStats,
  changePassword,
} from "./lib/coupon.mjs";

const ADMIN_PASSWORD = process.env.COUPON_ADMIN_PASSWORD;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
function safeEq(a, b) {
  const ba = Buffer.from(String(a || "")), bb = Buffer.from(String(b || ""));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
function authorized(req) {
  if (!ADMIN_PASSWORD) return false;
  if (safeEq(req.headers.get("x-admin-password"), ADMIN_PASSWORD)) return true;
  return verifySessionToken(req.headers.get("x-admin-token"));
}
// session token：payload 只含效期，HMAC 金鑰由密碼雜湊衍生，token 本身不存密碼
const tokenKey = () => crypto.createHash("sha256").update(`coupon-admin:${ADMIN_PASSWORD}`).digest();
export function issueSessionToken(now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ e: now + 2 * 3600 * 1000 })).toString("base64url");
  const sig = crypto.createHmac("sha256", tokenKey()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
export function verifySessionToken(token, now = Date.now()) {
  if (!ADMIN_PASSWORD || !token) return false;
  const [payload, sig] = String(token).split(".");
  if (!payload || !sig) return false;
  const expect = crypto.createHmac("sha256", tokenKey()).update(payload).digest("base64url");
  if (!safeEq(sig, expect)) return false;
  try { return JSON.parse(Buffer.from(payload, "base64url").toString()).e > now; } catch { return false; }
}
// rate limit：每 IP 10 分鐘內驗證失敗 10 次就鎖該 IP（成功不計）
const fails = new Map();
export function authRateLimited(ip, now = Date.now()) {
  return (fails.get(ip) || []).filter((t) => now - t < 600000).length >= 10;
}
function noteAuthFail(ip, now = Date.now()) {
  const arr = (fails.get(ip) || []).filter((t) => now - t < 600000);
  arr.push(now); fails.set(ip, arr);
  if (fails.size > 500) fails.delete(fails.keys().next().value);
}

function cleanFields(body, existing = {}) {
  const type = body.coupon_type ?? existing.coupon_type ?? "shared";
  return {
    coupon_name: String(body.coupon_name ?? existing.coupon_name ?? "").trim(),
    description: String(body.description ?? existing.description ?? "").trim(),
    start_date: body.start_date ?? existing.start_date ?? null,
    expiry_date: body.expiry_date ?? existing.expiry_date ?? null,
    usage_instructions: String(body.usage_instructions ?? existing.usage_instructions ?? "").trim(),
    coupon_type: type === "unique" ? "unique" : "shared",
    assigned_user_id:
      type === "unique"
        ? String(body.assigned_user_id ?? existing.assigned_user_id ?? "").trim() || null
        : null,
    status: ["active", "disabled"].includes(body.status) ? body.status : existing.status || "active",
    sort_order: Number(body.sort_order ?? existing.sort_order ?? 999),
    updated_at: new Date().toISOString(),
  };
}

async function uploadQr(db, couponId, imageBase64, contentType) {
  const ext = ALLOWED_TYPES[contentType];
  if (!ext) throw new Error("圖片格式只支援 JPG、PNG、WebP");
  const buf = Buffer.from(String(imageBase64 || ""), "base64");
  if (!buf.length) throw new Error("圖片是空的");
  if (buf.length > MAX_IMAGE_BYTES) throw new Error("圖片超過 5MB 上限");
  const path = `${couponId}.${ext}`;
  await db.uploadImage(path, buf, contentType);
  return path;
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!ADMIN_PASSWORD) return json({ error: "COUPON_ADMIN_PASSWORD 未設定，後台停用" }, 503);
  const ip = req.headers.get("x-nf-client-connection-ip") ||
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  if (authRateLimited(ip)) return json({ error: "too many attempts" }, 429);
  if (!authorized(req)) { noteAuthFail(ip); return json({ error: "unauthorized" }, 401); }

  let body;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  if (body.action === "login") return json({ ok: true, token: issueSessionToken(), expiresInSeconds: 7200 });

  try {
    const db = getClient();
    switch (body.action) {
      case "list": {
        const userLimit = Math.max(1, Math.min(100, Number(body.userLimit) || 50));
        const userOffset = Math.max(0, Number(body.userOffset) || 0);
        const [coupons, users, redemptions] = await Promise.all([
          listCoupons(db), listUsers(db, { limit: userLimit, offset: userOffset }), listRedemptions(db),
        ]);
        const usedCount = {};
        for (const r of redemptions) usedCount[r.line_user_id] = (usedCount[r.line_user_id] || 0) + 1;
        return json({
          coupons,
          // 只回必要欄位+分頁，不回全部用戶列
          users: users.map((u) => ({
            line_user_id: u.line_user_id, verified_at: u.verified_at,
            fail_count: u.fail_count, locked_until: u.locked_until,
            last_seen_at: u.last_seen_at, used_count: usedCount[u.line_user_id] || 0,
          })),
          userPage: { limit: userLimit, offset: userOffset, returned: users.length },
          stats: couponStats(coupons, users, redemptions),
          statsNote: "stats 的 verifiedUsers 以本頁用戶計；完整統計用 action=stats",
        });
      }
      case "stats": {
        const [coupons, users, redemptions] = await Promise.all([
          listCoupons(db),
          db.select("coupon_users", "select=verified_at&limit=5000"),
          listRedemptions(db, { limit: 5000 }),
        ]);
        return json({ stats: couponStats(coupons, users || [], redemptions) });
      }
      case "create": {
        if (!String(body.coupon_name || "").trim()) return json({ error: "請輸入優惠券名稱" }, 400);
        if (!body.imageBase64) return json({ error: "請上傳 QR Code 圖片" }, 400);
        const fields = cleanFields(body);
        if (fields.coupon_type === "unique" && !fields.assigned_user_id)
          return json({ error: "獨立券請填分配的 LINE user ID" }, 400);
        const id = crypto.randomUUID();
        const qr_image_path = await uploadQr(db, id, body.imageBase64, body.contentType);
        const rows = await db.insert("coupons", {
          id, ...fields, qr_image_path, image_content_type: body.contentType,
        });
        return json({ ok: true, coupon: rows[0] });
      }
      case "update": {
        const existing = await getCoupon(db, body.coupon_id);
        if (!existing) return json({ error: "找不到這張券" }, 404);
        const fields = cleanFields(body, existing);
        if (body.imageBase64) {
          fields.qr_image_path = await uploadQr(db, existing.id, body.imageBase64, body.contentType);
          fields.image_content_type = body.contentType;
        }
        const rows = await db.update("coupons", `id=eq.${existing.id}`, fields);
        return json({ ok: true, coupon: rows[0] });
      }
      case "toggle": {
        const existing = await getCoupon(db, body.coupon_id);
        if (!existing) return json({ error: "找不到這張券" }, 404);
        const rows = await db.update("coupons", `id=eq.${existing.id}`, {
          status: existing.status === "active" ? "disabled" : "active",
          updated_at: new Date().toISOString(),
        });
        return json({ ok: true, coupon: rows[0] });
      }
      case "delete": {
        // 軟刪除：status=deleted，保留主資料與 redemption 紀錄
        const existing = await getCoupon(db, body.coupon_id);
        if (!existing) return json({ error: "找不到這張券" }, 404);
        await db.update("coupons", `id=eq.${existing.id}`, {
          status: "deleted", updated_at: new Date().toISOString(),
        });
        return json({ ok: true });
      }
      case "changePassword": {
        const pw = String(body.newPassword || "").trim();
        if (!/^\d{8}$/.test(pw)) return json({ error: "入口密碼請設 8 位數字" }, 400);
        await changePassword(db, pw);
        return json({ ok: true, note: "密碼已修改，所有使用者需重新驗證" });
      }
      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (err) {
    return json({ error: err.message || "server error" }, 400);
  }
};
