import { getClient } from "./lib/coupon.mjs";
export default async () => {
  const out = {};
  try { const rows = await getClient().select("sticker_users", "select=line_user_id&limit=1"); out.db = "ok " + (rows?.length ?? 0); }
  catch (e) { out.db = "ERR " + String(e.message).slice(0, 200); }
  return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
};
