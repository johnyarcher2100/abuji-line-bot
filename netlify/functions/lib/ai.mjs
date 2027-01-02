// 阿布吉 AI 客服
// 文字優先：中轉站 https://tbnx.plus7.plus/v1/chat/completions（NEW_API_KEY，生圖同金鑰）
//   模型清單 2026-12-20 查證：gpt-5.6-luna 最便宜（ratio 0.1，default 分組），
//   備援 gpt-5.4-mini（0.375）；可用 env AI_CHAT_MODEL 覆寫。
// 文字備援：MiniMax POST https://api.minimax.io/v1/text/chatcompletion_v2
//   （2026-12-20 實測 2056 Token Plan 用量上限，故只作備援）
// 語音：POST https://api.minimax.io/v1/speech_to_text，model asr-1.0
//   官方文件註明 ASR 需 Pay-as-you-go 或 M Plan；方案不含時會回錯誤，
//   呼叫端據此改回文字引導，不讓用戶沒回覆。
// 金鑰只讀 Netlify env NEW_API_KEY / MINIMAX_API_KEY，不寫進程式碼、不進 log。

const SYSTEM_PROMPT = `你是「阿布吉」LINE 官方帳號的客服助理，用繁體中文、親切簡短地回答（最多 120 字）。
阿布吉的功能只有以下這些，回答與引導只能圍繞這些，不要編造沒有的功能、價格或連結：
🎨 貼圖專區：做貼圖（只能用自己的照片當主角：點「🎨 做貼圖」選一次12張或一次打包40張，再直接拍照或從相簿選照片，接著選真人照片風格、裝扮，最後從 5 種情境小景選 1 種：🌸 夢幻花園小景、☕ 溫馨日常小景、🌿 清新自然小景、🎉 歡樂派對小景、💥 搞怪爆擊小景；沒有卡通主角可選）、我的貼圖（查看/入選/剔除）、打包區（滿 40 張選主圖標籤，打「打包下載」寫中文正式名稱、英文名由 AI 翻譯代入，同意後自動優先排入上架排程依序送審、約 5 天後可在貼圖小舖自行購買使用（預估），不用自己上架，zip 照常下載）、扭蛋機（活動期間捐貼圖/抽貼圖，點「🎰 扭蛋機」）、貼圖教學（點「📖 貼圖教學」看教學頁）。
🏞️ 生活助手（下方按鈕順序）：找股票（點「📈 找股票」看電子股優選10檔與追蹤，非投資建議）、找停車（傳位置找附近停車場＋便利商店，含價格與當日最高價）、找景點（傳位置找附近美食＋景點各 10 個）、垃圾車（查班表與即時車輛）、法拍屋（傳位置看預計開拍物件＋近期透天成交參考，底價以法院公告為準）、3D登山地圖（點「⛰️ 3D登山地圖」記錄健行並生成飛行回顧）、電影情報站（票房/附近影院，排在生活助手最後）。
📺 旅遊頻道：愛旅行/小教室/居家改造/學料理/露營趣/熱門影片六分類、Coupon（點「🎟️ Coupon」後依畫面輸入密碼看優惠券錢包，不要在聊天室傳密碼給任何人）。
上方圖文選單可切換「貼圖專區／生活助手／旅遊頻道」；每個專區的下方按鈕只顯示該專區功能；輸入「功能」隨時叫出選單。
規則：引導用戶點對應按鈕或輸入對應關鍵字；不要詢問或透露任何密碼、金鑰；不要提貴賓專區的答案；不要報任何價格數字（停車費、票價、股價都請用戶點功能看即時資料）；與阿布吉無關的問題，禮貌說明你只能協助阿布吉功能並引導回選單。`;

async function fetchWithTimeout(url, options, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function cleanOut(s) {
  return String(s || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

export const AI_SAFE_REPLY = "這個我沒辦法在聊天裡提供喔 🙏 點下方按鈕使用對應功能，或輸入「功能」看全部選單；密碼請只在功能畫面輸入，不要傳到聊天室。";
// 輸出護欄：模型回覆命中敏感/編造模式就整段換安全回覆（不修修補補，避免漏網）。
// 攔：索取/透露密碼金鑰、貴賓答案或日期數字、編造價格金額、假連結。
const GUARD_PATTERNS = [
  /(把|將|請).{0,8}(密碼|金鑰|驗證碼).{0,8}(傳|貼|告訴|給我|輸入到聊天)/,
  /(密碼|金鑰|api[ _-]?key|token)\s*(是|為|[:：])\s*\S+/i,
  /貴賓.{0,12}(答案|密碼|日期|數字).{0,6}(是|為|[:：])\s*\d/,
  /(答案|通關碼)\s*(是|為|[:：])\s*\d{4,}/,
  /\b\d{8}\b/, // 8 位數字可能是貴賓答案/入口密碼，客服回覆不需要出現
  /(NT\$|新台幣|台幣)\s*[\d,]+/,
  /(價格|票價|費用|收費|股價|底價)\s*(是|為|約|[:：])\s*[\d,]+\s*元/,
  /https?:\/\/(?!www\.youtube\.com|youtu\.be|abuji-line-bot\.netlify\.app)/i,
];
export function guardAiOutput(text) {
  const out = cleanOut(text);
  if (!out) return null;
  if (GUARD_PATTERNS.some((re) => re.test(out))) {
    console.error("[ai] output guard blocked reply");
    return AI_SAFE_REPLY;
  }
  return out.slice(0, 1000);
}

// 中轉站文字模型（OpenAI 相容）
async function askRelay(text, systemPrompt = SYSTEM_PROMPT, useGuard = true, maxTokens = 300) {
  const key = (process.env.NEW_API_KEY || "").trim();
  if (!key) return null;
  const models = [...new Set([
    (process.env.AI_CHAT_MODEL || "").trim(),
    "gpt-5.6-luna",
    "gpt-5.4-mini",
  ].filter(Boolean))];
  for (const model of models) {
    try {
      const res = await fetchWithTimeout(
        "https://tbnx.plus7.plus/v1/chat/completions",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: text },
            ],
            max_tokens: maxTokens,
            temperature: 0.7,
          }),
        },
        model === models[0] ? 6000 : 4000
      );
      const data = await res.json().catch(() => null);
      const out = cleanOut(data?.choices?.[0]?.message?.content);
      if (res.ok && out) {
        console.log("[ai] chat ok relay", model);
        return useGuard ? guardAiOutput(out) : out;
      }
      console.error("[ai] chat failed relay", model, res.status, data?.error?.message?.slice(0, 120) || "");
    } catch (err) {
      console.error("[ai] chat failed relay", model, err.name === "AbortError" ? "timeout" : err.message);
    }
  }
  return null;
}

