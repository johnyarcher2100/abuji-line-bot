// relay 中轉站設定（2027-01-02 洗歌新增第二中轉站 Pockgo）
//
// 兩站皆為 New API 相容端點（/v1/images/edits、/v1/images/generations、
// model gpt-image-2），只差 base URL 與金鑰。金鑰只讀 Netlify env，
// 不寫入程式碼、不回傳、不 log 值。
//
// Env（Netlify 後台填寫）：
//   NEW_API_KEY        第一中轉站金鑰（既有，base AI_IMAGE_API_URL 或
//                      https://tbnx.plus7.plus）
//   POCKGO_API_KEY     第二中轉站金鑰（新增，base https://newapi.pockgo.com）
//                      別名 NEW_API_KEY_2 亦可，二擇一填即可
//   POCKGO_API_URL     第二站 base 覆寫（選填，預設 https://newapi.pockgo.com）
//   RELAY_PRIORITY     優先序切換（選填）：
//                        未設定 → 有填 POCKGO_API_KEY 就先試 Pockgo，
//                                 失敗退回第一站（舊站額度用完時的預設）
//                        "pockgo,primary" / "primary,pockgo" 明確排序
//                        "pockgo" 只用第二站、"primary" 只用第一站
//
// relayProviders() 回傳依優先序排列、且金鑰有填的站清單
// [{ name: "pockgo"|"primary", apiKey, base }]；呼叫端逐站嘗試，
// 明確 HTTP 錯誤（403 額度/429/5xx 等）才退下一站，避免逾時不明時
// 重複扣費。pickRelay() 只取第一站（機器人 lib/sticker.mjs 用）。

function cleanBase(url, fallback) {
  return String(url || fallback).trim().replace(/\/+$/, "").replace(/\/v1$/, "");
}

export function relayProviders(env = process.env) {
  const all = {
    pockgo: {
      name: "pockgo",
      apiKey: String(env.POCKGO_API_KEY || env.NEW_API_KEY_2 || "").trim(),
      base: cleanBase(env.POCKGO_API_URL, "https://newapi.pockgo.com"),
    },
    primary: {
      name: "primary",
      apiKey: String(env.NEW_API_KEY || env.AI_IMAGE_API_KEY || "").trim(),
      base: cleanBase(env.AI_IMAGE_API_URL, "https://tbnx.plus7.plus"),
    },
  };
  const raw = String(env.RELAY_PRIORITY || "").trim().toLowerCase();
  let order;
  if (raw) {
    order = raw.split(/[\s,>]+/).filter((n) => n === "pockgo" || n === "primary");
    if (!order.length) order = ["pockgo", "primary"];
  } else {
    order = ["pockgo", "primary"];
  }
  const seen = new Set();
  return order
    .filter((n) => !seen.has(n) && seen.add(n))
    .map((n) => all[n])
    .filter((p) => p.apiKey);
}

export function pickRelay(env = process.env) {
  const [first] = relayProviders(env);
  if (!first) {
    throw new Error("中轉站金鑰未設定（POCKGO_API_KEY / NEW_API_KEY）");
  }
  return first;
}
