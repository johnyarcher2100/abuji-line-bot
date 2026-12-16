// Coupon 管理後台 API（Supabase 後端）
// 環境變數：ADMIN_PASSWORD、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY
// 請求：POST JSON，header x-admin-password，body { action, ... }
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

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
function authorized(req) {
  if (!ADMIN_PASSWORD) return false;
  const a = Buffer.from(req.headers.get("x-admin-password") || "");
  const b = Buffer.from(ADMIN_PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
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
  if (!ADMIN_PASSWORD) return json({ error: "ADMIN_PASSWORD 未設定" }, 500);
  if (!authorized(req)) return json({ error: "unauthorized" }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }

  try {
    const db = getClient();
    switch (body.action) {
      case "list": {
        const [coupons, users, redemptions] = await Promise.all([
          listCoupons(db), listUsers(db), listRedemptions(db),
        ]);
        const usedCount = {};
        for (const r of redemptions) usedCount[r.line_user_id] = (usedCount[r.line_user_id] || 0) + 1;
        return json({
          coupons,
          users: users.map((u) => ({ ...u, used_count: usedCount[u.line_user_id] || 0 })),
          stats: couponStats(coupons, users, redemptions),
        });
      }
      case "stats": {
        const [coupons, users, redemptions] = await Promise.all([
          listCoupons(db), listUsers(db), listRedemptions(db),
        ]);
        return json({ stats: couponStats(coupons, users, redemptions) });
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