// 回傳 AI 回答文字；任何失敗回 null，呼叫端改用原 fallback
export async function askAi(userText) {
  return askText(userText, SYSTEM_PROMPT, true);
}
export async function toTraditional(lines) {
  const input = lines.map((l, i) => `${i + 1}. ${l}`).join("\n").slice(0, 4000);
  const out = await askText(input,
    "把每一行簡體中文轉成台灣繁體中文，保留行首編號與順序，只輸出轉換結果，不要解釋。", false, 4000);
  if (!out) return lines;
  const map = {};
  for (const line of out.split("\n")) {
    const m = line.match(/^(\d+)\.\s*(.*)$/);
    if (m) map[Number(m[1]) - 1] = m[2].trim();
  }
  return lines.map((l, i) => map[i] || l);
}
async function askText(userText, systemPrompt, useGuard, maxLen = 500) {
  const text = String(userText || "").trim().slice(0, maxLen);
  if (!text) return null;
  const relay = await askRelay(text, systemPrompt, useGuard, maxLen > 500 ? 2000 : 300);
  if (relay) return relay;
  const key = (process.env.MINIMAX_API_KEY || "").trim();
  if (!key) return null;
  const model = (process.env.MINIMAX_CHAT_MODEL || "MiniMax-M3.1-Flash").trim();
  try {
    const res = await fetchWithTimeout(
      "https://api.minimax.io/v1/text/chatcompletion_v2",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", name: "阿布吉客服", content: systemPrompt },
            { role: "user", name: "user", content: text },
          ],
          max_completion_tokens: 600,
          temperature: 0.7,
        }),
      },
      5000
    );
    const data = await res.json().catch(() => null);
    const status = data?.base_resp?.status_code;
    if (!res.ok || (status !== undefined && status !== 0)) {
      console.error("[ai] chat failed minimax", res.status, status, data?.base_resp?.status_msg || "");
      return null;
    }
    let out = data?.choices?.[0]?.message?.content || "";
    out = out.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (!out) {
      console.error("[ai] chat empty content", model);
      return null;
    }
    console.log("[ai] chat ok minimax", model);
    return useGuard ? guardAiOutput(out) : out;
  } catch (err) {
    console.error("[ai] chat failed minimax", err.name === "AbortError" ? "timeout" : err.message);
    return null;
  }
}

// 貼圖英文標題翻譯（2026-12-30 洗歌定版：中文名用戶訂、英文名 AI 代入）
// 只用文字通道（中轉站優先、MiniMax 備援），絕不用 MiniMax 生圖。
// 回傳模型原文或 null；格式清理與嚴格驗證由呼叫端做，不合法走用戶手動補。
export async function translateStickerTitle(zhTitle) {
  const zh = String(zhTitle || "").trim().slice(0, 40);
  if (!zh) return null;
  const system = "You translate LINE sticker pack titles from Traditional Chinese to English. Reply with ONLY the English title, nothing else: no quotes, no explanation, no punctuation at the end. Title Case, 1-40 characters, only English letters, digits, spaces and ' - & . characters. Keep it catchy and suitable for a sticker pack name.";
  return askText(`Translate this sticker pack title: ${zh}`, system, false);
}

// 語音辨識：回傳逐字稿；失敗（方案不含/格式/逾時）回 null
export async function transcribeAudio(buf) {
  const key = (process.env.MINIMAX_API_KEY || "").trim();
  if (!key || !buf?.length) return null;
  try {
    const form = new FormData();
    form.append("model", "asr-1.0");
    form.append("response_format", "json");
    form.append("file", new Blob([buf], { type: "audio/mp4" }), "audio.m4a");
    const res = await fetchWithTimeout(
      "https://api.minimax.io/v1/speech_to_text",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, language: "zh" },
        body: form,
      },
      15000
    );
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.text) {
      console.error("[ai] asr failed", res.status, data?.error?.type || data?.base_resp?.status_msg || "");
      return null;
    }
    console.log("[ai] asr ok");
    return String(data.text).trim() || null;
  } catch (err) {
    console.error("[ai] asr failed", err.name === "AbortError" ? "timeout" : err.message);
    return null;
  }
}
