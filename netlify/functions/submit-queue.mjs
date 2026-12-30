// 自動上架佇列管理端點（球球排程讀取依序送審用）
// 環境變數：ADMIN_PASSWORD（未設 fail-closed）、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY
// GET  header x-admin-password → 列出 submit-queue/ 佇列（依 queuedAt 排序，附 zip 簽名連結 7 天）
// POST header x-admin-password，body {file, status, note?, storeUrl?} → 更新佇列 JSON 狀態
import crypto from "node:crypto";
import { signStickerImage } from "./lib/sticker.mjs";

const STATUSES = ["queued", "submitted", "approved", "rejected"];
// 檔名嚴格格式：submit-queue/<ISO>-<packHash前12>.json，防路徑穿越/任意物件存取
const FILE_RE = /^submit-queue\/\d{4}-\d{2}-\d{2}T[\d-]+Z-[0-9a-f]{12}\.json$/;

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
function storage() {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return { base, headers };
}
async function listQueueFiles() {
  const { base, headers } = storage();
  const res = await fetch(`${base}/storage/v1/object/list/sticker-images`, {
    signal: AbortSignal.timeout(10000),
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ prefix: "submit-queue/", limit: 1000,
      sortBy: { column: "created_at", order: "asc" } }),
  });
  if (!res.ok) throw new Error(`queue list failed ${res.status}`);
  return (await res.json())
    .map((f) => `submit-queue/${f.name}`)
    .filter((f) => FILE_RE.test(f));
}
async function readQueueFile(file) {
  const { base, headers } = storage();
  const res = await fetch(`${base}/storage/v1/object/sticker-images/${file}`, {
    signal: AbortSignal.timeout(10000), headers,
  });
  if (!res.ok) throw new Error(`queue read failed ${res.status}`);
  return res.json();
}
async function writeQueueFile(file, record) {
  const { base, headers } = storage();
  const res = await fetch(`${base}/storage/v1/object/sticker-images/${file}`, {
    signal: AbortSignal.timeout(10000),
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", "x-upsert": "true" },
    body: JSON.stringify(record),
  });
  if (!res.ok) throw new Error(`queue write failed ${res.status}`);
}

export default async (req) => {
  const password = process.env.ADMIN_PASSWORD || "";
  if (!password || !safeEq(req.headers.get("x-admin-password"), password))
    return json({ error: "unauthorized" }, 401);
  try {
    if (req.method === "GET") {
      const files = await listQueueFiles();
      const items = [];
      for (const file of files) {
        try {
          const record = await readQueueFile(file);
          const zipUrl = record.zipPath
            ? await signStickerImage(record.zipPath).catch(() => null) : null;
          items.push({ file, ...record, zipUrl });
        } catch (e) {
          console.error("[submit-queue] read skipped", file, e.message);
        }
      }
      items.sort((a, b) => String(a.queuedAt || "").localeCompare(String(b.queuedAt || "")));
      return json({ items });
    }
    if (req.method === "POST") {
      const body = await req.json().catch(() => null);
      const file = String(body?.file || "");
      const status = String(body?.status || "");
      if (!FILE_RE.test(file)) return json({ error: "invalid file" }, 400);
      if (!STATUSES.includes(status)) return json({ error: "invalid status" }, 400);
      const record = await readQueueFile(file);
      record.status = status;
      if (typeof body.note === "string") record.note = body.note.slice(0, 500);
      if (typeof body.storeUrl === "string" && /^https:\/\//.test(body.storeUrl))
        record.storeUrl = body.storeUrl.slice(0, 500);
      record.updatedAt = new Date().toISOString();
      await writeQueueFile(file, record);
      return json({ ok: true, file, status, updatedAt: record.updatedAt });
    }
    return json({ error: "method not allowed" }, 405);
  } catch (e) {
    console.error("[submit-queue] failed", e.message);
    return json({ error: "queue unavailable" }, 502);
  }
};
