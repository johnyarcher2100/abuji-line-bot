import { pickRelay } from "./relay.mjs";
// 貼圖大亨整合階段 1：核心做貼圖（只走中轉站 gpt-image-2，零依賴 fetch）
// 洗歌規則（2026-12-20）：做貼圖完全不用 MiniMax，MiniMax 只給 AI 助理（lib/ai.mjs）。
// 環境變數：NEW_API_KEY（Netlify 後台）、SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY
// 原則：本模組任何錯誤都只影響貼圖功能，不影響分類/coupon/貴賓等既有路徑。
// 【照片生圖鐵則 2026-12-20 洗歌定版，永遠不再犯】
// 1) 照片 prompt 全文零動物字眼，連「不要動物/柴犬/貓」否定詞都不准寫（會種概念）。
// 2) 身分鎖定放 prompt 最前＋結尾重申，不埋在長文中央。
// 3) 含動物/生物字眼的 subject/style 片段整段丟棄，固定真人主角。
// 4) 參考圖必帶真 PNG 走 edits；usage image_tokens=0 明示失敗，不交付錯主角。
// 5) 交版前逐字檢查照片 prompt：動物字眼=0、身分在最前、閘門存在，mock 全過才 push。
// 6) 真人照片使用專屬「真人照片風格」重新繪製（2026-12-21 洗歌定版），
//    不能套用原創卡通角色風格；Q版大頭/黏土公仔/毛絨布偶只在用戶選了
//    對應真人專屬風格時才出現，且仍須保留本人臉型、髮型與重要五官辨識。
// 7) 裝扮/場景/動作/情境同樣稽核：遮臉配件（墨鏡/眼罩/帽子）與變形動作
//    （星星眼/融化/靈魂出竅/四肢著地）照片模式一律換真人版，交版前全組合攔截驗證。
// 8) 真人照片規則（2026-12-21 洗歌）：必須保留本人臉型、髮型及重要五官，
//    不可以改變人物長相；允許更換服裝、表情、動作與情境。所選真人專屬風格
//    只改繪製媒材與該風格明定的比例（如Q版大頭小身體），眉眼耳鼻嘴的相對
//    形狀、間距與辨識特徵仍照參考照片，一眼認得出是本人。
// 9) 風格雙組架構（2026-12-21 洗歌）：主角先選；真人照片→8種真人專屬風格，
//    卡通主角→8種卡通專屬風格。兩組不可混用，舊風格按鈕依家族對應轉換。
// 10) 真人第1種「100%真實五官・輕美顏」（2026-12-21 洗歌）：寫實呈現本人，
//    臉型、髮型與重要五官100%照參考照片；美顏只優化膚質（均勻膚色、柔和光澤、
//    輕微淡化瑕疵），不改變人物長相。服裝、表情、動作與情境可換。
// 11) 場景規則（2026-12-21 洗歌定版）：8 種場景（心動夢幻/搞怪爆擊/暖心療癒/
//    酷炫潮流/清新活力/厭世崩潰/歡樂慶祝/極簡質感）＋純白背景＋自己輸入。
//    所有場景一律純白背景 #FFFFFF，只做人物周圍裝飾/光效/氣氛/視覺點綴，
//    禁完整室內/戶外/街道/森林等實景背景；場景不決定表情/動作/姿勢/手勢，
//    動作表情由貼圖文字與角色需求決定；裝飾不遮擋臉部/身體/手勢/文字；
//    真人照片、照片卡通化與 AI 原創卡通共用同一套場景規則；每張裝飾依文字
//    情緒適度調整但不改變人物設定；自訂場景只能增加周圍裝飾。
// 12) 情境小景模式（2026-12-27 P1 洗歌同意）：每格一座水彩 vignette 小場景、
//    四周留白、邊緣水彩暈開不規則形狀；去背 vignette 版 flood-fill 只吃
//    外圍純白（門檻更嚴），保留小景輪廓當貼圖輪廓、角色與小景內部白色不挖。
// 13) 照片-only＋5 小景（2026-12-30 洗歌定版，取代第 9/11 條的選項面）：
//    主角只能用照片（拍照/相簿/最近 5 張），固定主角與自訂主角全部消失；
//    照片後只出 9 種真人照片風格，再裝扮，場景只有情境小景恰好 5 種
//    （夢幻花園/溫馨日常/清新自然/歡樂派對/搞怪爆擊），無純白切換、
//    無純白背景、無自訂場景、無舊 8 種。sceneMode 新流程強制 vignette；
//    生成前與 background 端都 assert 有照片＋真人風格＋場景屬於 5 種之一，
//    缺任一停止請重來，不降級不轉換。舊卡點固定主角/卡通風格/舊場景
//    一律拒絕並導回照片步驟、真人風格或 5 小景重問，絕不生成。

// 場景強制規則：真人照片、照片卡通化人物與 AI 原創卡通人物共用同一套，
// 整組與單張 prompt 都必須帶入（見 generateStickerSheet / generateStickers）。
export const SCENE_RULES = "SCENE RULES (mandatory, identical for every character): every sticker background is pure white #FFFFFF only. The selected scene provides only small decorations, light effects, atmosphere and visual accents around the character; the background itself stays empty pure white #FFFFFF, with no complete indoor room, outdoor place, street, forest or any realistic scenery, horizon or walls. The scene never decides the facial expression, body action, pose or gesture; expression, action and emotion come only from the assigned sticker text and the character requirements. Decorations stay around the character and never cover the face, body, gestures or sticker text. Adapt each sticker's scene decorations moderately to its text and emotion without changing the character design. A custom scene may only add surrounding decorations and must keep the pure white #FFFFFF background and the character as the sole subject.";
// 道具優先規則：該格 ACTION 的手持道具是唯一手持道具，裝扮/場景裝飾不得另外塞競爭手持道具
// （例：暖心療癒場景的咖啡杯只能是周圍小裝飾，不能變成主角捧著的東西，除非梗字本身是咖啡）。
// 情境小景模式規則（P1）：與 SCENE_RULES 二選一，依 sceneMode 帶入整組/單張 prompt。
// 文字刻意避開照片 prompt 審計禁字（零動物字眼、無媒材洩漏字），真人/卡通共用。
export const VIGNETTE_SCENE_RULES = "VIGNETTE SCENE RULES (mandatory, identical for every character): each sticker sits inside its own small watercolor vignette scene island centered in its cell, surrounded on all four sides by generous empty pure white #FFFFFF margin (at least about one fifth of the cell width on every side); the vignette never touches any cell edge and never merges with a neighboring cell, leaving clean white gutters between cells for cropping. The vignette edge is an irregular organic shape where soft watercolor washes bleed and feather out into the white, with visible watercolor granulation and soft color pooling near the edge; there is no rectangular frame, no straight border line and no hard cropped rectangle anywhere. Inside the vignette is one small coherent setting that fits the selected scene atmosphere and that sticker's text emotion: a simple ground or floor wash, a soft sky or backdrop wash, and two to four small setting elements around the character. The character stays the clear main subject inside the vignette, larger than every setting element. The vignette setting never decides the facial expression, body action, pose or gesture; expression, action and emotion come only from the assigned sticker text and the character requirements. Setting elements stay around the character and never cover the face, body, gestures or sticker text. The sticker text sits inside the vignette area in very large bold letters and never covers the face. Adapt each sticker's small setting moderately to its text and emotion without changing the character design. The selected vignette scene keeps the white margin, the irregular bleeding watercolor edge and the character as the sole main subject.";
export const SCENE_MODES = {
  white: { label: "🤍 純白貼圖模式" },
  vignette: { label: "🌄 情境小景模式" },
};
// 舊狀態/舊卡無 sceneMode（undefined/null/空字串）預設純白，不卡死；
// 非空未知值回 null，生成閘門 assertSceneMode 停止，絕不靜默降級成別的模式。
export function normalizeSceneMode(sceneMode) {
  if (sceneMode === undefined || sceneMode === null || sceneMode === "") return "white";
  return SCENE_MODES[sceneMode] ? sceneMode : null;
}
// 兩模式（2026-12-27 洗歌定版）：set12 一次12張原流程入選打包；
// pack40 一次打包輸出，自動分批 12+12+12+4 組成40張、自動入打包選主圖標籤產zip。
export const GEN_MODES = {
  set12: { label: "🎨 一次12張", desc: "一次一組 12 張，喜歡的按入選，再到打包區打包" },
  pack40: { label: "📦 一次打包輸出", desc: "自動分批生成 40 張，直接入打包區並完成整組 zip（會取代打包區現有清單）" },
};
export function normalizeGenMode(m) { return m === "pack40" ? "pack40" : m === "set12" || m == null || m === "" ? "set12" : null; }
export function pack40Batches() { return [12, 12, 12, 4]; }
export function genModeQuickReply(flowId = null) {
  const suffix = flowId ? `:${flowId}` : "";
  return { items: Object.entries(GEN_MODES).map(([k, v]) => ({ type: "action", action: {
    type: "postback", label: v.label, data: `sticker:genmode:${k}${suffix}`, displayText: v.label } })) };
}
export function assertSceneMode(sceneMode) {
  const m = normalizeSceneMode(sceneMode);
  if (!m) throw new Error(`場景模式未知（${sceneMode}），已停止生成，請重新選場景模式`);
  return m;
}
export function sceneModeLabel(sceneMode) {
  return SCENE_MODES[normalizeSceneMode(sceneMode) || "white"].label;
}
export function sceneRulesFor(sceneMode) {
  return assertSceneMode(sceneMode) === "vignette" ? VIGNETTE_SCENE_RULES : SCENE_RULES;
}
export const PROP_PRIORITY_RULE = "PROP PRIORITY (mandatory): the only handheld prop(s) in each sticker are the one(s) named in that sticker's assigned action. Outfit items and scene decorations are clothing or small surrounding decorations only; never turn them into an extra handheld prop competing with the action prop (for example a coffee cup from the scene decoration stays a tiny decoration around the character and is never held in the hands, unless the assigned action or text itself is about coffee). If the assigned action names no handheld prop, the hands stay empty and show only the assigned gesture.";

// ── 風格雙組架構（2026-12-21 洗歌定版）──
// A. 真人照片專屬風格：針對真人照片重新繪製（不是套濾鏡），保留五官辨識。
export const PHOTO_STYLES = {
  photo_korean: { label: "📸 100%真實五官・輕美顏", prompt: "dedicated real-person photo style: photorealistic rendering of the exact same person from the reference photo with 100% faithful real facial features, natural adult proportions, real hair strands and realistic clothing fabric; preserve that exact person's face shape, hairstyle, eyebrows, eye shape and spacing, nose, mouth, lips, ears, cheekbones, chin and jawline exactly as in the reference photo; subtle beauty retouching limited to skin quality only: smoother and more even skin tone, soft healthy glow, gently softened blemishes, redness and dark circles, while keeping natural visible skin texture and pores; the person's identity, facial proportions and appearance stay exactly the same" },
  photo_japanese_q: { label: "📸 日系Q版真人風", prompt: "dedicated real-person photo style: redraw the person from the reference photo in Japanese chibi proportions with a big head and small body, cute rounded rendering, keeping that exact person's recognizable face shape, hairstyle and facial features clearly identifiable" },
  photo_watercolor_q: { label: "📸 水彩似顏繪Q版", prompt: "dedicated real-person photo style: redraw the person from the reference photo as a watercolor portrait caricature in chibi proportions, head-to-body ratio about 1:1.2, big head and small body, large expressive eyes, delicate fine linework, soft watercolor washes with gentle bleeding edges, visible paper texture, clean soft colors and warm storybook mood, keeping that exact person's recognizable face shape, hairstyle, hair color, hair length, parting and facial features clearly identifiable in every sticker" },
  photo_american: { label: "📸 美式漫畫真人風", prompt: "dedicated real-person photo style: redraw the person from the reference photo as an American comic character, bold thick outlines, high contrast colors, dynamic comic expression, keeping that exact person's recognizable face shape, hairstyle and facial features" },
  photo_clay: { label: "📸 3D黏土真人公仔", prompt: "dedicated real-person photo style: redraw the whole person from the reference photo as a handmade 3D clay figure with sculpted clay texture and soft studio lighting, keeping that exact person's recognizable face shape, hairstyle and facial features clearly identifiable in clay form" },
  photo_watercolor: { label: "📸 水彩插畫真人風", prompt: "dedicated real-person photo style: redraw the person from the reference photo as a gentle watercolor picture-book character, soft washes, visible paper texture, warm storybook mood, keeping that exact person's recognizable face shape, hairstyle and facial features" },
  photo_doodle: { label: "📸 手繪塗鴉真人風", prompt: "dedicated real-person photo style: redraw the person from the reference photo as a hand-drawn doodle illustration, loose sketch lines and marker strokes, playful notebook energy, keeping that exact person's recognizable face shape, hairstyle and facial features" },
  photo_plush: { label: "📸 毛絨布偶真人風", prompt: "dedicated real-person photo style: redraw the whole person from the reference photo as a soft plush fabric doll with stitched seams and fuzzy textile texture, keeping that exact person's recognizable face shape, hairstyle and facial features clearly identifiable in plush form" },
  photo_retro: { label: "📸 復古潮流真人風", prompt: "dedicated real-person photo style: redraw the person from the reference photo in retro print street-fashion comic style, halftone texture, limited vintage palette, bold graphic shapes, keeping that exact person's recognizable face shape, hairstyle and facial features" },
};
// B. 卡通主角專屬風格：原創卡通角色使用，不套真人照片轉換規則。
export const CARTOON_STYLES = {
  cartoon_korean: { label: "🎨 韓系網漫風", prompt: "Korean webtoon sticker style, clean elegant linework, soft cel shading, pastel colors, warm gentle expression, cozy and comforting" },
  cartoon_japanese_q: { label: "🎨 日系Q萌風", prompt: "Japanese chibi sticker style, big head small body, big sparkling eyes, delicate cute character design, manga emotion effects" },
  cartoon_american: { label: "🎨 美式漫畫風", prompt: "American comic sticker style, bold thick outlines, high contrast colors, halftone accents, dynamic exaggerated comic expression" },
  cartoon_clay: { label: "🎨 3D黏土公仔風", prompt: "3D clay figure style, rounded sculpted character, soft studio lighting, delicate handmade clay texture, collectible figure look" },
  cartoon_watercolor: { label: "🎨 水彩繪本風", prompt: "watercolor picture-book sticker style, soft washes, visible paper texture, gentle storybook colors and mood" },
  cartoon_doodle: { label: "🎨 手繪塗鴉風", prompt: "hand-drawn doodle sticker style, casual loose lines, simple shapes, visible sketch strokes, lively expressive face" },
  cartoon_plush: { label: "🎨 毛絨布偶風", prompt: "soft plush doll sticker style, fuzzy fabric texture, stitched seams, stuffed-toy proportions, cozy handmade look" },
  cartoon_retro: { label: "🎨 復古潮流漫畫風", prompt: "retro print street-fashion comic sticker style, halftone texture, limited vintage palette, bold graphic shapes, trendy poster energy" },
};
// 舊版單組風格 key 只為舊卡/舊狀態相容，不再顯示給用戶選。
const LEGACY_STYLES = {
  korean: { label: "🥰 韓系療癒", prompt: CARTOON_STYLES.cartoon_korean.prompt },
  worker: { label: "🤣 厭世社畜", prompt: CARTOON_STYLES.cartoon_korean.prompt },
  meme: { label: "🤪 迷因表情", prompt: CARTOON_STYLES.cartoon_american.prompt },
  clay: { label: "✨ 立體黏土", prompt: CARTOON_STYLES.cartoon_clay.prompt },
  animal: { label: "🐱 擬人動物", prompt: CARTOON_STYLES.cartoon_korean.prompt },
  taiwan: { label: "🔥 台味嘴砲", prompt: CARTOON_STYLES.cartoon_retro.prompt },
  doodle: { label: "🖍️ 手繪塗鴉", prompt: CARTOON_STYLES.cartoon_doodle.prompt },
  anime: { label: "🌸 日系Q版", prompt: CARTOON_STYLES.cartoon_japanese_q.prompt },
};
export const STYLES = { ...PHOTO_STYLES, ...CARTOON_STYLES, ...LEGACY_STYLES };
// 風格家族對應：同一家族在真人組/卡通組各有專屬版，舊 key 也歸到家族。
const STYLE_FAMILY = {
  korean: "korean", worker: "korean", animal: "korean", cute: "korean",
  meme: "american", taiwan: "retro", clay: "clay", doodle: "doodle", anime: "japanese_q",
};
// 依主角類型把任何風格 key（新組/另一組/舊版）轉成正確組別的專屬風格，兩組不混用。
export function resolveStyleKey(style, isPhoto) {
  const raw = String(style || "");
  const family = STYLE_FAMILY[raw] || raw.replace(/^(photo|cartoon)_/, "");
  const key = `${isPhoto ? "photo" : "cartoon"}_${family}`;
  return (isPhoto ? PHOTO_STYLES : CARTOON_STYLES)[key] ? key : (isPhoto ? "photo_korean" : "cartoon_korean");
}
// 風格家族判定：photo=真人專屬、cartoon=卡通專屬、legacy=舊版單組、null=未知
export function styleFamilyOf(style) {
  const raw = String(style || "");
  if (PHOTO_STYLES[raw]) return "photo";
  if (CARTOON_STYLES[raw]) return "cartoon";
  if (LEGACY_STYLES[raw] || STYLE_FAMILY[raw]) return "legacy";
  return null;
}
// 生成閘門（2026-12-24 全可能性 audit）：風格家族與主角類型不符一律停止，
// 絕不自動轉換成用戶沒選的卡通化/寫實風格，也絕不因照片遺失降級成卡通。
// 舊版 key 只准在卡通主角同家族對應（anime->cartoon_japanese_q 等用戶當初選的風格）；
// 照片主角遇到舊版/卡通 key 必須回真人風格選單重選，不轉換。
export function assertStyleForMode(style, photoUrl) {
  const fam = styleFamilyOf(style);
  if (!photoUrl)
    throw new Error("做貼圖只能用照片當主角，缺少參考照片，已停止生成，請重新拍照或從相簿選照片");
  if (fam !== "photo")
    throw new Error(`照片主角風格不符（${style || "缺失"} 不是真人專屬風格），已停止生成，請重新選真人照片風格`);
  return style;
}
export function assertSubjectPresent(subject) {
  const t = String(subject || "").trim();
  if (!t || t.startsWith("場景裝飾")) throw new Error("主角選擇遺失（subject 空或只剩場景裝飾），已停止生成以免生錯主角");
}
export function styleLabel(style, isPhoto) {
  return STYLES[resolveStyleKey(style, isPhoto)]?.label || STYLES[style]?.label || "";
}
export const STICKERS_PER_SET = 2;
export const DAILY_LIMIT = 3; // 每人每天最多 3 組，控制 AI 費用

const EXPRESSIONS = [
  { emotion: "開心", face: "eyes curved into happy crescents, big open smile", body: "both arms raised, small jump", effect: "sparkling stars", text: "太好了！", scene: "celebrating good news" },
  { emotion: "躺平", face: "blissful closed eyes, lazy smile", body: "lying flat under a cozy blanket, only head and feet out", effect: "soft Zzz and hearts", text: "我只想躺平", scene: "refusing to work, cozy lazy day" },
  { emotion: "著急等待", face: "sweating, anxious wide eyes, biting lip", body: "hugging knees, staring at phone", effect: "sweat drops and clock marks", text: "在線等，急！！", scene: "waiting urgently for a reply" },
  { emotion: "驚訝佩服", face: "star-shaped sparkling eyes, open mouth", body: "double thumbs up leaning forward", effect: "big sparkles", text: "超有料！！", scene: "impressed by someone amazing" },
  { emotion: "沒問題", face: "winking, confident grin", body: "OK hand sign close to face", effect: "red accent marks", text: "OK的啦！", scene: "reassuring, no problem at all" },
  { emotion: "吃土", face: "teary eyes, pouting", body: "sitting on ground holding a bowl of dirt", effect: "empty wallet beside", text: "吃土吧", scene: "broke after shopping too much" },
  { emotion: "躲藏", face: "only eyes peeking, nervous", body: "hiding under a blanket with just head out", effect: "sweat drop", text: "躲好躲滿", scene: "hiding from work or trouble" },
  { emotion: "懂了", face: "bright understanding eyes, nodding smile", body: "holding an open notebook and pen", effect: "light bulb above head", text: "懂了", scene: "finally understanding something" },
  { emotion: "大笑", face: "eyes squeezed shut, tears of laughter, wide open mouth", body: "holding belly, leaning back laughing", effect: "ha-ha marks and tears", text: "太好笑了", scene: "laughing at a funny message" },
  { emotion: "警告", face: "pinching nose, rolling eyes, annoyed", body: "one hand raised in a stop gesture", effect: "anger vein mark", text: "別逼我出手", scene: "warning someone not to push it" },
  { emotion: "愛心攻擊", face: "blushing, heart-shaped eyes, sweet smile", body: "hugging a big heart, scattering flower petals", effect: "floating hearts and petals", text: "愛心攻擊", scene: "sending love to someone" },
  { emotion: "掰掰", face: "cheerful smile, one eye winking", body: "waving one hand high, small hop", effect: "sparkles", text: "掰掰", scene: "saying goodbye" },
  { emotion: "早安", face: "sleepy half-open eyes, soft smile", body: "stretching arms, holding coffee", effect: "morning sun", text: "早安", scene: "morning greeting" },
  { emotion: "晚安", face: "closed sleepy eyes, yawning", body: "hugging pillow lying down", effect: "moon and stars", text: "晚安", scene: "good night" },
  { emotion: "收到", face: "serious nodding, focused eyes", body: "saluting with notebook", effect: "check mark", text: "收到！", scene: "confirming a message" },
  { emotion: "抱歉", face: "teary guilty eyes, wobbly mouth", body: "bowing deeply, hands together", effect: "sweat drops", text: "抱歉啦", scene: "apologizing" },
  { emotion: "等等", face: "panicked wide eyes", body: "running with arms flailing, motion blur legs", effect: "speed lines", text: "等我一下", scene: "asking to wait" },
  { emotion: "崩潰", face: "screaming, hands on head, messy", body: "kneeling, head in hands", effect: "cracked background marks", text: "", scene: "total meltdown, signature visual gag" },
  { emotion: "靈魂出竅", face: "blank empty eyes, pale", body: "slumped, ghost soul floating out of mouth", effect: "small ghost", text: "", scene: "exhausted soul leaving body, signature gag" },
  { emotion: "變一灘", face: "melted flat face on floor", body: "melted into a puddle on the ground", effect: "puddle splash", text: "我融化了", scene: "melted from heat or tiredness, signature gag" },
  { emotion: "被現實打趴", face: "dizzy spiral eyes, tongue out", body: "lying face down flat, arms spread", effect: "stars circling head", text: "", scene: "knocked down by reality, signature gag" },
  { emotion: "傻眼", face: "blank stare, mouth slightly open", body: "frozen still, head tilted", effect: "ellipsis dots", text: "傻眼", scene: "speechless at something absurd" },
  { emotion: "委屈", face: "big teary puppy eyes, trembling lip", body: "hugging knees in corner", effect: "rain cloud above", text: "委屈", scene: "feeling wronged, seeking comfort" },
  { emotion: "撒嬌", face: "blushing, sparkling pleading eyes", body: "hands clasped under chin, leaning in close-up", effect: "hearts", text: "拜託嘛", scene: "begging cutely" },
];
export const MEME_TEXTS = [
"太好了！","哈哈哈","笑死","真的假的","是在哈囉","最好是","懂了","收到！","OK的啦！","謝謝你","抱歉啦","等我一下","早安","晚安","加油！","愛你","想你了","抱抱","拜託嘛","委屈","傻眼","崩潰了","心累","躺平了","我只想躺平","吃土吧","躲好躲滿","在線等，急！！","超有料！！","別逼我出手","愛心攻擊","掰掰","太好笑了","我融化了","靈魂出竅","被打趴了","救命啊","不行了","放過我","別鬧了","有事嗎","沒事了","穩了","衝啊","先睡了","餓了","想吃東西","沒錢了","月底了","發薪日","星期一","下班了","放假了","出去玩","在家耍廢","追劇中","打電動","健身去","減肥明天","再吃一口","咖啡續命","珍奶萬歲","夜市走起","下雨了","熱爆了","冷死了","塞車中","遲到了","快到了","迷路了","手機沒電","網路斷了","訊息已讀","不回訊息","已讀亂回","貼圖支援","表情包來了","截圖存證","八卦時間","吃瓜中","看戲中","鼓掌","撒花","恭喜發財","生日快樂","新年快樂","聖誕快樂","情人節快樂","母親節快樂","父親節快樂","中秋快樂","端午快樂","萬聖節快樂","考試加油","面試順利","升職加薪","業績達標","老闆英明","同事救我","會議中","加班中","趕工中","交報告","被罵了","裝沒事","強顏歡笑","表面淡定","內心崩潰","無奈","翻白眼","不想說話","讓我靜靜","別吵我","走開啦","黏著你","不理你了","生氣了","哄我","親一個","晚安好夢","早安呀","午安","吃飯了嗎","睡了嗎","在幹嘛","想我沒","好久不見","約起來","說走就走","下次一定","改天再說","再考慮","我再想想","隨便啦","都可以","你決定","聽你的","我沒意見","真的嗎","騙人的吧","不可能","絕對是","沒錯","就是這樣","原來如此","長知識了","學到了","筆記一下","收藏了","分享給你","傳給朋友","群組熱鬧","大家晚安","大家早安","辛苦了","謝謝大家","感恩","珍惜","幸福","快樂","開心","滿足","療癒","放鬆","深呼吸","慢慢來","沒關係","會好的","一切順利","好運來","福氣滿滿","財源滾滾","平安健康","心想事成","夢想成真","勇敢一點","相信自己","你可以的","我陪你","別怕","有我在","靠我","交給我","包在我身上","小事一樁","輕鬆啦","沒問題","搞定了","完成了","成功了","勝利","冠軍","第一名","太強了","佩服","大神","高手","學霸","天才","可愛爆了","萌翻了","帥翻了","美翻了","酷斃了","潮爆了","閃亮登場","主角光環","氣場全開","霸氣外露","溫柔體貼","貼心","細心","用心","真心","誠意滿滿","驚喜","禮物來了","紅包拿來","請客","我請客","下次你請","AA制","記帳中","省錢中","剁手了","買買買","購物車滿了","快遞到了","拆包裹","新衣服","新髮型","變漂亮了","變帥了","減肥成功","運動打卡","跑步去","爬山去","露營去","海邊走起","旅行中","拍照打卡","美食獵人","吃貨日常","甜點時間","下午茶","宵夜時間","火鍋萬歲","燒烤走起","壽司控","拉麵控","雞排加珍奶","滷肉飯","牛肉麵","小籠包","蔥油餅","蚵仔煎","芒果冰","鳳梨酥","太陽餅","伴手禮","台灣味","高鐵衝刺","環島中","墾丁度假","花蓮好美","台南美食","台北101","九份老街","阿里山日出","日月潭","太魯閣","澎湖花火","馬祖藍眼淚","笑瘋了","我先笑","太扯了","認真嗎","不會吧","天啊","喔買尬","好誇張","冷靜點","深呼吸一下","先別急","慢慢說","我聽著","繼續說","然後呢","所以咧","重點是","說重點","長話短說","一言難盡","無話可說","我也是","同感","懂你","抱緊處理","摸摸頭","不哭不哭","眼淚擦擦","振作起來","明天會更好","先吃飯","先睡覺","先洗澡","出門了","到家了","在路上","等紅燈","找車位","停好了","買好了","寄出了","收到了嗎","看到了","回覆我","打給我","傳訊息","開會勿擾","忙碌中","請稍候","馬上好","快好了","差不多了","完美","剛剛好","就是它","選這個","不要這個","換一個","再來一次","重來","先這樣","就這樣吧","算了啦","隨緣吧","佛系","躺著贏","站著睡","坐著發呆","腦袋空空","靈魂放假","身體在上班","心在放假","週五了","週末愉快","連假來了","收假了","開工大吉","下班衝刺","打卡下班","準時下班","拒絕加班","薪水小偷","摸魚中","假裝忙碌","會議好長","報告好難","簡報救我","客戶來了","老闆來了","快跑","裝忙","低頭族","滑手機","電量告急","充電中","訊號不好","WiFi救我","當機了","重開機","截圖了","直播中","上線了","下線了","勿擾模式","靜音中","鬧鐘響了","賴床中","起不來","再睡五分鐘","夢醒了","做夢中","夢到你","好夢","惡夢退散","睡飽了","精神百倍","電力滿格","需要咖啡","需要珍奶","需要宵夜","需要抱抱","需要放假","需要加薪","需要好運","好運連連","抽中了","中獎了","撿到寶","賺到了","省到了","划算","超值","必買","已下單","出貨了","到貨了","取貨去","推薦給你","私藏名單","口袋名單","必吃清單","踩雷了","避雷","推推","大推","真心推","回購中","牽牽","下班牽牽","累累牽牽","不要生氣牽牽","心動了","暈了暈了","戀愛腦","上頭了","懂的就懂","觸爛","嗯嗯","好喔","了解","知道了","收到收到","好的好的","可以可以","行行行","蛤","虫合","尊嘟假嘟","真的喔","假的啦","離譜","太離譜了","好扯喔","笑到不行","哈哈哈哈","笑爛","快笑死","破防了","哭了","哭爆","感動哭","無語了","傻爆眼","精神登出","累了毀滅吧","擺爛了","開擺","卷不動了","社恐發作","I人模式","腦霧了","暈碳了","不想上班","上班好累","想離職","好吧星期一","超頂","超派","絕了","太絕了","硬控我了","好厲害","超厲害","膜拜大佬","求帶飛","餓爆了","想喝珍奶","來杯咖啡","吃什麼好","真冰涼","馬上到","快點啦","別急別急","在門口了","出發了","我都行","你選就好","沒事沒事","冷靜冷靜","接住你","情緒價值","留友看","已購買小孩愛吃","這人一直刷我卡","放假啦","下班啦","下頭了",
];
// 梗話抽選鐵則（2026-12-27 洗歌定版）：500 組像一副牌輪替抽，出過的本輪
// 暫時不出，未出的優先，整副抽完才洗牌開新一輪，讓 500 組全數更容易出現。
// 狀態存 sticker_state.data.memeCycle={round,queue,history}（每位用戶各自一副牌；
// queue=本輪還沒出的抽牌順序，history=出過的先後順序）。
// 洗新牌時依上次出現先後排：越久沒出越前面、剛出過壓最後。
// 舊用戶沒有 memeCycle 時，用 recentMemeTexts（最近 120）當已出種子：
// 先抽其餘 380 個，種子那 120 個等洗牌壓底後才回來，不會一上線就重出。
// 同組不重複、情緒類別每組最多 2（湊不滿才放寬，但仍只從牌堆抽）。
// prompt 不准寫固定範例字讓模型照抄（舊版 12 個範例字每組都出現=重複主因）。
const MEME_SET = new Set(MEME_TEXTS);
function shuffleInPlace(pool, random) {
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}
// 洗牌時先排好整副牌的抽牌順序：每 12 張一組、情緒類別每組最多 2，
// 之後照順序抽，不再跳著抽打亂輪替（跳抽會讓剛出過的提早重複）。
function arrangeDeck(cards, random, shuffleFirst = true) {
  const remaining = shuffleFirst ? shuffleInPlace([...cards], random) : [...cards], deck = [];
  while (remaining.length) {
    const block = [], catCount = {};
    for (const t of remaining) {
      if (block.length >= 12) break;
      const cat = classifyMemeText(t);
      if ((catCount[cat] || 0) >= 2) continue;
      catCount[cat] = (catCount[cat] || 0) + 1;
      block.push(t);
    }
    for (const t of remaining) {
      if (block.length >= 12) break;
      if (!block.includes(t)) block.push(t);
    }
    deck.push(...block);
    const taken = new Set(block);
    for (let i = remaining.length - 1; i >= 0; i--) if (taken.has(remaining[i])) remaining.splice(i, 1);
  }
  return deck;
}
export function normalizeMemeCycle(cycle, recent = [], random = Math.random) {
  const round = Number.isInteger(cycle?.round) && cycle.round > 0 ? cycle.round : 1;
  if (cycle && Array.isArray(cycle.queue)) {
    const queue = [...new Set(cycle.queue.filter((t) => MEME_SET.has(t)))];
    const rec = [...new Set((cycle.history || cycle.recent || []).filter((t) => MEME_SET.has(t)))].slice(-500);
    return { round, queue, history: rec };
  }
  const seed = [...new Set((cycle?.used || recent || []).filter((t) => MEME_SET.has(t)))];
  const seedSet = new Set(seed);
  return { round, queue: arrangeDeck(MEME_TEXTS.filter((t) => !seedSet.has(t)), random),
    history: seed.slice(-500) };
}
// 併發合併：同輪牌堆取交集（任一組抽走的都算出過，不重出）、recent 取聯集；
// 不同輪取較新輪，舊牌堆不可復活，否則洗牌後又被舊快照補回、永遠輪不完。
export function mergeMemeCycle(a, b) {
  if (!a) return b ? normalizeMemeCycle(b) : undefined;
  if (!b) return normalizeMemeCycle(a);
  const ca = normalizeMemeCycle(a), cb = normalizeMemeCycle(b);
  if (ca.round !== cb.round) return ca.round > cb.round ? ca : cb;
  const inB = new Set(cb.queue);
  return { round: ca.round, queue: ca.queue.filter((t) => inB.has(t)),
    history: [...new Set([...ca.history, ...cb.history])].slice(-500) };
}
export function pickMemeTextsCycle(count = 12, cycle = null, recent = [], random = Math.random) {
  const cur = normalizeMemeCycle(cycle, recent, random);
  let queue = [...cur.queue], round = cur.round, reset = false;
  const picked = queue.splice(0, count); // 照排好的順序抽，未出的優先
  if (picked.length < count) { // 整副抽完才洗牌：最近 120 個壓牌底，同組不重複
    reset = true; round += 1;
    // 依上次出現先後排新牌：越久沒出的越前面、剛出過的壓最後，
    // 每 50 個一帶洗牌保留隨機，避免洗牌後剛出過的馬上又重複。
    const history = [...cur.history, ...picked].filter((t) => !picked.includes(t));
    const aged = [...new Set(history)].filter((t) => MEME_SET.has(t));
    const unseen = MEME_TEXTS.filter((t) => !aged.includes(t) && !picked.includes(t));
    const banded = [...shuffleInPlace(unseen, random)];
    for (let i = 0; i < aged.length; i += 50)
      banded.push(...shuffleInPlace(aged.slice(i, i + 50), random));
    queue = arrangeDeck(banded, random, false);
    picked.push(...queue.splice(0, count - picked.length));
  }
  const next = { round, queue, history: [...cur.history, ...picked].slice(-500) };
  return { texts: picked, cycle: next, reset, remaining: queue.length };
}
export function pickMemeTexts(count = 12, recent = [], random = Math.random) {
  // 相容舊呼叫：recent 陣列當已出種子；要存回輪替狀態請用 pickMemeTextsCycle。
  return pickMemeTextsCycle(count, null, recent, random).texts;
}
// 單張模式每次從情境池抽不同組合，不要永遠只出池裡前兩張。
export function pickStickerExpressions(count = STICKERS_PER_SET, random = Math.random) {
  const pool = [...EXPRESSIONS];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  // 文字與動作強綁定：情境池的 text 本來就配它的 face/body，不再隨機換梗字造成文圖不符。
  return pool.slice(0, count);
}
// 主角範例只示範「固定設定」的方法，不是把每個主角都套成同一個女孩；
// 畫風跟著用戶選的風格走（可愛風才是 3D chibi，動漫/像素/簡約各走各的），
// 不要在這裡再強制 3D，否則會跟用戶選的風格互相打架。
// 照片 prompt 只用正向描述、絕不出現任何動物字眼：否定詞（never animal/dog/cat…）
// 會把動物概念種進模型（negation priming），2026-12-20 實測照片仍生出動物即與此有關。
const PHOTO_BIBLE = "CRITICAL PHOTO IDENTITY: the protagonist in every sticker is the real human person in the attached reference photo, and only that person, redrawn in the selected dedicated real-person photo style. " +
  "Preserve that person's exact recognizable appearance within that style's rendering: the same face shape and facial proportions; the same eyebrows, eye shape, eye size and spacing; the same nose shape, mouth shape, lips, ears, cheekbones, chin and jawline; the same hairstyle, hair color, hair length, hairline and parting; the same age impression, skin tone, and any distinctive facial features visible in the reference photo, so the person is instantly recognizable as themselves. " +
  "The selected dedicated photo style decides the rendering medium and any proportions it explicitly specifies, while the identity anchors above never change. The outfit, facial expression, body action and pose, and the situation, scene atmosphere, props and decorative effects around the person may change; the chosen outfit may replace the clothing in the reference photo. Even a very exaggerated expression only moves the facial muscles; the underlying eyebrows, eyes, nose, mouth, ears, face shape and hairstyle remain that exact person's. " +
  "Changing the outfit never changes the person's apparent age: keep exactly the age impression shown in the reference photo in every sticker; clothing is only clothing worn by that same person at that same age, and only the clothing changes, never the age.";

// ── CHARACTER_BIBLE 四錨點（2026-12-27 P0，學似顏繪一致性）──
// 每格重申同一組錨點：髮型、招牌服裝、主色、品牌道具，換情境不換人。
export function characterAnchors({ subject = "", photoUrl = null } = {}) {
  const outfit = String(subject || "").split("，").find((x) => /穿搭|職場|居家|學院|運動|奇幻|街頭|節慶|穿上|換上|搭配/.test(x)) || "";
  return {
    hair_anchor: photoUrl
      ? "the exact hairstyle, hair color, hair length, hairline and parting shown in the reference photo, identical in every sticker"
      : "the protagonist's fixed hair or surface design from its character description, identical in every sticker",
    signature_outfit: outfit
      ? `the chosen outfit as the signature outfit (${outfit}), worn consistently as the base outfit in every sticker; only small action props change`
      : "one signature base outfit invented for this protagonist and worn consistently in every sticker; only small action props change",
    palette: "one fixed palette of 2-3 main colors for outfit, accessories and decorations, identical in every sticker",
    brand_props: "one or two small signature props or accessories from the character design recurring as surrounding decoration in at least half the stickers, never covering the face or text and never replacing the assigned action prop",
  };
}
export function characterAnchorText(opts = {}) {
  const a = characterAnchors(opts);
  return `CHARACTER ANCHORS (identical in every sticker, repeat exactly): hair_anchor: ${a.hair_anchor}. signature_outfit: ${a.signature_outfit}. palette: ${a.palette}. brand_props: ${a.brand_props}.`;
}

const CHARACTER_BIBLE = "CRITICAL: the protagonist is EXACTLY what the user subject says and nothing else. Never substitute a different character, species or body plan for the one the subject names. The body must clearly be that exact protagonist with its own defining features. Outfit and accessories are worn BY that protagonist, they never change its identity or species. Invent one complete consistent design for THAT protagonist (face, hair or surface texture, signature accessory, outfit, main colors, proportions) and keep that identity and base outfit identical in every sticker; only the assigned action, expression, framing, props and text design vary. Style changes rendering and mood only, never the species or body plan.";

// ── Supabase（沿用 coupon 的 client 介面：select/insert/upsert/update）──
export async function ensureStickerUser(db, userId) {
  const rows = await db.select("sticker_users", `line_user_id=eq.${encodeURIComponent(userId)}&select=line_user_id&limit=1`);
  if (rows?.length) return rows[0];
  const inserted = await db.insert("sticker_users", { line_user_id: userId });
  return inserted[0];
}

export async function getState(db, userId) {
  const rows = await db.select("sticker_state", `line_user_id=eq.${encodeURIComponent(userId)}&limit=1`);
  return rows?.[0] || null;
}
// 打包選入清單存在 data.pack，任何流程切換狀態都不能把它洗掉，
// 不然用戶選了幾張、去做新貼圖回來就全忘了。
// prevOpt：呼叫端已查過狀態就傳進來，省一次重複 getState（undefined=未查、null=查過但無）
// 回收區 trash 是刪除的唯一紀錄：任何流程切換狀態都不能把它洗掉，
// 否則刪掉的貼圖會整批復活（2026-12-20 實測 bug：setState 只保留 pack/photos/garbage）。
// data 沒帶的保留欄位一律從 prev 補回；data 帶了舊 trash（併發/舊卡 spread）則與最新 trash 取聯集，
// 只有清舊回收區/入選清原圖才帶 __trashReplace:true。
const PRESERVE_KEYS = ["pack", "photos", "garbage", "trash", "batchDel", "batchPack", "recentMemeTexts", "memeCycle", "recentPoseIds", "recentCellFingerprints", "stockWatch", "seenEventIds", "seenGlobalIds", "lastGen", "authGuard", "gachaDonatedSources", "pendingPhotoPath", "autoPack", "autoPackProgress", "submitNameFlow", "submitQueue"]; // trash 只為清舊版回收區留存，新刪除一律真刪不進 trash
// 2026-12-26 洗歌截圖：選完風格倒退問主角、裝扮步判過期。真因是舊快照整列覆蓋，
// setState 無版本檢查。修法：同 flowId 單調性閘門（拒絕 step 倒退/subject 遺失，
// 明確 __restart/__allowSubjectClear 除外）＋ updated_at CAS，衝突重讀合併重試。
// 2026-12-26 完整修齊：CAS 重試/ stale 快照一律 patch 合併——只套用呼叫端相對
// 其 baseline（prevOpt）真正改動/刪除的欄位，pack/photos/stockWatch/
// recentMemeTexts 等未改欄位以最新值為準，絕不被舊快照覆蓋；讀取失敗一律 throw，
// 絕不 catch 成 null 後整列寫入洗掉狀態；__v 版本遞增＋updated_at 嚴格遞增
// （同毫秒競態也分得出先後，CAS 條件只有一個贏）。
export function flowRank(step, data = {}) {
  if (step === "guided" || step === "awaiting_custom") return Number.isInteger(data.step) ? data.step : 0;
  if (step === "awaiting_photo" || step === "awaiting_style") return 0;
  if (step === "awaiting_photo_style") return 0.5;
  return -1;
}
const UNION_KEYS = { seenEventIds: 50, seenGlobalIds: 50, recentMemeTexts: 120, recentPoseIds: 48, recentCellFingerprints: 240 };
function sameVal(a, b) { return a === b || JSON.stringify(a) === JSON.stringify(b); }
function nextUpdatedAt(prev) {
  const now = Date.now();
  const prevMs = prev?.updated_at ? new Date(prev.updated_at).getTime() : NaN;
  return new Date(Number.isFinite(prevMs) && now <= prevMs ? prevMs + 1 : now).toISOString();
}
// 打包區併發聯集（2026-12-27 打包區變空修復）：連點入選時兩個請求各拿舊快照
// 整包覆寫 pack.selected，後寫的把先寫的入選洗掉（lost update）。
// 修法：pack 不再整包覆寫——相對 baseline 明確新增/移除才算意圖，
// 最新狀態（prev）已入選的一律聯集保留；明確移除寫入 pack.removed tombstone，
// 救援掃描與聯集都尊重 tombstone，真刪不復活；重新入選同一張則清掉其 tombstone。
// 上限 40：已提交（prev）優先，併發超額的新增被截掉，由呼叫端回讀驗證告知用戶。
export function mergePackState(prevPack, basePack, dataPack) {
  const norm = (p) => ({
    selected: [...new Set((Array.isArray(p?.selected) ? p.selected : []).filter((x) => typeof x === "string"))],
    removed: [...new Set((Array.isArray(p?.removed) ? p.removed : []).filter((x) => typeof x === "string"))],
    main: typeof p?.main === "string" ? p.main : null,
    tab: typeof p?.tab === "string" ? p.tab : null,
    rescueDone: p?.rescueDone === true,
  });
  const prev = norm(prevPack), base = norm(basePack), data = norm(dataPack);
  const baseSet = new Set(base.selected), dataSet = new Set(data.selected);
  const added = data.selected.filter((x) => !baseSet.has(x));
  const removedByCaller = new Set(base.selected.filter((x) => !dataSet.has(x)));
  const tomb = new Set([...prev.removed, ...data.removed, ...removedByCaller]);
  for (const x of added) tomb.delete(x); // 明確重新入選勝過舊 tombstone
  const pureReorder = !added.length && !removedByCaller.size
    && data.selected.length === base.selected.length;
  const order = pureReorder
    ? [...data.selected, ...prev.selected.filter((x) => !dataSet.has(x))]
    : [...prev.selected, ...added.filter((x) => !prev.selected.includes(x))];
  const selected = [...new Set(order)]
    .filter((x) => !removedByCaller.has(x) && !tomb.has(x)).slice(0, 40);
  const selSet = new Set(selected);
  const pick = (key) => {
    const v = data[key] !== base[key] ? data[key] : (prev[key] ?? data[key]);
    return v && selSet.has(v) ? v : null;
  };
  return { selected, main: pick("main"), tab: pick("tab"),
    // 救援只做一次：一旦完成（或用戶已在管理打包區）旗標永久保留，
    // 之後移除到空也不再掃 pack/ 把舊複製份找回來。
    rescueDone: prev.rescueDone || data.rescueDone,
    removed: [...tomb].filter((x) => !selSet.has(x)).slice(-1000) };
}
export async function setState(db, userId, step, data = {}, prevOpt = undefined) {
  const trashReplace = data?.__trashReplace === true;
  const restart = data?.__restart === true;
  const allowSubjectClear = data?.__allowSubjectClear === true;
  const allowRegression = data?.__allowRegression === true;
  const expectVersion = data?.__expectVersion;
  data = { ...data }; delete data.__trashReplace; delete data.__restart; delete data.__allowSubjectClear; delete data.__allowRegression; delete data.__expectVersion;
  // baseline：呼叫端寫入前看到的狀態。patch = data 相對 baseline 的改動/刪除。
  const baseline = prevOpt === undefined ? undefined : (prevOpt?.data || {});
  let firstPrevData = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const prev = await getState(db, userId); // 讀取失敗 throw，絕不當無狀態整列覆蓋
    const prevData = prev?.data || {};
    if (firstPrevData === null) firstPrevData = prevData;
    if (expectVersion !== undefined && (prevData.__v || 0) !== expectVersion)
      throw new Error("sticker state version conflict");
    if (!restart && prevData.flowId && data.flowId && prevData.flowId !== data.flowId
        && !(data.step === 0 && !data.subject && attempt === 0 && prevOpt?.data?.flowId === data.flowId))
      throw new Error("stale sticker flow write rejected");
    if (!restart && prevData.flowId && data.flowId === prevData.flowId) {
      const pr = flowRank(prev.step, prevData), nr = flowRank(step, data);
      if (!allowRegression && nr >= 0 && pr >= 0 && nr < pr)
        throw new Error(`stale sticker flow regression rejected ${prev.step}/${prevData.step}->${step}/${data.step}`);
      if (!allowSubjectClear && prevData.subject && !data.subject && nr >= 0)
        throw new Error("stale sticker flow subject loss rejected");
    }
    // stale 判定：呼叫端 baseline 與最新不一致，或 CAS 重試中 → patch 合併。
    // baseline 未提供（呼叫端沒讀）時以第一次讀到的 prev 為 baseline，
    // 重試時同樣只套 patch，未改的保留欄位用最新值。
    const base = baseline !== undefined ? baseline : firstPrevData;
    const stale = attempt > 0 || (prevOpt !== undefined
      && ((prevOpt?.updated_at || null) !== (prev?.updated_at || null)
        || (prevOpt?.data?.__v || 0) !== (prevData.__v || 0)));
    let merged;
    if (restart || !stale) {
      merged = { ...data };
      // 保留欄位只在呼叫端 baseline 本來就沒有時才從最新狀態補回；
      // baseline 有、data 故意拿掉（清 pending/lastGen 等）是明確刪除，不可復活
      const callerHad = (k) => baseline !== undefined && baseline?.[k] !== undefined;
      const prevPack = prevData.pack || (prev?.step === "pack" ? prevData : null);
      if (prevPack && !merged.pack && !callerHad("pack")) merged.pack = prevPack;
      for (const k of PRESERVE_KEYS) {
        if (k === "pack") continue;
        if (!(k in merged) && prevData[k] !== undefined && !callerHad(k)) merged[k] = prevData[k];
      }
    } else {
      // patch 合併：以最新狀態為底，只套呼叫端相對 baseline 改過的欄位
      merged = { ...prevData };
      for (const k of Object.keys(data)) {
        if (k === "__v") continue;
        if (!sameVal(data[k], base?.[k])) merged[k] = data[k];
      }
      for (const k of Object.keys(base || {})) {
        if (k === "__v" || k in data) continue;
        if (PRESERVE_KEYS.includes(k) && !(k === "trash" && trashReplace)) continue; // 保留欄位不因舊快照缺欄被刪
        delete merged[k];
      }
      // step 相關欄位：呼叫端要推進流程時 data 必帶 flowId/step/subject 等，
      // 未帶的流程欄位若最新已換 flow 不可殘留舊值
      if (data.flowId && prevData.flowId && data.flowId !== prevData.flowId && !restart)
        throw new Error("stale sticker flow write rejected");
    }
    // pack 聯集合併：不論 stale/restart，只要呼叫端帶 pack 或最新狀態有 pack，
    // 都以 mergePackState 聯集，舊快照整包覆寫洗不掉併發入選、tombstone 不遺失。
    // 呼叫端沒帶 pack 且 baseline 也沒有＝不碰打包區，保留最新 pack 原樣。
    {
      const prevPack = prevData.pack || (prev?.step === "pack" ? prevData : null);
      if (data.pack !== undefined && data.pack !== null) {
        merged.pack = mergePackState(prevPack, baseline?.pack, data.pack);
      } else if (prevPack && !merged.pack) {
        merged.pack = mergePackState(prevPack, prevPack, prevPack);
      } else if (merged.pack) {
        merged.pack = mergePackState(prevPack, baseline?.pack, merged.pack);
      }
    }
    for (const [k, cap] of Object.entries(UNION_KEYS)) {
      if (Array.isArray(prevData[k]) || Array.isArray(merged[k])) {
        const union = [...new Set([...(merged[k] || []), ...(prevData[k] || [])])];
        // seen 類保留最新在尾；recent 類呼叫端新值在前，聯集後截 cap
        merged[k] = union.slice(k.startsWith("seen") ? -cap : 0, k.startsWith("seen") ? undefined : cap);
      }
    }
    if (prevData.memeCycle || merged.memeCycle)
      merged.memeCycle = mergeMemeCycle(prevData.memeCycle, merged.memeCycle);
    if (Array.isArray(merged.trash) && !trashReplace && Array.isArray(prevData.trash)) {
      const have = new Set(merged.trash.map((t) => t.path));
      const extra = prevData.trash.filter((t) => !have.has(t.path));
      if (extra.length) merged.trash = [...extra, ...merged.trash];
    }
    merged.__v = (prevData.__v || 0) + 1;
    const updated_at = nextUpdatedAt(prev);
    console.log("[sticker-state]", JSON.stringify({ step, dataStep: merged.step ?? null,
      flowId: merged.flowId || null, hasSubject: !!merged.subject, attempt, v: merged.__v }));
    if (!prev) {
      try {
        await db.insert("sticker_state", { line_user_id: userId, step, data: merged, updated_at });
        return merged;
      } catch (e) {
        if (/409|duplicate|unique/i.test(String(e?.message || e))) continue; // 併發已建列，重讀走 CAS
        throw e;
      }
    }
    if (prev.updated_at && typeof db.update === "function") {
      const rows = await db.update("sticker_state",
        `line_user_id=eq.${encodeURIComponent(userId)}&updated_at=eq.${encodeURIComponent(prev.updated_at)}`,
        { step, data: merged, updated_at });
      if (rows?.length) return merged;
      console.log("[sticker-state] CAS conflict, re-read merge", attempt);
      continue;
    }
    // 無 updated_at 的舊列：以 __v 條件 CAS（jsonb 文字比對），失敗重讀
    const rows = await db.update("sticker_state",
      `line_user_id=eq.${encodeURIComponent(userId)}`,
      { step, data: merged, updated_at });
    if (rows?.length) return merged;
    continue;
  }
  throw new Error("sticker state CAS conflict after retries");
}
export async function clearState(db, userId, prevOpt = undefined) {
  // 一律重讀最新狀態再 CAS 清除；讀取失敗 throw，絕不用舊快照/ null 洗掉保留欄位
  for (let attempt = 0; attempt < 4; attempt++) {
    const prev = await getState(db, userId);
    if (!prev) return;
    const prevPack = prev?.data?.pack || (prev?.step === "pack" ? prev.data : null);
    const kept = {};
    for (const k of PRESERVE_KEYS) if (k !== "pack" && prev?.data?.[k] !== undefined) kept[k] = prev.data[k];
    const data = { ...(prevPack ? { pack: prevPack } : {}), ...kept, __v: (prev.data?.__v || 0) + 1 };
    const updated_at = nextUpdatedAt(prev);
    if (prev.updated_at && typeof db.update === "function") {
      const rows = await db.update("sticker_state",
        `line_user_id=eq.${encodeURIComponent(userId)}&updated_at=eq.${encodeURIComponent(prev.updated_at)}`,
        { step: null, data, updated_at });
      if (rows?.length) return;
      continue;
    }
    await db.upsert("sticker_state", { line_user_id: userId, step: null, data, updated_at }, "line_user_id");
    return;
  }
  throw new Error("sticker state CAS conflict after retries");
}

// 檢查額度：credits 足夠且未超每日上限；通過回傳 user，否則回傳 {error}
export function checkQuota(user, today = new Date().toISOString().slice(0, 10)) {
  return { user, daily: 0, today }; // 不做額度系統，自由生成
}

export async function consumeQuota() { /* 不扣額度 */ }

// ── 中轉站生圖（唯一生圖路徑）──
// 中轉站參考圖走 /v1/images/edits（multipart 帶 image 檔），generations 不吃參考圖；
// 照片主角若退回 generations 會生出完全不像照片的人，所以有 photoUrl 時只走 edits，
// 失敗就拋錯讓這組標 failed，不要默默生錯主角。
// 照片模式主角鎖定：subject 混入舊動物主角（柴犬/喵星人等）一律換成真人照片主角，
// 風格若是擬人動物也中和掉，避免 prompt 互相打架生出動物。
const ANIMAL_SUBJECT_RE = /戲精柴犬|傲嬌喵星人|軟爛水獺|暴走小恐龍|百變小幽靈|珍奶小萌物|厭世打工人|天使惡魔|雙面人|柴犬|喵星人|水獺|恐龍|貓|狗|犬|兔|熊|豬|狐|狼|虎|獅|猴|鼠|鳥|魚|鹿|羊|牛|馬|雞|鴨|鵝|蛇|龍|象|蛙|蝶|蜂|幽靈|珍奶|精靈|天使|惡魔|翅膀|尾巴|獸|機器人|外星人|殭屍|吸血鬼|狼人|美人魚|蘿莉|正太|animal|dog|cat|shiba|rabbit|bear|fox|wolf|tiger|monkey|ghost|creature|pet|deer|sheep|cow|horse|chicken|duck|snake|dragon|dinosaur|otter|bunny|kitten|puppy|hamster|unicorn|angel|demon|devil|elf|fairy|wings|tail|elephant|panda|penguin|owl|frog|butterfly|robot|alien|zombie|vampire|mermaid|turtle|shark|whale|octopus|spider|snail|crab|koala|kangaroo|llama|alpaca|giraffe|zebra|hippo|crocodile|dino|lion|furry|fursuit|teddy|reptile|lizard|pig|ant|illustration|rounded cute/i;
// 照片模式換臉/變形字眼：主角片段含這些整段丟棄（連否定詞都不進 prompt，避免種概念）
const IDENTITY_CHANGE_RE = /玩偶|公仔|娃娃|黏土|手辦|模型|Q版|卡通|動漫|漫畫臉|大頭|小女孩|小男孩|小孩|兒童|幼兒|寶寶|變年輕|年輕版|換臉|變臉|金髮|染髮|長髮|短髮|捲髮|禿頭|鬍子|化妝|美顏|濾鏡|瘦臉|大眼|圓臉|尖下巴|整形|換髮型|新髮型|爆炸頭|雙馬尾|馬尾|辮子|平頭|光頭|髮色|變瘦|變胖|瘦身|增肌|變老|老化|墨鏡|太陽眼鏡|眼罩|面具|口罩|帽子|棒球帽|睡帽|節慶帽|女僕|公主|王子|動物裝|海龜|蜘蛛|螞蟻|蜥蜴|毛絨|布偶|漫畫風|假髮|doll|toy|plush|clay|figure|chibi|sculpted|collectible|cartoon|anime|manga|kawaii|sunglasses|mask|wig|party hat|big eyes|round face|young girl|young boy|child|baby|mascot|figurine/i;
// 照片模式裝扮對照表：只保留服裝本體，拿掉遮臉遮髮配件（墨鏡/眼罩/眼鏡/帽子），
// 奇幻裝拿掉精靈翅膀等生物元素、保留魔法師騎士造型，避免整段被過濾或蓋過真人臉。
// 2026-12-21 洗歌定版 8 大裝扮；照片安全版只留服裝本體與氛圍，
// 拿掉遮臉遮髮配件（墨鏡/帽子/眼罩/眼鏡）與生物元素（天使惡魔精靈翅膀毛絨），
// 保留本人臉型、髮型與重要五官，只換服裝、表情、動作與情境。
const PHOTO_OUTFIT_PROMPTS = {
  "韓系日常穿搭": "韓系日常穿搭（韓系潮流服飾、針織上衣、寬褲、運動鞋、清新可愛百搭有型的日常造型）",
  "社畜職場求生": "社畜職場求生（西裝襯衫領帶、識別證、咖啡杯、筆電、正經上班族的職場求生穿搭）",
  "軟萌居家療癒": "軟萌居家療癒（舒服睡衣、浴袍、拖鞋、抱枕、毛毯、慵懶撒嬌療癒的居家魅力）",
  "青春學院偶像": "學院風服飾（成人穿學院風外套、領結、格紋下著，臉型髮型年齡感維持本人原樣不變，只換服裝不換年齡）",
  "運動元氣明星": "運動元氣明星（帥氣運動服、球衣、球鞋、護腕、熱血活力自信滿滿的運動風格）",
  "奇幻魔法冒險": "奇幻魔法冒險（魔法師長袍、騎士披風、皇冠、魔法棒、充滿想像力的奇幻變身）",
  "街頭潮流玩家": "街頭潮流玩家（嘻哈服飾、Oversize衣服、金項鍊、潮鞋、酷帥有態度的個性魅力）",
  "節慶派對變裝": "節慶派對變裝（新年聖誕萬聖節生日派對節慶服飾、禮物、燈籠、歡樂吸睛的限定造型）",
  // 舊裝扮名稱相容（舊卡/舊狀態）：一律換成新版照片安全裝扮
  "日常潮流裝": "韓系日常穿搭（韓系潮流服飾、針織上衣、寬褲、運動鞋、清新可愛百搭有型的日常造型）",
  "上班職場裝": "社畜職場求生（西裝襯衫領帶、識別證、咖啡杯、筆電、正經上班族的職場求生穿搭）",
  "居家睡衣裝": "軟萌居家療癒（舒服睡衣、浴袍、拖鞋、抱枕、毛毯、慵懶撒嬌療癒的居家魅力）",
  "學院青春裝": "學院風服飾（成人穿學院風外套、領結、格紋下著，臉型髮型年齡感維持本人原樣不變，只換服裝不換年齡）",
  "運動活力裝": "運動元氣明星（帥氣運動服、球衣、球鞋、護腕、熱血活力自信滿滿的運動風格）",
  "奇幻變身裝": "奇幻魔法冒險（魔法師長袍、騎士披風、皇冠、魔法棒、充滿想像力的奇幻變身）",
  "潮流街頭裝": "街頭潮流玩家（嘻哈服飾、Oversize衣服、金項鍊、潮鞋、酷帥有態度的個性魅力）",
  "節慶限定裝": "節慶派對變裝（新年聖誕萬聖節生日派對節慶服飾、禮物、燈籠、歡樂吸睛的限定造型）",
};
export function photoSafeSubject(subject) {
  // 照片模式一律以固定真人主角開頭；其餘片段（裝扮/場景）逐段過濾，
  // 含任何動物/生物/換臉變形字眼的片段整段丟棄，不讓它進 prompt。
  // 已知裝扮先換成照片安全版（遮臉配件與生物元素已移除），不整段消失。
  let raw = String(subject || "");
  // 卡通主角完整描述整段移除：逐段過濾會殘留「背部尖刺/豆豆眼/杯身/光環羽翼」
  // 等無動物字的污染片段，照片模式主角只能是照片本人（2026-12-24 audit）。
  for (const [name, desc] of Object.entries(PROTAGONISTS)) {
    raw = raw.split(desc).join("").split(name).join("");
  }
  // 場景共用規則不變，但照片 prompt 零動物字眼鐵則優先：
  // 清新活力系的「蝴蝶」在照片模式只拿掉該裝飾詞，其餘場景裝飾與純白規則全保留，
  // 避免整段場景因一個動物字眼被丟棄（卡通模式照用完整描述）。
  raw = raw.replace(/彩虹、蝴蝶、清新色彩/g, "彩虹、清新色彩");
  // 場景描述裡的媒材字（漫畫爆炸框/塗鴉筆觸/手繪線條）在照片模式會種卡通概念，
  // 只拿掉媒材字、保留裝飾本體（所選真人風格的媒材由風格 prompt 決定）。
  raw = raw.replace(/漫畫爆炸框/g, "爆炸框").replace(/塗鴉筆觸/g, "彩色筆觸").replace(/手繪線條/g, "細線條");
  for (const [name, safe] of Object.entries(PHOTO_OUTFIT_PROMPTS))
    // 新版展開格式「名稱：描述（配件）」與舊版「名稱（配件）」都整段換安全版
    raw = raw.replace(new RegExp(name + "(?:：[^（]*（[^）]*）|（[^）]*）)", "g"), safe);
  const rest = raw.split(/[，；;。]/)
    .filter((x) => x && !ANIMAL_SUBJECT_RE.test(x) && !IDENTITY_CHANGE_RE.test(x)
      && !/背部尖刺|尖牙|豆豆眼|杯身|光環|羽翼|肉球|短耳|毛髮|肚皮|水滴狀|尖角|擬人化|變形|拉長|縮成一團|死魚眼|黑眼圈/.test(x)
      && !/照片|真人主角|參考照片/.test(x));
  return ["照片裡的真人主角（照參考照片的長相、髮型固定設計）", ...rest].join("，");
}
// 單張情境池的 face/body/effect 有星星眼、愛心眼、融化、靈魂出竅等變形描述，
// 照片模式逐字換成真人表情動作，不讓變形字眼進 prompt。
const PHOTO_EXPRESSION_FIXES = [
  [/star-shaped sparkling eyes/g, "sparkling happy eyes"],
  [/heart-shaped eyes/g, "warm loving eyes"],
  [/big teary puppy eyes/g, "teary pleading eyes"],
  [/dizzy spiral eyes/g, "dizzy unfocused eyes"],
  [/ghost soul floating out of mouth/g, "long exhausted sigh"],
  [/small ghost/g, "sigh cloud"],
  [/exhausted soul leaving body/g, "totally exhausted"],
  [/melted flat face on floor/g, "exhausted droopy expression"],
  [/melted into a puddle on the ground/g, "slumped flat on the floor"],
  [/melted from heat or tiredness/g, "wiped out from heat or tiredness"],
  [/puddle splash/g, "sweat drops"],
  [/slumped flat melting onto the floor like a puddle/g, "slumped flat on the floor, arms spread"],
  [/melting wiped-out expression/g, "wiped-out overheated expression"],
  [/party hat on head/g, "party decorations floating around"],
  [/wearing a Santa hat/g, "wearing a red festive scarf"],
  [/wearing a witch hat/g, "wearing a dark festive cape"],
  [/eyes curved into happy crescents/g, "happy smiling eyes"],
  [/touching a fresh new hairstyle with both hands, posing proudly/g, "posing proudly with both hands framing the face"],
  [/sparkles around the hair/g, "sparkles around"],
  [/wearing (round |big )?(glasses|sunglasses)/g, "with a focused expression"],
  [/adjusting (round |big )?(glasses|sunglasses)/g, "raising one finger knowingly"],
  [/\b(cartoon|chibi|kawaii|anime|manga|mascot|doll|toy|plush|clay figure|figurine)\b/gi, "real person"],
  [/\bcute\b/gi, "warm"],
  [/\bcutesy\b/gi, "warm"],
  [/\s*like a child\b/g, ""],
];
function photoSafeExpressionText(t) {
  let out = String(t || "");
  for (const [re, v] of PHOTO_EXPRESSION_FIXES) out = out.replace(re, v);
  return out;
}
// 照片 prompt 生成前審計（2026-12-24 恐龍事件）：主角遺失/被舊狀態覆蓋時，
// prompt 可能只剩場景裝飾，模型便自行發明卡通主角。審計不過一律停止、不交付。
// 所選真人專屬風格本身的媒材字（Q版 chibi、黏土 clay、布偶 plush、漫畫 comic）
// 只在選了該風格時允許；動物/恐龍/卡通主角字眼任何真人風格都不允許。
export function photoPromptLeaks(prompt, styleKey) {
  // 引號內是貼圖上要寫的梗字（如「珍奶萬歲」「雞排加珍奶」），不是主角描述，
  // 審計前先拿掉，避免梗字誤殺整組（2026-12-24 矩陣實測 800 組誤殺 72 組）。
  const text = String(prompt || "")
    .replace(/Texts in cell order, exactly these 12 and nothing else: [^.]*\./, "Texts in cell order.")
    .replace(/"[^"]*"/g, '""').replace(/「[^」]*」/g, "「」");
  const lower = text.toLowerCase();
  const banned = ["cartoon", "photo-cartoonized", "mime", "round cute", "mascot",
    "dinosaur", "creature", "animal",
    "恐龍", "柴犬", "喵星人", "水獺", "幽靈", "珍奶", "暴走",
    "貓", "狗", "兔", "熊", "豬", "狐", "狼", "虎", "獅", "猴", "鼠", "鳥", "魚",
    "鹿", "羊", "牛", "馬", "雞", "鴨", "鵝", "蛇", "龍", "象", "蛙", "蝶", "蜂", "獸",
    "天使", "惡魔", "精靈", "翅膀", "尾巴", "機器人", "外星人", "殭屍", "吸血鬼",
    "美人魚", "蘿莉", "正太", "小女孩", "小男孩", "卡通", "動漫", "動物裝", "海龜", "蜘蛛", "螞蟻", "蜥蜴", "假髮", "rounded cute", "furry", "fursuit", "teddy"];
  const leaks = banned.filter((w) => lower.includes(w));
  for (const w of ["cat", "dog", "shiba", "otter", "ghost", "rabbit", "bear", "fox", "wolf", "tiger", "monkey", "panda", "penguin", "frog", "butterfly", "dragon", "pet",
      "bunny", "kitten", "puppy", "hamster", "unicorn", "angel", "demon", "devil", "elf", "fairy", "wings", "tail",
      "robot", "alien", "zombie", "vampire", "mermaid", "turtle", "shark", "whale", "octopus", "spider", "snail", "crab", "koala", "kangaroo", "llama", "alpaca", "giraffe", "zebra", "hippo", "crocodile", "dino", "lion", "reptile", "lizard", "pig", "ant", "sunglasses", "wig"])
    if (new RegExp(`\\b${w}\\b`).test(lower)) leaks.push(w);
  const allowed = { photo_japanese_q: ["chibi", "Q版", "大頭"], photo_clay: ["clay", "figure", "黏土", "公仔"],
    photo_plush: ["plush", "doll", "布偶", "毛絨", "玩偶"], photo_american: ["comic", "漫畫"], photo_retro: ["comic", "漫畫"],
    photo_doodle: ["塗鴉", "illustration"], photo_watercolor: ["illustration"], photo_watercolor_q: ["chibi", "Q版", "大頭", "illustration"], photo_korean: [] }[styleKey] || [];
  for (const w of ["chibi", "clay", "plush", "doll", "toy", "figurine", "kawaii", "anime", "manga",
      "Q版", "大頭", "黏土", "公仔", "布偶", "毛絨", "玩偶", "漫畫", "塗鴉", "illustration"])
    if (!allowed.includes(w) && lower.includes(w.toLowerCase())) leaks.push(w);
  if (styleKey === "photo_korean" && /\bcomic\b/.test(lower)) leaks.push("comic");
  return [...new Set(leaks)];
}
export function assertPhotoPrompt(prompt, styleKey) {
  const leaks = photoPromptLeaks(prompt, styleKey);
  console.log(`[sticker] photo prompt audit style=${styleKey} len=${String(prompt||"").length} cartoonLeaks=${leaks.join(",") || "none"}`);
  if (leaks.length) throw new Error(`照片 prompt 混入卡通/動物字眼（${leaks.join(",")}），已停止生成以免生錯主角`);
  if (!String(prompt || "").startsWith(PHOTO_BIBLE) || !String(prompt || "").includes("FINAL REMINDER"))
    throw new Error("照片 prompt 身分鎖定不在最前/結尾重申，已停止生成以免生錯主角");
}
async function relayEditImage(base, apiKey, prompt, size, photoUrl, fetchImpl, model = "gpt-image-2") {
  const photo = await fetchImpl(photoUrl);
  if (!photo.ok) throw new Error(`reference photo download ${photo.status}`);
  let buf = Buffer.from(await photo.arrayBuffer());
  if (!buf.length) throw new Error("reference photo empty");
  // 上傳照片原始 bytes 多為 JPEG、卻以 .png 路徑存放；送 edits 前轉成真 PNG，
  // 避免中轉站因格式不符默默忽略參考圖、只照文字亂生主角。轉失敗就拋錯明示。
  let meta;
  try {
    const sharp = (await import("sharp")).default;
    // 縮到最長邊 1024：原照太大中轉站可能丟棄或截斷；真 PNG、MIME 與 bytes 一致。
    buf = await sharp(buf).rotate()
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
    meta = await sharp(buf).metadata();
  } catch (e) { throw new Error(`reference photo convert failed: ${e.message}`); }
  if (!buf.length || buf.subarray(1, 4).toString() !== "PNG") {
    throw new Error("reference photo is not a valid PNG after convert");
  }
  // 單張參考圖欄位名用 image（OpenAI 官方 + New API 原始碼慣例）；
  // gpt-image-2 不傳 input_fidelity / response_format（官方明說省略，傳了可能 400）。
  // 不手動設 Content-Type，讓 fetch 自動帶 multipart boundary。
  const form = new FormData();
  form.append("model", model);
  form.append("prompt", prompt);
  form.append("image", new Blob([buf], { type: "image/png" }), "reference.png");
  form.append("size", size);
  form.append("quality", "high");
  form.append("n", "1");
  form.append("output_format", "png");
  console.log("[sticker] relay edits with reference photo", buf.length, "bytes",
    `${meta.width}x${meta.height}`, "fields=model,prompt,image,size,quality,n,output_format",
    "promptLen=", prompt.length);
  const res = await fetchImpl(`${base}/v1/images/edits`, {
    method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form });
  return parseImageResponse(res, { expectReference: true });
}

export async function generateStickers({ style, subject, photoUrl = null, scene = null, sceneMode = null, fetchImpl = fetch }) {
  assertPhotoVignetteGeneration({ photoUrl, style, scene, sceneMode });
  const mode = "vignette";
  assertSubjectPresent(subject);
  let companion = null;
  if (photoUrl) subject = photoSafeSubject(subject);
  else { const d = defixSubjectAction(subject); subject = d.subject; companion = d.companion; }
  const { apiKey, base, name: relayName, model } = pickRelay();
  console.log("[sticker] relay provider", relayName, "model", model);
  const styleKey = assertStyleForMode(style, photoUrl);
  const s = STYLES[styleKey];
  const picked = pickStickerExpressions();
  // 兩張單圖各指派不同文字版式/顏色，不叫模型自己猜（猜的預設值每張都一樣）
  const layouts = shuffleCopy(TEXT_LAYOUTS, Math.random);
  const colors = shuffleCopy(TEXT_COLORS, Math.random);
  const promptFor = (e, i) => [
    ...(photoUrl ? [PHOTO_BIBLE] : []),
    `Create one LINE sticker, humorous and instantly readable at small size.`,
    ...(photoUrl ? [] : [CHARACTER_BIBLE]),
    `PROTAGONIST (must be exactly this): ${subject}. Style: ${s.prompt}. ${photoUrl ? "This dedicated real-person photo style redraws that exact person; identity anchors in the first paragraph override every style word." : "Style changes rendering and mood only, never the protagonist species or body plan."}`,
    characterAnchorText({ subject, photoUrl }),
    `Scenario: ${photoUrl ? photoSafeExpressionText(e.scene) : e.scene}. Emotion: ${e.emotion}. Facial expression: ${photoUrl ? photoSafeExpressionText(e.face) : e.face}. Body action: ${photoUrl ? photoSafeExpressionText(e.body) : e.body}. This action decides the expression, pose and gesture; outfit, scene and companion never override it.` +
      (companion ? ` The companion or prop "${companion}" may appear once as a secondary element; the protagonist stays the only main character.` : ` Exactly one protagonist, no other main character.`),
    `Small decorative effects only: ${photoUrl ? photoSafeExpressionText(e.effect) : e.effect}.`,
    PROP_PRIORITY_RULE,
    e.text ? `Text: write ONLY "${e.text}" in very large bold rounded Traditional Chinese letters, ${layouts[i][1]}, ${colors[i][1]}, never covering the face. No quote marks, brackets, numbers, captions or any other text. No wrong or garbled characters.` : `No text at all: expression and visual gag alone convey the emotion. No letters, numbers or captions anywhere.`,
    photoUrl
      ? `The person's face shape, hairstyle and key facial features stay recognizable as in the reference photo within the selected dedicated photo style; the outfit, expression, action and situation change freely. Expression is exaggerated and instantly recognizable while the underlying facial features remain that person's. Framing follows the action: close-up or peeking may crop the body, full-body shows the whole body; face, text and key prop always fully inside the frame with safe margins (LINE maximum 370x320). Unless the action already specifies framing, use a varied angle instead of always front-centered.`
      : `Identity and base outfit stay fixed; expression is exaggerated and instantly recognizable. Framing follows the action: close-up or peeking may crop the body, full-body shows the whole body; face, text and key prop always fully inside the frame with safe margins (LINE maximum 370x320). Unless the action already specifies framing, use a varied angle instead of always front-centered.`,
    sceneRulesFor(mode) + (mode === "vignette"
      ? ` No rectangular frame; the irregular bleeding watercolor edge of the vignette is the only scene boundary.`
      : ` No frame; only the small props the action needs and the decorative effects above.`),
    ...(photoUrl && styleKey === "photo_korean" ? [`PHOTOGRAPHIC REALISM (mandatory for this selected style): a photorealistic photograph of that exact same real person, natural adult proportions, real skin texture, individual real hair strands, realistic fabric and natural photographic lighting.`] : []),
    ...(photoUrl ? [`FINAL REMINDER: this sticker shows the same real human person from the attached reference photo, redrawn in the selected dedicated photo style, with that person's recognizable face shape, hairstyle, eyebrows, eyes, nose, mouth and ears; the outfit, expression, action and situation are new.`] : []),
  ].join(" ");
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };

  // 中轉站各端點支援不一：先用第一張探測可用接法，再並行生成其餘 7 張，
  // 避免每一輪都要重新部署測試。
  const attempts = [
    { name: "images relay", run: async (expr, idx) => {
        if (photoUrl) return relayEditImage(base, apiKey, promptFor(expr, idx), "1024x1024", photoUrl, fetchImpl, model);
        const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST", headers,
          body: JSON.stringify({ model, prompt: promptFor(expr, idx), size: "1024x1024", n: 1 }) });
        return parseImageResponse(res);
      } },
  ];

  // 2 張直接並行生成（不探測），趕在 Netlify 30 秒時限內存進 Supabase
  // 照片主角只走中轉站 /v1/images/edits 帶照片；非照片走 generations。
  // 失敗拋錯標 failed，不 fallback 其他模型、不默默文字生成。
  if (photoUrl) picked.forEach((expr, idx) => assertPhotoPrompt(promptFor(expr, idx), styleKey));
  console.log(photoUrl ? `[sticker] photo mode: relay edits only style=${styleKey}` : `[sticker] relay ${model} generations style=${styleKey}`);
  const settled = await Promise.allSettled(picked.map((expr, idx) => attempts[0].run(expr, idx)));
  // 照片模式任一張 image_tokens=0 代表參考圖被丟棄，整組明示失敗不交付半套錯主角
  const tokenFail = settled.find((r) => r.status === "rejected" && /image_tokens=0/.test(r.reason?.message || ""));
  if (photoUrl && tokenFail) throw tokenFail.reason;
  const urls = settled.filter((r) => r.status === "fulfilled").map((r) => r.value);
  if (!urls.length) throw settled[0].reason;
  return urls;
}

async function parseImageResponse(res, { expectReference = false } = {}) {
  if (!res.ok) throw new Error(`Relay ${res.status}: ${await res.text()}`);
  const data = await res.json();
  // 判讀參考圖有沒有真的進上游：usage.input_tokens_details.image_tokens > 0 才算吃到。
  // 有 usage 卻是 0 = 中轉站把圖丟了，這時寧可明示失敗，也不要交付生錯主角的圖。
  const imageTokens = data?.usage?.input_tokens_details?.image_tokens;
  console.log("[sticker] relay usage image_tokens=", imageTokens ?? "n/a",
    "input_tokens=", data?.usage?.input_tokens ?? "n/a");
  if (expectReference && imageTokens === 0) {
    throw new Error("中轉站沒有吃到參考照片（usage image_tokens=0），已停止交付以免生錯主角");
  }
  const item = data?.data?.[0];
  const imgOut = (data?.output || []).find((o) => o.type === "image_generation_call");
  const url = (imgOut?.result ? `data:image/png;base64,${imgOut.result}` : null)
    || item?.url || (item?.b64_json ? `data:image/png;base64,${item.b64_json}` : null)
    || extractImage(data?.choices?.[0]?.message?.content);
  if (!url) throw new Error(`無圖片回傳: ${JSON.stringify(data).slice(0, 300)}`);
  return url;
}

export function extractImage(content) {
  if (Array.isArray(content)) {
    for (const item of content) {
      if (item.type === "image_url" && item.image_url) return item.image_url.url || item.image_url;
      if (item.type === "image" && item.image?.url) return item.image.url;
      const inline = item.inline_data || item.inlineData;
      if (inline?.data) return `data:${inline.mime_type || inline.mimeType || "image/png"};base64,${inline.data}`;
    }
  }
  if (typeof content === "string") {
    if (content.startsWith("data:image")) return content;
    const md = content.match(/!\[.*?\]\((https?:\/\/[^\s)]+)\)/);
    if (md) return md[1];
    const url = content.match(/(https?:\/\/[^\s]+\.(?:png|jpe?g|webp))/i);
    if (url) return url[1];
    const b64 = content.match(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/);
    if (b64) return b64[0];
  }
  return null;
}

// 下載生成圖並存進 Supabase private bucket sticker-images，回傳 signed URL（7 天）
export async function storeStickerImage(url, path, raw = false, fetchImpl = fetch, sceneMode = null) {
  const mode = assertSceneMode(sceneMode);
  const base = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  const headers = { apikey: key, ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) };
  let buf;
  if (url.startsWith("data:image")) {
    buf = Buffer.from(url.split(",")[1], "base64");
  } else {
    const img = await fetchImpl(url);
    if (!img.ok) throw new Error(`download sticker ${img.status}`);
    buf = Buffer.from(await img.arrayBuffer());
  }
  if (!raw) buf = await toLineStickerSpec(buf, mode);
  else if (path.includes("/photo-")) {
    // 用戶原照壓到 1024 JPEG 再存（2027-01-02 額度爆後定版）：生成參考夠用，流量大降
    try { const sharp = (await import("sharp")).default;
      buf = await sharp(buf).rotate().resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85 }).toBuffer();
    } catch {}
  }
  const up = await fetchImpl(`${base}/storage/v1/object/sticker-images/${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "image/png", "x-upsert": "true" },
    body: buf,
  });
  if (!up.ok) throw new Error(`storage upload ${up.status}: ${await up.text()}`);
  const sign = await fetchImpl(`${base}/storage/v1/object/sign/sticker-images/${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: 7 * 24 * 3600 }),
  });
  if (!sign.ok) throw new Error(`storage sign ${sign.status}`);
  const data = await sign.json();
  const signed = data.signedURL || data.signedUrl;
  return signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`;
}

export function styleQuickReply(isPhoto = true, flowId = null) {
  // 2026-12-30 照片-only：任何 picker 都只出真人照片風格，卡通風格永不顯示
  return {
    items: Object.entries(PHOTO_STYLES).map(([key, s]) => ({
      type: "action",
      action: { type: "postback", label: s.label,
        data: `sticker:style:${key}${flowId ? `:${flowId}` : ""}`, displayText: s.label },
    })),
  };
}

// ── 引導式選擇（2026-12-30 照片-only）：照片 → 真人風格 → 裝扮 → 5 小景 ──
// step 0 是照片步驟（拍照/相簿/最近 5 張），沒有主角清單、沒有自訂主角；
// step 2 場景恰好 5 種情境小景，沒有純白切換、沒有自訂場景。
export const VIGNETTE_SCENE_LABELS = [
  "🌸 夢幻花園小景", "☕ 溫馨日常小景", "🌿 清新自然小景",
  "🎉 歡樂派對小景", "💥 搞怪爆擊小景",
];
export function isVignetteScene(scene) {
  return VIGNETTE_SCENE_LABELS.includes(String(scene || ""));
}
// 生成閘門（webhook 與 background 共用）：有照片＋真人風格＋5 小景之一＋
// sceneMode=vignette，缺任一 throw 停止，絕不降級、絕不轉換成舊選項。
export function assertPhotoVignetteGeneration({ photoUrl = null, style = null, scene = null, sceneMode = null } = {}) {
  if (!photoUrl)
    throw new Error("做貼圖只能用照片當主角，缺少參考照片，已停止生成，請重新拍照或從相簿選照片");
  assertStyleForMode(style, photoUrl);
  if (!isVignetteScene(scene))
    throw new Error(`場景不是 5 種情境小景之一（${scene || "缺失"}），已停止生成，請重新選情境小景`);
  if (sceneMode !== "vignette")
    throw new Error(`場景模式不是情境小景（${sceneMode || "缺失"}），已停止生成，請重新選情境小景`);
  return { style, scene, sceneMode };
}
export const GUIDED_STEPS = [
  { key: "subject", question: "📸 用你的照片當主角：直接拍照，或從相簿選一張照片（也可以挑最近上傳的照片）。會保留本人臉型、髮型與五官。",
    options: [] },
  { key: "outfit", question: "選裝扮風格：",
    options: ["韓系日常穿搭", "社畜職場求生", "軟萌居家療癒", "青春學院偶像", "運動元氣明星", "奇幻魔法冒險", "街頭潮流玩家", "節慶派對變裝", "不加裝扮"] },
  { key: "scene", question: "最後選情境小景（5 種選 1 種，每張會有一座水彩小場景、四周純白留白）：",
    options: [...VIGNETTE_SCENE_LABELS] },
];
export function guidedQuickReply(stepIdx, flowId = null, sceneMode = null) {
  const step = GUIDED_STEPS[stepIdx];
  const suffix = flowId ? `:${flowId}` : "";
  if (!step) return { items: [] };
  if (step.key === "subject") {
    // 照片步驟：只有拍照/相簿/取消，任何主角 picker 都不出現
    return { items: [
      { type: "action", action: { type: "camera", label: "📷 直接拍照" } },
      { type: "action", action: { type: "cameraRoll", label: "🖼️ 從相簿選" } },
      { type: "action", action: { type: "postback", label: "❌ 取消", data: "sticker:cancel", displayText: "取消" } },
    ]};
  }
  const items = step.options.map((o) => ({ type: "action", action: {
    type: "postback", label: o.slice(0, 20),
    data: `sticker:pick:${stepIdx}:${encodeURIComponent(o)}${suffix}`, displayText: o } }));
  // 自訂輸入只留裝扮步；場景步恰好 5 種小景，不加自訂、不加模式切換
  if (step.key === "outfit") items.push({ type: "action", action: { type: "postback", label: "✏️ 自己輸入",
    data: `sticker:custom:${stepIdx}${suffix}`, displayText: "自己輸入" } });
  return { items };
}
export const PROTAGONISTS = {
  "厭世打工人": "厭世打工人：一個頂著凌亂頭髮、濃厚黑眼圈與無精打采表情的上班族，穿著隨性的上班服，擅長用死魚眼、無奈嘴角和誇張肢體動作表達職場崩潰、生活無力與內心吐槽",
  "傲嬌喵星人": "傲嬌喵星人：一隻奶油白色、圓臉短耳、帶著微翹嘴角與高傲眼神的貓咪，擁有靈活尾巴與俏皮肉球，外表高冷卻內心黏人，擅長撒嬌、吃醋、裝酷與口是心非",
  "戲精柴犬": "戲精柴犬：一隻橘黃色柴犬，擁有招牌粗眉、圓滾滾臉頰與極度豐富的五官表情，天生愛演又自帶喜劇效果，能從浮誇大笑、震驚崩潰到假哭翻白眼，每個動作都像在演八點檔",
  "軟爛水獺": "軟爛水獺：一隻圓潤咖啡色水獺，擁有慵懶半瞇眼、短短手腳與柔軟肚皮，最愛躺平、放空和抱著小枕頭，面對任何事情都一副隨便啦的佛系態度，擅長用懶散姿勢製造幽默反差",
  "暴走小恐龍・升級版": "暴走小恐龍・升級版：一隻鮮綠色小型恐龍，奶油色圓鼓鼓肚皮、橘紅漸層背刺、尾巴末端閃電形小尖角、單邊小虎牙、粗短手臂與三趾大腳掌，脖子永遠繫著招牌紅色小領巾（換任何裝扮都保留領巾當身分錨點）；個子不大脾氣超大，生氣時背刺全部豎起、鼻孔冒小火星、氣噗噗跺腳，下一秒又能垂下背刺露出無辜可愛表情，暴走與賣萌反差是最大特色，12張同一隻、領巾與背刺顏色不變",
  // 舊名相容（舊卡/舊狀態仍可生成，不再出現在選項）
  "暴走小恐龍": "暴走小恐龍・升級版：一隻鮮綠色小型恐龍，奶油色圓鼓鼓肚皮、橘紅漸層背刺、尾巴末端閃電形小尖角、單邊小虎牙、粗短手臂與三趾大腳掌，脖子永遠繫著招牌紅色小領巾（換任何裝扮都保留領巾當身分錨點）；個子不大脾氣超大，生氣時背刺全部豎起、鼻孔冒小火星、氣噗噗跺腳，下一秒又能垂下背刺露出無辜可愛表情，暴走與賣萌反差是最大特色，12張同一隻、領巾與背刺顏色不變",
  "百變小幽靈": "百變小幽靈：一隻乳白色、漂浮水滴狀身體、頭頂兩個小尖角的調皮幽靈，擁有簡單鮮明的豆豆眼與靈活嘴型，能自由變形、拉長、縮成一團或突然爆炸，個性古靈精怪又愛惡作劇",
  "珍奶小萌物": "珍奶小萌物：一杯擁有焦糖奶茶色杯身、黑色珍珠與吸管造型的擬人化珍珠奶茶，杯身帶著圓潤可愛的表情，珍珠能化作靈活的小手小腳，個性熱情貪吃又愛交朋友，充滿台灣飲料文化特色",
  "天使惡魔雙面人": "天使惡魔雙面人：一個左右半身分別呈現純白天使與紅色惡魔造型的雙面角色，一側有小光環與羽翼，另一側有惡魔角與小尾巴，能在善良溫柔與腹黑搗蛋之間瞬間切換，擅長表現內心小劇場與正邪交戰",
};
// 庫存人物區（2026-12-27 洗歌定版）：暫時移出主角選項、保留描述，將來需要叫回只需加回 GUIDED_STEPS options；
// 舊卡/舊狀態/自己打字輸入名稱仍可由 PROTAGONISTS 解析生成，不刪除。
export const ARCHIVED_PROTAGONISTS = {
  "厭世打工人": PROTAGONISTS["厭世打工人"],
};
// 2026-12-21 洗歌定版 8 大裝扮風格（描述原文照用，後接具體服裝配件）
export const OUTFITS = {
  "韓系日常穿搭": "韓系日常穿搭：穿上韓系潮流服飾，打造清新可愛、百搭又有型的日常造型（針織上衣、連帽衣、寬褲牛仔褲、運動鞋、背包耳機）",
  "社畜職場求生": "社畜職場求生：從正經上班族到厭世打工人，用職場穿搭演繹各種爆笑日常（西裝襯衫領帶、識別證眼鏡、咖啡杯筆電）",
  "軟萌居家療癒": "軟萌居家療癒：換上舒服睡衣與毛絨配件，展現慵懶、撒嬌又療癒的居家魅力（睡衣浴袍拖鞋、睡帽抱枕、眼罩毛毯）",
  "青春學院偶像": "青春學院偶像：穿上學院風外套與領結，充滿活力的校園人氣造型（學院風外套、領結、格紋下著、書包、書本耳機）",
  "運動元氣明星": "運動元氣明星：穿上帥氣運動服與球鞋，展現熱血、活力與自信滿滿的運動風格（運動服球衣、球鞋護腕、籃球足球毛巾）",
  "奇幻魔法冒險": "奇幻魔法冒險：穿上魔法師長袍與騎士披風，展開充滿想像力的奇幻冒險（魔法師長袍、騎士披風、魔法棒、皇冠）",
  "街頭潮流玩家": "街頭潮流玩家：搭配嘻哈服飾、墨鏡與潮流配件，展現酷帥、有態度的個性魅力（Oversize衣服、墨鏡金項鍊、帽子潮鞋）",
  "節慶派對變裝": "節慶派對變裝：穿梭新年、聖誕、萬聖節與生日派對，打造歡樂又吸睛的限定造型（節慶服飾、節慶帽、禮物燈籠彩帶）",
  // 舊裝扮名稱相容（舊卡/舊狀態）：展開成對應新版裝扮
  "日常潮流裝": "韓系日常穿搭：穿上韓系潮流服飾，打造清新可愛、百搭又有型的日常造型（針織上衣、連帽衣、寬褲牛仔褲、運動鞋、背包耳機）",
  "上班職場裝": "社畜職場求生：從正經上班族到厭世打工人，用職場穿搭演繹各種爆笑日常（西裝襯衫領帶、識別證眼鏡、咖啡杯筆電）",
  "居家睡衣裝": "軟萌居家療癒：換上舒服睡衣與毛絨配件，展現慵懶、撒嬌又療癒的居家魅力（睡衣浴袍拖鞋、睡帽抱枕、眼罩毛毯）",
  "學院青春裝": "青春學院偶像：穿上青春制服與學院配件，變身充滿活力的校園人氣角色（制服百褶裙領結、書包眼鏡、書本耳機）",
  "運動活力裝": "運動元氣明星：穿上帥氣運動服與球鞋，展現熱血、活力與自信滿滿的運動風格（運動服球衣、球鞋護腕、籃球足球毛巾）",
  "奇幻變身裝": "奇幻魔法冒險：化身魔法師、天使、惡魔或騎士，展開充滿想像力的奇幻變身（魔法師長袍、騎士披風、天使惡魔精靈、魔法棒翅膀皇冠）",
  "潮流街頭裝": "街頭潮流玩家：搭配嘻哈服飾、墨鏡與潮流配件，展現酷帥、有態度的個性魅力（Oversize衣服、墨鏡金項鍊、帽子潮鞋）",
  "節慶限定裝": "節慶派對變裝：穿梭新年、聖誕、萬聖節與生日派對，打造歡樂又吸睛的限定造型（節慶服飾、節慶帽、禮物燈籠彩帶）",
};
// 2026-12-30 洗歌定版：場景只有情境小景恰好 5 種（舊 8 種/純白/自訂全部移除，
// 舊 key 不再展開、生成閘門直接拒絕重問）。每種只做人物周圍裝飾，中央
// vignette、四周純白留白暈開無框、不畫完整實景、不遮臉身手勢文字、
// 不決定表情動作（強制規則見 VIGNETTE_SCENE_RULES 與 buildSubject 場景段）。
export const SCENES = {
  "🌸 夢幻花園小景": "🌸 夢幻花園小景：人物周圍粉色與白色小花、漂浮花瓣、柔和粉紫水彩光暈、小星光與愛心泡泡，腳邊一小片柔和花草色塊",
  "☕ 溫馨日常小景": "☕ 溫馨日常小景：人物周圍暖黃燈光光圈、柔軟雲朵、小花、咖啡杯與書本小裝飾、溫柔光點，腳邊一小片暖色地面色塊",
  "🌿 清新自然小景": "🌿 清新自然小景：人物周圍嫩綠草地色塊、小花、陽光光暈、彩虹弧光與清新水彩色塊，空氣感明亮通透",
  "🎉 歡樂派對小景": "🎉 歡樂派對小景：人物周圍彩帶、氣球、紙花、金色星星、煙火光點與亮片，熱鬧慶祝氣氛",
  "💥 搞怪爆擊小景": "💥 搞怪爆擊小景：人物周圍爆炸框、放射速度線、震驚符號、汗滴、問號與驚嘆號，誇張爆笑衝擊感",
};
export function buildSubject(data) {
  // 照片-only 閘門：主角必須是照片主角、場景必須是 5 小景之一、模式強制 vignette
  if (data.sceneMode && data.sceneMode !== "vignette")
    throw new Error(`場景模式不是情境小景（${data.sceneMode}），已停止生成，請重新選情境小景`);
  if (!isVignetteScene(data.scene))
    throw new Error(`場景不是 5 種情境小景之一（${data.scene || "缺失"}），已停止生成，請重新選情境小景`);
  if (!String(data.subject || "").startsWith("照片裡的主角"))
    throw new Error("做貼圖只能用照片當主角，已停止生成，請重新拍照或從相簿選照片");
  const outfit = data.outfit && OUTFITS[data.outfit] ? OUTFITS[data.outfit] : data.outfit;
  const sceneSeg = `情境小景：${SCENES[data.scene]}（每張一座水彩小場景在畫面中央，四周純白留白、邊緣水彩暈開成不規則形狀，不畫方形框線，不畫完整實景；小場景只做人物周圍的裝飾與氣氛，場景不決定人物表情、動作、姿勢或手勢，動作表情情緒由貼圖文字與角色需求決定；裝飾不可遮擋人物臉部、身體、手勢及貼圖文字，文字大字放在小場景裡；每張小場景依貼圖文字與情緒適度調整但不改變人物設定）`;
  return [data.subject, outfit && outfit !== "不加裝扮" ? outfit : "", sceneSeg]
    .filter(Boolean).join("，");
}

// 取得已存圖片的 signed URL（7 天）
export async function signStickerImage(path, fetchImpl = fetch) {
  const base = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  const headers = { apikey: key, "Content-Type": "application/json",
    ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) };
  const sign = await fetchImpl(`${base}/storage/v1/object/sign/sticker-images/${path}`, {
    signal: AbortSignal.timeout(8000),
    method: "POST", headers, body: JSON.stringify({ expiresIn: 7 * 24 * 3600 }),
  });
  if (!sign.ok) throw new Error(`storage sign ${sign.status}`);
  const data = await sign.json();
  const signed = data.signedURL || data.signedUrl;
  return signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`;
}

// 批次簽名：48 張圖一次請求，避免逐張簽名讓 reply token 逾時；失敗退回逐張並行
export async function signStickerImages(paths, fetchImpl = fetch) {
  if (!paths.length) return [];
  const base = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  const headers = { apikey: key, "Content-Type": "application/json",
    ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) };
  try {
    const res = await fetchImpl(`${base}/storage/v1/object/sign/sticker-images`, {
      signal: AbortSignal.timeout(8000),
      method: "POST", headers,
      body: JSON.stringify({ expiresIn: 7 * 24 * 3600, paths }),
    });
    if (!res.ok) throw new Error(`storage batch sign ${res.status}`);
    const rows = await res.json();
    const byPath = new Map((rows || []).map((r) => [r.path, r.signedURL || r.signedUrl]));
    return paths.map((p) => {
      const signed = byPath.get(p);
      return signed ? (signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`) : null;
    });
  } catch {
    return Promise.all(paths.map((p) => signStickerImage(p, fetchImpl).catch(() => null)));
  }
}

// 掃 Storage 使用者資料夾頂層的 png（不含 pack/ 複製份與 photo- 原照）。
// 只用來清理孤兒檔，絕不可當「我的貼圖」清單來源：DB 刪空後掃 Storage
// 會把舊版軟刪除留下的檔案撈回來，刪完又冒出來（2026-12-20 實測冒 2 張）。
export async function scanStickerStorage(userId, fetchImpl = fetch) {
  const base = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  const headers = { apikey: key, "Content-Type": "application/json",
    ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) };
  const res = await fetchImpl(`${base}/storage/v1/object/list/sticker-images`, {
    signal: AbortSignal.timeout(8000),
    method: "POST", headers,
    body: JSON.stringify({ prefix: `${userId}/`, limit: 1000,
      sortBy: { column: "created_at", order: "desc" } }),
  });
  if (!res.ok) throw new Error(`storage list ${res.status}`);
  // 主角原照不是貼圖，不可混進「我的貼圖」掃描結果
  const files = (await res.json()).filter((f) => f.name?.endsWith(".png") && !f.name.startsWith("photo-"));
  return files.map((f) => `${userId}/${f.name}`);
}

// LINE 貼圖規格處理（修正版，2026-12-18）
// 官方規格：貼圖最大 370×320、PNG、透明背景、<1MB、長寬偶數、
// 圖案與邊緣留約 10px；主要圖 240×240、標籤圖 96×74。
// 與舊版差別：
// 1. 去背改「從邊緣 flood fill 連通的近白色」——舊版把所有近白色都變透明，
//    角色身上的白色（肚子、眼睛、衣服）會被挖成透明洞（已用合成圖驗證）。
// 2. 白底和白色描邊同色、去背時描邊會一起被吃掉，所以去背後用 alpha
//    膨脹補回一圈白色描邊，貼在深色聊天背景上才看得清楚。
// 3. 長寬強制偶數、留 10px 邊距（舊版 trim 後直接貼邊、可能奇數）。
// 4. 附主要圖/標籤圖產生函式，之後打包上架時直接用。

const MARGIN = 10;
const OUTLINE = 5;

function isNearWhite(data, i, sceneMode = "white") {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  // 情境小景：門檻更嚴，只吃外圍純白，淡水彩暈染（微帶色）保留成小景輪廓；
  // 純白模式維持原門檻（現況不變）。
  if (sceneMode === "vignette")
    return Math.min(r, g, b) >= 250 && Math.max(r, g, b) - Math.min(r, g, b) <= 8;
  return Math.min(r, g, b) > 238 && Math.max(r, g, b) - Math.min(r, g, b) < 14;
}

// 只移除與圖片邊緣連通的近白色背景；角色/小景內部的白色保留（不與邊緣連通不挖）。
export function removeConnectedWhiteBackground(data, width, height, sceneMode = "white") {
  const mode = assertSceneMode(sceneMode);
  const seen = new Uint8Array(width * height);
  const stack = [];
  const push = (x, y) => {
    const p = y * width + x;
    if (!seen[p] && isNearWhite(data, p * 4, mode)) { seen[p] = 1; stack.push(p); }
  };
  for (let x = 0; x < width; x++) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y++) { push(0, y); push(width - 1, y); }
  while (stack.length) {
    const p = stack.pop();
    data[p * 4 + 3] = 0;
    const x = p % width, y = (p / width) | 0;
    if (x > 0) push(x - 1, y);
    if (x < width - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < height - 1) push(x, y + 1);
  }
}

// alpha 膨脹（方形核、逐圈擴張），回傳描邊遮罩
function dilateAlpha(data, width, height, radius) {
  let mask = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p++) mask[p] = data[p * 4 + 3] > 10 ? 1 : 0;
  for (let step = 0; step < radius; step++) {
    const next = Uint8Array.from(mask);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        if (mask[p]) continue;
        if ((x > 0 && mask[p - 1]) || (x < width - 1 && mask[p + 1]) ||
            (y > 0 && mask[p - width]) || (y < height - 1 && mask[p + width])) next[p] = 1;
      }
    }
    mask = next;
  }
  return mask;
}

const even = (n) => Math.ceil(n / 2) * 2;

export async function toLineStickerSpec(buf, sceneMode = null) {
  const mode = assertSceneMode(sceneMode); // 未知模式在 try 外停止，不默默回原圖
  try {
    const sharp = (await import("sharp")).default;
    // 先縮到上限內再做像素處理，控制 flood fill 成本
    const { data, info } = await sharp(buf)
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    removeConnectedWhiteBackground(data, info.width, info.height, mode);

    // 裁掉透明邊（用 alpha bbox，不用 trim，避免裁掉描邊判斷）
    let minX = info.width, minY = info.height, maxX = -1, maxY = -1;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[(y * info.width + x) * 4 + 3] > 10) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) throw new Error("去背後整張透明");
    const cropped = await sharp(data, { raw: info })
      .extract({ left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
      .png().toBuffer();

    // 角色本體縮進「370×320 扣掉邊距與描邊」的範圍；
    // 情境小景描邊較薄（3px），保留水彩暈開的不規則輪廓不被白邊吃平。
    const outline = mode === "vignette" ? 3 : OUTLINE;
    const fitW = 370 - 2 * (MARGIN + outline);
    const fitH = 320 - 2 * (MARGIN + outline);
    const { data: cData, info: cInfo } = await sharp(cropped)
      .resize(fitW, fitH, { fit: "inside" })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });

    // 補白色描邊：先把角色放進留了描邊空間的畫布再膨脹，
    // 不然角色貼著裁切邊緣時描邊會被畫布切掉。膨脹遮罩畫白，角色疊在上面。
    const pad = outline;
    const pW = cInfo.width + 2 * pad, pH = cInfo.height + 2 * pad;
    const padded = Buffer.alloc(pW * pH * 4, 0);
    for (let y = 0; y < cInfo.height; y++) {
      cData.copy(padded, ((y + pad) * pW + pad) * 4,
        y * cInfo.width * 4, (y + 1) * cInfo.width * 4);
    }
    const mask = dilateAlpha(padded, pW, pH, outline);
    const outW = even(pW + 2 * MARGIN);
    const outH = even(pH + 2 * MARGIN);
    const out = Buffer.alloc(outW * outH * 4, 0);
    const offX = Math.floor((outW - pW) / 2);
    const offY = Math.floor((outH - pH) / 2);
    for (let y = 0; y < pH; y++) {
      for (let x = 0; x < pW; x++) {
        if (!mask[y * pW + x]) continue;
        const q = ((y + offY) * outW + (x + offX)) * 4;
        out[q] = 255; out[q + 1] = 255; out[q + 2] = 255; out[q + 3] = 255;
      }
    }
    for (let y = 0; y < pH; y++) {
      for (let x = 0; x < pW; x++) {
        const p = (y * pW + x) * 4;
        if (padded[p + 3] === 0) continue;
        const q = ((y + offY) * outW + (x + offX)) * 4;
        out[q] = padded[p]; out[q + 1] = padded[p + 1];
        out[q + 2] = padded[p + 2]; out[q + 3] = padded[p + 3];
      }
    }
    let png = await sharp(out, { raw: { width: outW, height: outH, channels: 4 } })
      .png({ compressionLevel: 9 }).toBuffer();
    if (png.length > 1024 * 1024) {
      png = await sharp(png).resize(300, 260, { fit: "inside" })
        .png({ compressionLevel: 9, palette: true }).toBuffer();
    }
    return png;
  } catch (e) {
    console.error("sticker spec process failed, keep original", e.message);
    return buf;
  }
}

// 主要圖片 240×240（從已處理好的貼圖產生，透明底、置中）
export async function toLineMainImage(stickerPng) {
  const sharp = (await import("sharp")).default;
  // 分兩段做：sharp 同一條 pipeline 裡 extend 會排在 resize 前面執行，
  // 一起寫尺寸會跑掉（實測變 260×260）。
  const inner = await sharp(stickerPng)
    .resize(220, 220, { fit: "inside" }).png().toBuffer();
  return sharp(inner)
    .resize(240, 240, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 }).toBuffer();
}

// 聊天室標籤圖 96×74（透明底、置中）
export async function toLineTabImage(stickerPng) {
  const sharp = (await import("sharp")).default;
  return sharp(stickerPng)
    .resize(96, 74, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 }).toBuffer();
}

// ── 姿勢庫（2026-12-20 洗歌回報動作千篇一律後定版）──
// 舊版 12 格姿勢寫死同一組、同一順序，不管選什麼風格/主角/裝扮/場景都一樣；
// 且主角描述若含固定動作（如「騎著老虎」）會在 prompt 出現兩次，蓋過姿勢清單，
// 變成每格都騎虎坐姿。定版：姿勢庫抽選＋同組不重複＋跨組避近期＋類別上限，
// 裝扮/場景/夥伴只做造型與裝飾，不決定構圖；每格構圖以該格姿勢為準。
// [id, 類別, 英文姿勢描述（含取景）]
export const POSE_POOL = [
  ["jump-celebrate","move","jumping high with both arms up, full body, front view"],
  ["run-toward","move","running toward the viewer, arms swinging, full body, slight low angle"],
  ["run-side","move","sprinting in side profile with speed lines, full body"],
  ["dance-spin","move","spinning dance move, one leg kicked out, arms wide, full body"],
  ["skip-happy","move","skipping happily, one knee lifted, side three-quarter view"],
  ["slide-in","move","sliding in from the left edge on knees, arms spread, dynamic diagonal"],
  ["fall-back","move","falling backward with arms flailing, viewed from front, dynamic tilt"],
  ["bow-deep","stand","bowing deeply with hands together, full body, front view"],
  ["salute","stand","standing straight saluting, chest out, full body"],
  ["hands-on-hips","stand","standing hands on hips, chin up, confident, full body"],
  ["point-forward","stand","pointing straight at the viewer, other hand on hip, medium shot"],
  ["shrug","stand","shrugging with both palms up, head tilted, medium shot"],
  ["stretch-up","stand","stretching both arms overhead on tiptoes, full body"],
  ["lean-wall","stand","leaning sideways against an invisible wall, arms crossed, side view"],
  ["tiptoe-sneak","stand","tiptoeing sneakily, hunched, side profile"],
  ["sit-crosslegged","sit","sitting cross-legged on the floor, hands on knees, front view"],
  ["sit-hug-knees","sit","sitting hugging knees, chin resting on knees, front view"],
  ["sit-chair-spin","sit","sitting backwards on a chair, arms over the chair back"],
  ["sit-swing-legs","sit","sitting on an edge swinging legs, three-quarter view"],
  ["kneel-beg","sit","kneeling with hands clasped begging, looking up, low angle"],
  ["crouch-hide","sit","crouching low covering head with both hands"],
  ["squat-think","sit","squatting with chin on fist, thinking pose, side view"],
  ["lie-blanket","lie","lying flat under a blanket, only head and feet out, top-down view"],
  ["lie-side-phone","lie","lying on side propped on one elbow looking at phone"],
  ["lie-face-down","lie","lying face down flat, arms spread, top-down view"],
  ["lie-roll","lie","rolling on the floor laughing, legs in the air"],
  ["lie-star","lie","lying on back in star shape, arms and legs spread, top-down view"],
  ["lie-pillow-hug","lie","lying curled around a big pillow, side view"],
  ["closeup-face","closeup","extreme close-up of face filling the cell, huge expression"],
  ["closeup-hands","closeup","both hands reaching toward camera, face behind, forced perspective"],
  ["closeup-wink-ok","closeup","winking with OK hand sign next to face, close-up"],
  ["closeup-nose-pinch","closeup","pinching nose with eyes rolling, close-up"],
  ["closeup-cheeks","closeup","hands gently on own cheeks, close-up"],
  ["closeup-peek-hands","closeup","face peeking between spread fingers, close-up"],
  ["back-wave","angle","back view walking away waving one hand high"],
  ["back-turn","angle","back view turning head over shoulder to look back"],
  ["topdown-bowl","angle","top-down view sitting holding a bowl with both hands"],
  ["lowangle-hero","angle","low-angle hero shot looking down at viewer, hands on hips"],
  ["side-profile","angle","pure side profile, nose up, arms crossed"],
  ["diagonal-tilt","angle","whole body tilted diagonally as if sliding, playful angle"],
  ["peek-bottom","peek","peeking up from the bottom edge, only eyes and hands visible"],
  ["peek-side","peek","peeking from behind the right edge, half body hidden"],
  ["peek-top","peek","hanging upside down from the top edge, head and arms down"],
  ["peek-blanket","peek","peeking out from under a blanket edge, only eyes showing"],
  ["peek-box","peek","popping out of a cardboard box, arms up"],
  ["peek-door","peek","peeking around an invisible door frame, one hand waving"],
  ["thumbs-up","gesture","double thumbs up leaning toward camera, medium shot"],
  ["heart-hands","gesture","making a big heart shape with arms over head"],
  ["throw-hearts","gesture","throwing hearts and petals with both hands"],
  ["facepalm","gesture","facepalm, one hand covering face, shoulders slumped"],
  ["head-in-hands","gesture","sitting with head buried in both hands, elbows on knees"],
  ["pray-hands","gesture","palms pressed together pleading, eyes sparkling"],
  ["flex-muscle","gesture","flexing both arms showing muscles, side stance"],
  ["chef-kiss","gesture","chef kiss gesture, eyes closed, satisfied"],
  ["phone-selfie","prop","holding phone up taking a selfie, peace sign"],
  ["coffee-sip","prop","holding a big coffee cup with both hands sipping"],
  ["notebook-write","prop","writing in a notebook, tongue out concentrating, side view"],
  ["umbrella-rain","prop","holding an umbrella, looking up at rain"],
  ["balloon-float","prop","holding a balloon string, feet lifting off ground"],
  ["gift-present","prop","presenting a gift box with both hands, bowing slightly"],
  ["magnify-search","prop","looking through a magnifying glass, focused inspecting stare"],
  ["megaphone-shout","prop","shouting into a megaphone, leaning forward"],
  ["sleepy-yawn","emotion","yawning huge with one hand covering mouth, eyes shut"],
  ["laugh-belly","emotion","laughing holding belly, leaning back, tears flying"],
  ["cry-river","emotion","crying with waterfall tears, sitting on floor"],
  ["angry-stomp","emotion","stomping one foot, fists clenched, steam from head"],
  ["shy-hide","emotion","hiding blushing face behind both hands, peeking through fingers"],
  ["star-eyes","emotion","sparkling admiring eyes, hands clasped under chin, leaning in"],
  ["dizzy-spiral","emotion","dizzy with unfocused eyes, body swaying, stars circling head"],
  ["melt-puddle","emotion","slumped flat on the floor, arms spread, totally wiped out"],
  ["soul-out","emotion","slumped sitting, long sigh cloud, blank tired eyes"],
  ["freeze-statue","emotion","frozen stiff like a statue, blank stare, arms stuck mid-air"],
  ["cat-stretch","move","kneeling stretching both arms far forward, side view"],
  ["superman-fly","move","flying pose horizontal, one fist forward, cape-like motion"],
];
const POSE_BY_ID = new Map(POSE_POOL.map(([id, cat, en]) => [id, { id, cat, en }]));
// 姿勢抽選：Fisher-Yates、同組不重複、跨組避近期（recentPoseIds 存 sticker_state）、
// 同類別每組最多 2 格，保證站/坐/躺/動/特寫/角度/探頭混搭，不整組同一模態。
export function pickPoses(count = 12, recent = [], random = Math.random) {
  const recentSet = new Set(recent || []);
  const fresh = POSE_POOL.filter(([id]) => !recentSet.has(id));
  const pool = [...(fresh.length >= count ? fresh : POSE_POOL)];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = [], catCount = {};
  for (const [id, cat, en] of pool) {
    if (picked.length >= count) break;
    if ((catCount[cat] || 0) >= 2) continue;
    picked.push({ id, cat, en }); catCount[cat] = (catCount[cat] || 0) + 1;
  }
  for (const [id, cat, en] of pool) { // 類別上限讓名額不足時才放寬補滿
    if (picked.length >= count) break;
    if (!picked.some((p) => p.id === id)) picked.push({ id, cat, en });
  }
  return picked;
}
// ── 梗字→動作強綁定（2026-12-20 洗歌定版）──
// 動作不是隨機姿勢：先看梗字意思，再從該類動作變體抽一個演出來。
// 500 梗字全分類（classifyMemeText），每類多種動作變體，同組不重複、跨組避近期。
// 動作描述零動物字眼（照片鐵則）；id 存 recentPoseIds 沿用既有避重複欄位。
export const TEXT_ACTION_CATEGORIES = {
  sleep: { label: "睡覺", match: /睡|晚安|躺平|賴床|夢|鬧鐘|起不來|站著睡|躺著贏/, actions: [
    "lying flat under a blanket with only the head out, eyes closed, peaceful sleeping face, top-down view",
    "hugging a big pillow on the side, curled up asleep, soft moon and stars above",
    "peeking sleepily from under a blanket edge, one eye half open, yawning",
    "sitting and nodding off, head drooping then jerking up, sleepy bubbles",
    "stretching in bed with arms overhead, messy hair, just waking up",
    "face buried in a pillow, one arm waving weakly, refusing to get up",
    "sleeping sitting up with head tilted back, mouth open, Zzz floating",
    "rolling over in a blanket cocoon, only feet sticking out, top-down view",
    "wearing a sleep mask pushed up on forehead, rubbing eyes, yawning",
    "hugging knees in bed with blanket over shoulders, dozing off",
    "lying diagonally across the bed, one leg hanging off, fast asleep",
    "sitting up in bed with messy hair, eyes still closed, alarm clock beside"] },
  eat: { label: "吃喝", match: /吃|餓|珍奶|咖啡|夜市|美食|甜點|下午茶|宵夜|火鍋|燒烤|壽司|拉麵|雞排|滷肉|牛肉麵|小籠包|蔥油餅|蚵仔煎|芒果冰|鳳梨酥|太陽餅|便當|喝|嘴饞|餓爆|想喝珍奶|來杯咖啡|吃什麼|真冰涼/, actions: [
    "holding a big bowl with both hands, cheeks stuffed full, blissful chewing face, close-up",
    "lifting noodles high with chopsticks, mouth wide open about to slurp, steam swirling",
    "hugging an oversized bubble tea cup, sipping through a straw with sparkling eyes",
    "holding a skewer in each hand at a night market stall, biting one happily",
    "presenting a steaming dish toward the viewer with both hands, proud chef pose",
    "rubbing a round full belly, leaning back satisfied, empty plates beside",
    "reaching eagerly toward a dessert with a spoon, drooling with anticipation",
    "sipping coffee with both hands, eyes closed in relief, steam heart above",
    "holding chopsticks ready over a steaming hot pot, eyes locked on the food",
    "biting a big burger with both hands, cheeks bulging, happy eyes",
    "licking an ice cream cone, eyes closed in sweet bliss",
    "raising a skewer triumphantly before the first bite, drooling"] },
  money: { label: "金錢購物", match: /錢|月底|發薪|吃土|紅包|請客|你請|省到|AA|記帳|省錢|剁手|買|購物|快遞|包裹|下單|出貨|到貨|取貨|退貨|換貨|划算|超值|賺|中獎|抽中|撿到寶|財源|恭喜發財|加薪|薪水|刷我卡/, actions: [
    "shaking an upside-down empty wallet, one coin falling out, teary broke face",
    "hugging a big red envelope to the chest, eyes sparkling with joy",
    "carrying a tower of shopping bags and boxes, wobbling under the weight",
    "opening a delivery box with both hands, amazed surprised face, packing paper flying",
    "counting coins one by one on the floor, serious calculating expression",
    "holding a piggy bank upside down, patting its bottom hopefully",
    "throwing money bills in the air celebrating, arms wide, confetti falling",
    "kneeling presenting an empty bowl, pleading teary eyes, broke gag",
    "holding a receipt long as a scarf, shocked at the total",
    "fanning out a few bills proudly, chin up, rich pose",
    "pushing a shopping cart overflowing with items, determined face",
    "staring at an empty fridge with one sad egg inside, broke gag"] },
  work: { label: "工作", match: /上班|下班|加班|會議|開會|報告|簡報|客戶|老闆|同事|業績|升職|面試|考試|趕工|忙碌|假裝忙|裝忙|摸魚|開工|打卡|星期一|週五|收假|不想上班|上班好累|想離職|好吧星期一/, actions: [
    "typing frantically at a laptop, papers flying, sweating with deadline panic",
    "slumped over a desk with head on arms, exhausted office burnout pose",
    "standing presenting with a pointer, confident pointing at an invisible chart",
    "running with a stack of documents, tie flying, rushing to a meeting",
    "sitting in a meeting nodding seriously, holding a notebook and pen",
    "celebrating leaving work, throwing papers up, jumping with briefcase in hand",
    "hiding behind a monitor peeking out, avoiding the boss, nervous eyes",
    "giving a thumbs up at a desk with a finished report, proud relieved grin",
    "carrying coffee cups for the whole team, balancing carefully",
    "staring at a clock on the wall, counting minutes to leave",
    "hiding under a desk with a laptop, avoiding another meeting",
    "stretching neck and shoulders at a desk, stiff from sitting"] },
  laugh: { label: "大笑", match: /哈哈|笑|好笑|笑死|笑瘋|先笑|強顏歡笑|笑到不行|笑爛/, actions: [
    "laughing holding the belly, leaning back, tears of laughter flying, eyes squeezed shut",
    "rolling on the floor laughing, legs kicking in the air, top-down view",
    "pointing and laughing with mouth wide open, other hand on knee",
    "covering the mouth giggling, shoulders shaking, eyes curved into crescents",
    "laughing so hard falling backward, arms flailing, ha-ha marks around",
    "wiping laughing tears with one hand, still chuckling, close-up face",
    "bent over double laughing, hands on knees, shoulders shaking",
    "slapping the table laughing, head thrown back, mouth wide open",
    "giggling behind a phone screen, eyes peeking over the top",
    "laughing with both hands on cheeks, rocking side to side"] },
  angry: { label: "生氣警告", match: /生氣|別逼|出手|翻白眼|別鬧|別吵|走開|不理你|警告|哄我|踩雷|避雷|下頭/, actions: [
    "stomping one foot with fists clenched, steam puffing from the head, angry pout",
    "arms crossed turning away with a huff, chin up, side profile",
    "pointing a warning finger at the viewer, one eyebrow raised, close-up",
    "pinching the nose and rolling the eyes, annoyed sigh, close-up",
    "holding up a stop hand toward the viewer, serious stern face",
    "cheeks puffed up sulking, hugging knees, waiting to be comforted",
    "turning the back to the viewer, arms crossed, refusing to look",
    "slamming a palm on an invisible table, glaring, anger mark on forehead"] },
  sad: { label: "難過委屈", match: /委屈|崩潰|心累|哭|眼淚|被罵|被打趴|融化|靈魂|救命|不行了|放過我|無奈|傻眼|內心|裝沒事|表面淡定|一言難盡|無話可說|破防|哭了|哭爆|感動哭|無語|傻爆眼|精神登出|毀滅吧/, actions: [
    "sitting hugging knees in a corner, big teary eyes, small rain cloud above",
    "kneeling with head buried in both hands, total meltdown pose",
    "lying face down flat with arms spread, knocked down by life, top-down view",
    "slumped flat on the floor with arms spread, totally wiped out",
    "slumped sitting with a long sigh cloud, blank tired eyes",
    "wiping tears with both fists like a child, trembling lip, close-up",
    "frozen stiff with blank stare and mouth slightly open, speechless statue pose",
    "facepalm with shoulders slumped, long sigh, sweat drop",
    "sitting under a spotlight alone, head bowed, dramatic sad pose",
    "holding a broken heart shape with both hands, teary eyes",
    "dragging feet walking slowly, shoulders drooping, sigh marks",
    "curled on side hugging a cushion, staring blankly"] },
  love: { label: "愛心撒嬌", match: /愛你|愛心|想你|想我|抱抱|抱緊|親一個|拜託|黏著|摸摸頭|情人節|夢到你|需要抱抱|牽牽|心動|暈了|戀愛腦|上頭/, actions: [
    "making a big heart shape with arms over the head, blushing sweet smile",
    "throwing hearts and petals with both hands toward the viewer",
    "hugging a huge heart cushion, cheek pressed against it, warm loving eyes",
    "hands clasped under the chin leaning in close, sparkling pleading eyes",
    "arms spread wide asking for a hug, leaning toward the viewer",
    "blowing a kiss with one hand, winking, small hearts floating",
    "clinging to an invisible arm, looking up with pleading eyes",
    "patting an invisible head gently, warm comforting smile",
    "drawing a heart in the air with a sparkler, sweet smile",
    "holding a bouquet behind back, shy blushing surprise pose",
    "leaning cheek on hands daydreaming, hearts floating",
    "running with open arms toward viewer for a hug"] },
  thanks: { label: "感謝道歉", match: /謝謝|感恩|抱歉|辛苦了|珍惜|誠意|溫柔|貼心|細心|用心|真心|暖男|暖女/, actions: [
    "bowing deeply with hands together, grateful sincere expression",
    "presenting a gift box with both hands, bowing slightly, warm smile",
    "palms pressed together with teary guilty eyes, apologizing pose",
    "holding a thank-you card toward the viewer with both hands, close-up",
    "kneeling with head bowed and hands on floor, exaggerated apology gag",
    "offering a warm drink with both hands, gentle caring expression",
    "holding a warm bowl of soup offering it forward, caring smile",
    "placing hand over heart with grateful teary smile",
    "giving a deep ninety-degree bow, hands on knees",
    "holding a small potted plant as a gift, gentle expression"] },
  hurry: { label: "催促等待", match: /等我|在線等|急|遲到|快到|衝啊|快跑|馬上|快好|請稍候|回覆我|打給我|傳訊息|不回訊息|已讀|催|馬上到|快點啦|別急/, actions: [
    "running toward the viewer with arms flailing, speed lines, panicked face",
    "staring at a phone hugging knees, anxious sweating, waiting for a reply",
    "tapping a wristwatch impatiently, foot tapping, annoyed waiting pose",
    "sprinting in side profile with motion blur legs, bag flying behind",
    "peeking at a phone screen close-up, eyes wide hoping for a message",
    "waving both arms urgently overhead, shouting hurry expression",
    "sliding in from the side on knees, arms spread, just arrived pose",
    "holding a phone to the ear pacing in a circle, worried expression",
    "checking phone repeatedly while bouncing on toes, impatient",
    "holding a stopwatch up, counting down expression",
    "leaning out of a window waving hurry-up gesture",
    "tying shoelaces in a rush, bag already on back"] },
  greet: { label: "問候", match: /早安|午安|好久不見|在幹嘛|吃飯了嗎|睡了嗎|大家|掰掰|出門了|到家了|在路上|在門口/, actions: [
    "waving one hand high with a cheerful smile, small hop, front view",
    "stretching arms overhead holding a coffee, sleepy morning smile",
    "peeking in from the side edge waving, half body hidden, playful greeting",
    "both hands waving excitedly, jumping, reunion joy expression",
    "back view walking away waving one hand high over the shoulder",
    "leaning in close with a curious tilted head, asking what is up",
    "opening arms wide for a reunion hug, joyful surprised face",
    "tipping an imaginary hat with a polite smile, slight bow",
    "popping up from below the frame waving, cheerful hello pose",
    "holding a door open gesturing welcome, warm inviting smile"] },
  celebrate: { label: "慶祝節日", match: /太好了|恭喜|生日|新年|聖誕|母親節|父親節|中秋|端午|萬聖節|鼓掌|撒花|成功|勝利|冠軍|第一名|搞定|完成|完美|穩了|放假|連假|週末|開工大吉|驚喜|禮物|放假啦|下班啦/, actions: [
    "jumping high with both arms up, confetti and sparkles falling, full body",
    "clapping hands overhead with a huge grin, celebration pose",
    "holding a birthday cake with candles toward the viewer, party hat on",
    "spinning dance move with one leg kicked out, arms wide, joyful",
    "raising a trophy overhead with both hands, proud champion stance",
    "throwing flower petals in the air, twirling happily",
    "fist pump with one arm, other hand on hip, victory pose, low angle",
    "popping out of a gift box with arms up, surprise celebration",
    "showering in falling confetti, arms raised, eyes closed joyfully",
    "holding sparklers in both hands, drawing light circles",
    "wearing a party hat blowing a party horn, cheeks puffed",
    "leaping with a graduation-style cap toss, arms wide"] },
  encourage: { label: "加油打氣", match: /加油|沒事了|勇敢|相信|你可以|我陪你|別怕|有我在|靠我|交給我|包在我|小事|輕鬆|沒問題|OK|會好的|一切順利|好運|福氣|平安|心想事成|夢想|振作|明天會更好|慢慢來|沒關係|放鬆|深呼吸|冷靜|先別急|療癒|幸福|快樂|開心|滿足|沒事沒事|冷靜冷靜|接住你|情緒價值/, actions: [
    "flexing both arms showing muscles, determined encouraging grin, side stance",
    "double thumbs up leaning toward the camera, confident reassuring smile",
    "winking with an OK hand sign next to the face, close-up",
    "standing hands on hips chin up, heroic confident pose, low angle",
    "holding a cheering banner overhead with both hands, shouting encouragement",
    "sitting cross-legged meditating with deep breath, calm peaceful face",
    "patting own chest with one fist, leave-it-to-me confident pose",
    "arms open wide in a warm welcoming gesture, gentle reassuring smile",
    "holding an umbrella over an invisible friend, protective warm smile",
    "giving a firm handshake with a trustworthy grin",
    "standing like a lighthouse with arms spread, guiding light pose",
    "kneeling tying shoelaces ready to run, determined start pose"] },
  question: { label: "疑問驚訝", match: /真的假的|哈囉|最好是|有事嗎|真的嗎|騙人|不可能|太扯|認真嗎|不會吧|天啊|喔買尬|好誇張|所以咧|然後呢|重點|長話短說|慢慢說|我聽著|繼續說|說重點|蛤|虫合|尊嘟假嘟|真的喔|假的啦|離譜|好扯/, actions: [
    "head tilted with one eyebrow raised, arms crossed, skeptical side-eye close-up",
    "both hands on cheeks, mouth in a big O, shocked surprised face close-up",
    "leaning in with a magnifying glass, inspecting closely with a focused stare",
    "shrugging with both palms up, confused head tilt, medium shot",
    "pointing at the viewer with a questioning stare, other hand on hip",
    "cupping one ear leaning in, listening intently, curious expression",
    "scratching the head with question marks floating above, puzzled face",
    "jaw dropped frozen still, eyes wide, speechless shock pose",
    "tilting head so far it nearly touches shoulder, utterly confused",
    "holding up both hands in a wait-what gesture, eyebrows raised",
    "staring blankly with a loading spinner above the head",
    "leaning back with arms crossed, unconvinced squint"] },
  agree: { label: "同意懂了", match: /懂了|懂你|我也是|同感|收到|絕對是|沒錯|就是這樣|原來如此|長知識|學到了|筆記|收藏|分享|傳給|推薦|推推|大推|真心推|評價|口袋名單|私藏|必吃|回購|看到了|收到了嗎|就是它|選這個|完美|剛剛好|懂的就懂|觸爛|嗯嗯|好喔|了解|知道了|收到收到|好的好的|可以可以|行行行/, actions: [
    "nodding seriously while writing in a notebook, light bulb above the head",
    "saluting straight with chest out, confirming a message, full body",
    "pointing at an invisible list with a pen, checking items off proudly",
    "holding up a phone showing a saved item, thumbs up, recommending pose",
    "adjusting glasses with sparkling knowledgeable eyes, expert pose close-up",
    "both index fingers pointing forward in agreement, confident grin",
    "stamping a big approval seal gesture, satisfied nod",
    "ticking an invisible checkbox in the air, done expression",
    "holding a book open pointing at a highlighted line, learned it pose",
    "recording a voice note nodding, confirming received"] },
  decide: { label: "猶豫選擇", match: /下次一定|改天|再考慮|再想想|隨便|都可以|你決定|聽你的|沒意見|不要這個|換一個|再來一次|重來|先這樣|就這樣|算了|隨緣|佛系|差不多了|我都行|你選就好/, actions: [
    "squatting with chin on fist, deep thinking pose, side view",
    "looking left then right between two choices, hands weighing options like a scale",
    "shrugging with a carefree smile, palms up, whatever-you-say pose",
    "spinning a decision wheel gesture, eyes closed pointing randomly",
    "sitting on the floor surrounded by crumpled paper balls, undecided",
    "waving one hand dismissively with a relaxed smile, let-it-be pose",
    "flipping a coin mid-air, eyes following it nervously",
    "pointing back and forth between two doors, torn expression",
    "lying on floor staring at ceiling, thinking it over",
    "waving a white flag of surrender, fine-whatever smile"] },
  travel: { label: "旅遊外出", match: /出去玩|說走就走|約起來|旅行|環島|墾丁|花蓮|台南|台中|台北|九份|阿里山|日月潭|太魯閣|澎湖|金門|馬祖|綠島|蘭嶼|海邊|露營|爬山|度假|老街|台灣味|伴手禮|夜市人生|機車|捷運|公車|高鐵|塞車|迷路|等紅燈|找車位|停好了|寄出了|買好了|出發了/, actions: [
    "holding a camera, taking a selfie with a peace sign, big grin",
    "riding pose leaning forward gripping handlebars, wind in hair, speed lines",
    "holding a map upside down looking lost, scratching head, suitcase beside",
    "standing with arms spread wide facing a sunrise, backpack on, scenic pose",
    "sitting on a suitcase waving, travel-ready excited expression",
    "holding a local snack in one hand and a souvenir bag in the other, tourist grin",
    "looking through binoculars, explorer pose, one foot on a rock",
    "floating on a swim ring, relaxed vacation pose, eyes closed smiling",
    "holding a boarding pass and passport, rushing with rolling suitcase",
    "sitting on a train window seat watching scenery, relaxed smile",
    "wearing a straw hat holding a coconut drink, beach vacation pose",
    "pointing at a landmark with a tour flag, guide pose"] },
  tech: { label: "手機科技", match: /手機|網路|訊息|貼圖支援|表情包|截圖|低頭族|滑手機|電量|充電|訊號|WiFi|更新|當機|重開機|存檔|備份|錄影|直播|上線|下線|隱身|勿擾|飛航|靜音|震動|鈴聲|追劇|打電動|八卦|吃瓜|看戲|群組|留友看|已購買小孩愛吃/, actions: [
    "lying on side propped on one elbow scrolling a phone, lazy focused face",
    "holding a phone up high searching for signal, tiptoeing, desperate expression",
    "hugging a phone with a low battery icon above, panicked protective pose",
    "sitting cross-legged with popcorn watching a screen, gossip excited face",
    "holding a game controller leaning side to side, intense gaming expression",
    "face lit by phone screen in the dark, eyes wide at a message, close-up",
    "plugging in a charging cable with relief, battery filling above head",
    "peeking at a phone from under a blanket, only eyes and screen glow visible",
    "wearing big headphones nodding to music, eyes closed",
    "holding phone with both hands thumbs flying, fast typing pose",
    "showing phone screen toward viewer, sharing a funny post",
    "sitting in a gaming chair with headset, victory fist pump"] },
  weather: { label: "天氣身體", match: /下雨|熱爆|冷死|減肥|健身|運動|跑步|先洗澡|精神百倍|電力滿格|需要咖啡|需要珍奶|需要宵夜|需要放假|需要加薪|需要好運/, actions: [
    "holding an umbrella looking up at rain, puddle splashing at feet",
    "fanning self with both hands, tongue out, wiped out from heat",
    "bundled in a thick scarf and coat shivering, teeth chattering",
    "running in place with sweatband, determined exercise expression",
    "lifting a dumbbell with one arm flexing, proud fitness pose",
    "standing under a shower of sparkles with a towel on head, refreshed face",
    "jumping rope mid-air, hair bouncing, energetic grin",
    "stretching one leg on a step, touching toes, workout warm-up pose",
    "holding a water bottle overhead pouring, cooling down after exercise",
    "sweating with a towel around neck, giving a tired thumbs up"] },
  cool: { label: "耍帥可愛", match: /超有料|太強|佩服|大神|高手|學霸|天才|可愛|萌翻|帥翻|美翻|酷斃|潮爆|閃亮|主角光環|氣場|霸氣|新衣服|新髮型|變漂亮|變帥|減肥成功|超頂|超派|絕了|硬控|好厲害|超厲害|膜拜|求帶/, actions: [
    "low-angle hero shot looking down at the viewer, hands on hips, cape-like motion",
    "arms crossed, chin up, cool side profile, confident smirk",
    "hands gently on own cheeks, cute close-up, sparkling eyes",
    "spinning showing off a new outfit, skirt or jacket flaring, runway pose",
    "pointing both finger guns at the viewer with a wink, confident grin",
    "standing in a spotlight pose with sparkles, one hand raised like a star",
    "pointing a finger gun with a wink, smirk, close-up",
    "walking toward viewer in slow motion, jacket over shoulder",
    "posing with chin on fist, model expression, sparkles",
    "giving a thumbs up over shoulder, back view cool exit"] },
  rest: { label: "耍廢放空", match: /耍廢|躲好|靜靜|不想說話|發呆|腦袋空空|靈魂放假|心在放假|身體在上班|先吃飯|先睡覺|擺爛|開擺|卷不動|社恐|I人|腦霧|暈碳/, actions: [
    "sitting on a sofa sunk deep into cushions, blank relaxed stare, remote in hand",
    "peeking out from under a blanket with only eyes showing, hiding pose",
    "sitting hugging knees staring into space, empty thought bubble above",
    "lying in star shape on the floor, arms and legs spread, top-down view",
    "chin resting on both hands at a table, daydreaming expression, close-up",
    "curled in a cardboard box like a hiding spot, peeking over the edge",
    "lying on a rug with legs up on a sofa, scrolling nothing, zoned out",
    "sitting in a beanbag sunk so deep only head and feet show",
    "wearing headphones with eyes closed, floating musical notes, do-not-disturb",
    "staring at the ceiling lying on the floor, arms behind head"] },
  generic: { label: "通用反應", match: /$^/, actions: [
    "jumping with both arms up, big cheerful expression, full body front view",
    "leaning toward the camera with both hands reaching out, huge expression close-up",
    "sitting cross-legged waving both hands, friendly grin",
    "spinning with arms wide, playful dynamic pose",
    "peeking from the bottom edge, only eyes and hands visible",
    "standing hands on hips with a confident smile, medium shot"] },
};
const TEXT_ACTION_ORDER = ["sleep","eat","money","work","laugh","angry","sad","love","thanks","hurry","greet","celebrate","encourage","question","agree","decide","travel","tech","weather","cool","rest"];
export function classifyMemeText(text) {
  const t = String(text || "");
  if (/牽牽/.test(t)) return "love";
  if (t === "已購買小孩愛吃") return "tech";
  if (t === "下班啦") return "celebrate";
  for (const cat of TEXT_ACTION_ORDER) if (TEXT_ACTION_CATEGORIES[cat].match.test(t)) return cat;
  return "generic";
}
// ── 專屬動作（2026-12-22 文圖不符修正）──
// 真因：舊版 pickTextActions 只依 21 分類隨機抽變體，具體文字會抽到不相干道具
// （例：吃喝類抽到捧咖啡、同意類抽到敬禮寫筆記）。定版：新增 80 組全數 +
// 既有高風險文字（具體食物/節日/地名/物件/活動）各有一組專屬動作/表情/道具，
// pickTextActions 優先用專屬動作（id 以文字為準），沒有專屬的才走分類變體。
// 動作描述零動物字眼（照片鐵則）；道具只寫該文字本身需要的手持道具。
export const SPECIFIC_TEXT_ACTIONS = {
  "吃土吧": "kneeling holding an empty bowl with a small mound of soil in it, teary broke expression, empty wallet beside",
  "再吃一口": "holding chopsticks with one last bite raised to the mouth, blissful guilty eyes, other hand patting a full belly",
  "咖啡續命": "clutching a big coffee cup with both hands drinking deeply, tired eyes reviving, energy sparkles rising from the cup",
  "珍奶萬歲": "raising an oversized bubble tea cup high overhead with both hands in triumph, cheering grin, pearls visible in the cup",
  "夜市走起": "holding a grilled skewer in one hand and a bubble tea in the other, excited night-market grin, lanterns and market stall lights as small decorations around",
  "吃飯了嗎": "holding a rice bowl and chopsticks offering them toward the viewer, caring asking expression, steam rising from the bowl",
  "吃瓜中": "sitting cross-legged holding a slice of watermelon, watching gossip with wide excited eyes, melon seeds beside",
  "恭喜發財": "holding a big red envelope and gold ingots toward the viewer, festive grin, gold coins and sparkles falling",
  "生日快樂": "holding a birthday cake with lit candles toward the viewer, party hat on head, confetti falling, joyful grin",
  "新年快樂": "holding a pair of red couplets scrolls and a red envelope, festive grin, gold coins and firecracker sparkles around",
  "聖誕快樂": "wearing a Santa hat holding a wrapped gift box, cheerful grin, snowflakes and a small decorated Christmas tree beside",
  "情人節快樂": "holding a bouquet of red roses and a heart-shaped chocolate box toward the viewer, blushing sweet smile, hearts floating",
  "母親節快樂": "holding a bouquet of pink carnations with both hands offering it forward, grateful warm smile, petals drifting",
  "父親節快樂": "holding a bouquet and a thank-you card toward the viewer, proud grateful grin, warm sparkles around",
  "中秋快樂": "holding a round mooncake with both hands, full moon glowing behind the head, warm festive smile",
  "端午快樂": "holding a triangular rice dumpling wrapped in leaves with a string, cheerful grin, long festival boat silhouette as a small decoration beside",
  "萬聖節快樂": "wearing a witch hat holding a carved pumpkin lantern, playful spooky grin, candy and spooky stars around",
  "考試加油": "holding a pencil and an exam paper, determined cheering fist raised, encouraging grin, sparkles around",
  "面試順利": "wearing a neat suit holding a resume folder, confident handshake gesture toward the viewer, professional smile",
  "升職加薪": "standing proudly holding a promotion certificate, money bills and confetti falling, triumphant grin",
  "紅包拿來": "both hands stretched out palms up begging for a red envelope, pleading sparkling eyes, red envelope sparkles above the hands",
  "請客": "gesturing grandly toward a table of dishes with one arm, generous host grin, other hand holding a wallet",
  "我請客": "patting own chest proudly with one hand and holding a wallet in the other, generous confident grin",
  "下次你請": "pointing at the viewer with a teasing grin while holding an empty plate, playful your-turn expression",
  "AA制": "holding a calculator and a long receipt, splitting the bill with a serious fair expression, coins on the table",
  "購物車滿了": "pushing an overflowing shopping cart piled high with boxes and bags, wobbling under the load, determined grin",
  "快遞到了": "holding a delivery parcel box up with both hands, excited surprised grin, sparkles around the box",
  "拆包裹": "tearing open a cardboard parcel box with both hands, amazed delighted face, packing paper flying out",
  "新衣服": "spinning to show off a brand-new outfit, jacket flaring, proud runway pose, sparkles around",
  "新髮型": "touching a fresh new hairstyle with both hands, posing proudly with a confident grin, sparkles around the hair",
  "減肥成功": "standing proudly on a weighing scale with both arms raised in victory, slim confident grin, confetti falling",
  "跑步去": "sprinting in side profile with running shoes and a sweatband, determined grin, speed lines behind",
  "爬山去": "hiking uphill with a backpack and trekking poles, determined grin, mountain peak and sun as small decorations behind",
  "露營去": "sitting beside a small tent holding a lantern, cozy excited grin, campfire and stars as small decorations around",
  "海邊走起": "running toward the viewer holding a swim ring, beach grin, waves and sun as small decorations around",
  "拍照打卡": "holding a camera up taking a photo with a peace sign, big grin, location pin and sparkles floating beside",
  "美食獵人": "holding chopsticks and a spoon like hunting tools, eyes locked hungrily on a steaming dish, drooling determined grin",
  "甜點時間": "holding a fork over a slice of layered cake, blissful sparkling eyes, strawberries and cream on the cake",
  "下午茶": "holding a teacup and saucer with a small cake stand beside, relaxed elegant smile, steam curling from the tea",
  "宵夜時間": "holding a bowl of instant noodles with chopsticks under a crescent moon, guilty happy grin, steam rising",
  "火鍋萬歲": "raising chopsticks triumphantly over a bubbling divided hot pot, ecstatic grin, steam and ingredients swirling",
  "燒烤走起": "holding grilled skewers in both hands over a small grill, excited grin, smoke and sparks rising",
  "壽司控": "holding chopsticks picking up a piece of salmon sushi from a wooden board, blissful drooling eyes",
  "拉麵控": "lifting a big tangle of ramen noodles high with chopsticks from a steaming bowl, mouth wide open about to slurp",
  "雞排加珍奶": "holding a big crispy fried cutlet in a paper bag in one hand and a bubble tea cup in the other, ecstatic night-market grin",
  "滷肉飯": "holding a bowl of braised pork rice topped with a halved egg toward the viewer, blissful drooling grin, steam rising",
  "牛肉麵": "holding a big bowl of beef noodle soup with chopsticks lifting noodles, chunks of beef visible, blissful grin, steam swirling",
  "小籠包": "holding chopsticks lifting a soup dumpling from a bamboo steamer basket, careful delighted expression, steam rising",
  "蔥油餅": "holding a golden flaky scallion pancake with both hands tearing it apart, crispy layers showing, happy grin",
  "蚵仔煎": "holding a plate of savory oyster omelette with sauce drizzled on top, proud presenting grin, steam rising",
  "芒果冰": "holding a big bowl of shaved ice topped with mango chunks, spoon raised, blissful summer grin, ice sparkles",
  "鳳梨酥": "holding a golden pineapple cake pastry with a bite taken out, happy grin, pineapple as a small decoration beside",
  "太陽餅": "holding a round flaky sun cake pastry with both hands, crumbs falling, cheerful grin",
  "伴手禮": "carrying a stack of souvenir gift boxes and bags in both arms, proud tourist grin, sparkles around",
  "台灣味": "holding a grilled skewer and a bubble tea with night-market lanterns as small decorations around, nostalgic happy grin",
  "高鐵衝刺": "sprinting with a rolling suitcase and a train ticket in hand, panicked rushing expression, speed lines, high-speed train as a small decoration behind",
  "環島中": "holding a map showing a Taiwan island outline with a route drawn on it, backpack on, excited travel grin",
  "墾丁度假": "lounging on a beach chair holding a coconut drink, relaxed vacation grin, waves and palm shade as small decorations around",
  "花蓮好美": "standing with arms spread wide admiring a coastal mountain view, awed grin, sea and cliffs as small decorations behind",
  "台南美食": "holding a bowl of beef soup in one hand and a snack plate in the other, blissful foodie grin, steam rising",
  "台北101": "pointing up at a tall tiered Taipei 101 tower beside, awed tourist grin, camera in the other hand",
  "九份老街": "holding a snack skewer walking pose with red lanterns and an old street staircase as small decorations around, nostalgic grin",
  "阿里山日出": "standing on a mountain ridge with arms spread watching a rising sun, awed grin, sea of clouds as a small decoration below",
  "日月潭": "sitting in a small boat on a calm lake holding an oar, relaxed grin, mountains and sun as small decorations behind",
  "太魯閣": "standing in a marble gorge with arms spread, awed grin, towering cliffs and a river as small decorations around",
  "澎湖花火": "looking up in awe at fireworks bursting over the sea, hands clasped, sparkling eyes, bridge silhouette as a small decoration below",
  "馬祖藍眼淚": "kneeling at the shore cupping glowing blue sparkling seawater in both hands, amazed grin, dark night sea with blue glow around",
  "手機沒電": "holding a phone showing an empty battery icon, panicked desperate expression, searching for a charger",
  "網路斷了": "holding a phone up high searching for signal on tiptoes, frustrated expression, broken wifi symbol above",
  "訊息已讀": "staring at a phone screen with read check marks, anxious waiting expression, sweat drop",
  "不回訊息": "hugging knees staring at a silent phone on the floor, dejected waiting expression, clock ticking beside",
  "已讀亂回": "typing on a phone with a mischievous grin, chaotic chat bubbles flying out of the screen",
  "貼圖支援": "throwing a fan of sticker cards toward the viewer with both hands, cheerful support grin, stickers flying around",
  "表情包來了": "holding up a big meme face card toward the viewer, playful grin, smaller expression cards floating around",
  "截圖存證": "holding a phone showing a screenshot toward the viewer and pointing at it, serious evidence-collecting expression",
  "八卦時間": "leaning in whispering behind one hand with sparkling gossipy eyes, other hand holding a teacup",
  "看戲中": "sitting cross-legged holding a bucket of popcorn, watching with wide entertained eyes, theater curtains as small decorations at the sides",
  "追劇中": "curled under a blanket holding a tablet, eyes glued to the screen with an emotional expression, popcorn bowl beside",
  "打電動": "holding a game controller leaning side to side, intense gaming expression, headset on, victory sparkles",
  "健身去": "lifting a dumbbell with one arm flexing, determined fitness grin, sweatband on head",
  "塞車中": "sitting gripping a steering wheel with a frustrated expression, rows of car silhouettes as small decorations behind, honk marks",
  "迷路了": "holding a map upside down scratching the head, lost confused expression, suitcase beside, question marks around",
  "等紅燈": "standing at a crosswalk looking up at a red traffic light, impatient foot tapping, arms crossed",
  "找車位": "peering around holding car keys, scanning left and right for a parking spot, parking sign as a small decoration beside",
  "停好了": "standing beside a parked car giving a thumbs up, relieved grin, parking sign as a small decoration beside",
  "寄出了": "holding a parcel and a shipping receipt toward the viewer, accomplished grin, delivery truck as a small decoration behind",
  "低頭族": "walking hunched over staring down at a phone in both hands, oblivious expression, side view",
  "滑手機": "lying on the side propped on one elbow scrolling a phone, lazy focused face, blanket over legs",
  "電量告急": "clutching a phone with a red low-battery icon above, panicked protective expression, sweat drops flying",
  "充電中": "plugging a charging cable into a phone with a relieved expression, battery icon filling up above the head",
  "訊號不好": "holding a phone up high on tiptoes stretching for signal, desperate frustrated expression, weak signal bars above",
  "WiFi救我": "reaching both hands up toward a glowing wifi symbol, pleading desperate expression, phone in one hand",
  "當機了": "staring frozen at a crashed computer screen with an error symbol, blank stunned expression, hands hovering over the keyboard",
  "重開機": "pressing a big power button with one finger, hopeful waiting expression, circular restart arrows above the head",
  "截圖了": "holding a phone showing a captured screenshot, proud got-it grin, camera flash sparkles around",
  "直播中": "sitting in front of a phone on a tripod waving at the camera, ring light glow, cheerful streaming grin",
  "上線了": "popping up waving one hand with a green online dot floating beside the head, cheerful hello grin",
  "下線了": "waving goodbye sinking down out of frame, grey offline dot floating beside, sleepy expression",
  "勿擾模式": "wearing headphones with eyes closed and a do-not-disturb moon symbol floating beside, peaceful unbothered expression",
  "靜音中": "holding a phone with a muted speaker symbol above it, finger pressed to the lips, quiet expression",
  "鬧鐘響了": "sitting up in bed startled by a ringing alarm clock beside, messy hair, wide shocked eyes, ringing marks around the clock",
  "下雨了": "holding an umbrella looking up at falling rain, puddle splashing at the feet, surprised expression",
  "熱爆了": "fanning self with both hands, tongue out, melting wiped-out expression, sun and heat waves above",
  "冷死了": "bundled in a thick scarf and coat shivering with chattering teeth, arms hugging self, snowflakes around",
  "先洗澡": "wearing a towel on the head holding a shower head, refreshed grin, soap bubbles and steam around",
  "減肥明天": "pushing away a weighing scale with one hand while reaching for a cake with the other, guilty determined grin",
  "星期一": "dragging a briefcase with droopy shoulders and a resigned sigh, Monday dread expression, calendar page as a small decoration beside",
  "會議中": "sitting at a meeting table nodding seriously holding a notebook and pen, focused expression, presentation screen as a small decoration behind",
  "加班中": "typing at a laptop under a desk lamp at night, tired eyes, stack of papers beside, moon outside as a small decoration",
  "交報告": "presenting a thick report folder with both hands toward the viewer, relieved proud grin, sparkles around",
  "業績達標": "pointing proudly at a rising bar chart, triumphant grin, confetti falling",
  "同事救我": "reaching one hand out pleadingly from behind a pile of documents, desperate teary expression, papers toppling",
  "會議好長": "slumped in a chair with head drooping during a meeting, clock hands spinning beside, bored exhausted expression",
  "報告好難": "staring at a blank document holding the head with both hands, crumpled paper balls around, stressed expression",
  "簡報救我": "standing nervously holding presentation clicker and slides, pleading teary expression, sweat drops flying",
  "客戶來了": "standing straightening a suit jacket with a professional welcoming smile, holding a folder, alert expression",
  "老闆來了": "snapping upright at a desk typing frantically, nervous wide eyes, papers straightened in a hurry",
  "打卡下班": "punching a time clock card with a huge relieved grin, briefcase in the other hand, sparkles around",
  "拒絕加班": "holding up a firm stop hand toward a stack of overtime documents, determined refusal expression, other hand holding a bag ready to leave",
  "薪水小偷": "sneaking tiptoe pose holding a paycheck envelope, mischievous grin, glancing sideways",
  "摸魚中": "sitting at a desk secretly fishing with a tiny fishing rod over the edge, lazy mischievous grin, computer beside",
  "假裝忙碌": "typing randomly on a keyboard with an exaggerated serious face, glancing sideways to check if anyone is watching",
  "身體在上班": "slumped blank-eyed at a desk typing with blank eyes, office chair, totally checked-out expression",
  "心在放假": "sitting at a desk daydreaming with a thought bubble showing a beach and sun above the head, blissful smile",
  "沒錢了": "shaking an upside-down empty wallet with one coin falling out, teary broke expression",
  "月底了": "staring at an empty wallet and a calendar page, broke anxious expression, one coin on the table",
  "發薪日": "holding a paycheck envelope high with both hands, ecstatic grin, money sparkles falling",
  "財源滾滾": "standing with arms spread as gold coins and red envelopes rain down, ecstatic wealthy grin",
  "記帳中": "writing carefully in an account book with a calculator beside, serious calculating expression, receipts stacked",
  "省錢中": "hugging a piggy bank protectively, determined saving expression, coins stacked beside",
  "剁手了": "holding a shopping bag with a guilty shocked expression, other hand raised in a stop-buying gesture, receipt trailing",
  "買買買": "carrying a tower of shopping bags in both arms, ecstatic shopping grin, sparkles around",
  "中獎了": "holding a winning lottery ticket high with both hands, ecstatic shocked grin, confetti and gold sparkles bursting",
  "抽中了": "pulling a winning slip from a prize box, amazed delighted grin, sparkles bursting from the box",
  "已下單": "holding a phone showing an order confirmation, satisfied grin, shopping bag icon floating beside",
  "出貨了": "holding a parcel box ready to ship with a shipping label, accomplished grin, delivery truck as a small decoration behind",
  "到貨了": "holding a delivered parcel box up with both hands, excited grin, doorbell sparkles around",
  "取貨去": "walking briskly holding a pickup slip, excited grin, convenience store shelf as a small decoration behind",
  "必吃清單": "holding a long checklist scroll of food items with a pencil, determined foodie grin, small dish icons along the list",
  "口袋名單": "holding a small notebook close to the chest with a secretive proud grin, sparkles around the notebook",
  "私藏名單": "whispering behind one hand while holding a secret notebook, mischievous sharing grin",
  "靈魂出竅": "slumped blank-faced in a chair while a translucent spirit silhouette floats up above the head, totally exhausted",
  "我融化了": "slumped flat melting onto the floor like a puddle, droopy exhausted expression, sweat drops around",
  "被打趴了": "lying face down flat with arms spread, dizzy stars circling the head, knocked-down pose, top-down view",
  "躺著贏": "lying back relaxed with hands behind the head and a smug grin, trophy beside, confetti falling",
  "站著睡": "standing upright asleep with head drooping and eyes closed, sleepy bubbles floating, swaying slightly",
  "腦袋空空": "staring blankly with an empty thought bubble above the head, mouth slightly open, zoned-out expression",
  "靈魂放假": "lying back relaxed with a translucent spirit silhouette sunbathing above, blissful zoned-out grin",
  "夢想成真": "holding a glowing star with both hands, awed joyful grin, sparkles and light rays bursting around",
  "主角光環": "standing in a spotlight with a glowing halo ring above the head, confident star pose, sparkles around",
  "閃亮登場": "bursting in with arms spread wide in a grand entrance pose, spotlight and sparkles, confident grin",
  "禮物來了": "presenting a big wrapped gift box with a ribbon toward the viewer, excited grin, sparkles around the box",
  "需要咖啡": "reaching both hands pleadingly toward a steaming coffee cup, tired desperate eyes, drooping eyelids",
  "需要珍奶": "reaching both hands pleadingly toward a bubble tea cup with a straw, craving sparkling eyes",
  "需要宵夜": "holding an empty bowl pleadingly under a crescent moon, hungry drooling expression, stomach rumbling marks",
  "需要抱抱": "arms spread wide leaning toward the viewer asking for a hug, pleading teary eyes, small hearts floating",
  "需要放假": "clinging to a suitcase with droopy exhausted eyes, pleading expression, beach thought bubble above",
  "需要加薪": "kneeling holding an empty wallet up pleadingly, teary begging expression, money sparkles above",
  "需要好運": "holding a four-leaf clover with both hands, hopeful pleading eyes, sparkles around the clover",
  "好運來": "catching falling gold coins and a four-leaf clover with both hands, joyful lucky grin, sparkles around",
  "好運連連": "standing under a shower of gold coins and clovers with arms raised, ecstatic lucky grin",
  "心想事成": "holding a glowing wish star with eyes closed making a wish, hopeful smile, sparkles swirling around",
  "早安": "stretching both arms overhead with a sleepy morning smile, rising sun as a small decoration behind, messy hair",
  "早安呀": "waving one hand with a bright morning grin, rising sun sparkles around, energetic greeting pose",
  "午安": "waving one hand with a relaxed midday smile, bright sun as a small decoration above, holding a lunch box in the other hand",
  "晚安": "hugging a pillow lying down with eyes closed, crescent moon and stars as small decorations above, peaceful sleeping face",
  "晚安好夢": "sleeping peacefully hugging a pillow under a blanket, crescent moon and stars above, dream bubbles floating",
  "喔買尬": "both hands on cheeks with mouth in a huge o, shocked wide eyes, exclamation marks bursting around",
  "運動打卡": "flexing one arm in workout clothes giving a thumbs up, location pin and check mark floating beside, proud sweaty grin",
  "出去玩": "running forward with a backpack and a camera, excited grin, sun and sparkles around, ready-for-fun pose",
  "說走就走": "striding forward with a backpack swinging one arm, determined spontaneous grin, speed lines behind",
  "旅行中": "sitting on a rolling suitcase holding a camera, excited travel grin, map and location pins as small decorations around",
  "老闆英明": "bowing respectfully with palms together toward the viewer, admiring flattering grin, sparkles around",
  "裝忙": "typing frantically on a keyboard with an exaggerated focused face, papers flying, glancing sideways",
  "準時下班": "walking away from a desk waving goodbye with a briefcase, clock showing leaving time as a small decoration beside, relieved grin",
  "下班了": "stretching both arms overhead leaving a desk, relieved grin, briefcase in one hand, sunset sparkles",
  "放假了": "leaping with both arms spread wide, huge joyful grin, confetti and sun sparkles falling",
  "週末愉快": "lounging relaxed with a drink in hand, cheerful weekend grin, sun and music notes as small decorations around",
  "連假來了": "throwing both arms up cheering with a suitcase beside, ecstatic grin, confetti falling",
  "收假了": "dragging a suitcase back with droopy shoulders, resigned sigh, calendar page as a small decoration beside",
  "開工大吉": "holding a red envelope and giving a thumbs up at a desk, energetic new-start grin, gold sparkles around",
  "下班衝刺": "sprinting away from a desk with a briefcase flying behind, ecstatic grin, speed lines",
  "週五了": "jumping with both fists pumped, ecstatic Friday grin, confetti and sparkles falling",
  "遲到了": "running in a panic holding a bag, glancing at a wristwatch, sweat drops and speed lines flying",
  "快到了": "running toward the viewer waving one hand, bag flying behind, speed lines, almost-there grin",
  "等我一下": "running toward the viewer with both arms waving, panicked wait-for-me expression, speed lines behind",
  "在線等，急！！": "staring at a phone hugging knees, anxious sweating expression, urgent exclamation marks around",
  "衝啊": "charging forward leaning low with one fist raised, determined shouting grin, speed lines behind",
  "快跑": "sprinting in side profile with arms pumping, panicked grin, motion blur legs and speed lines",
  "鼓掌": "clapping both hands overhead with a huge approving grin, sparkles around the hands",
  "撒花": "throwing flower petals into the air with both hands, twirling happily, petals falling around",
  "驚喜": "popping out of a big gift box with arms up, surprised joyful grin, confetti bursting out",
  "冠軍": "raising a gold trophy overhead with both hands, proud champion stance, confetti falling",
  "第一名": "holding up one index finger proudly with a gold medal around the neck, triumphant grin, sparkles around",
  "勝利": "both arms raised in a V shape, triumphant grin, confetti falling, full body",
  "成功了": "fist pump with one arm and a huge relieved grin, confetti and sparkles bursting around",
  "搞定了": "dusting off both hands with a satisfied grin, finished task check mark floating beside",
  "完成了": "holding up a finished checklist with all boxes ticked, proud relieved grin, sparkles around",
  "穩了": "standing with arms crossed and a calm confident nod, steady grin, sparkles beside",
  "完美": "making an OK sign beside the face with a satisfied wink, sparkles around, flawless grin",
  "牽牽": "reaching both hands toward the viewer asking to hold hands, shy pleading eyes, small hearts floating",
  "下班牽牽": "holding a briefcase in one hand and reaching the other hand toward the viewer to hold hands, relieved after-work smile, loosened collar",
  "累累牽牽": "droopy exhausted eyes, weakly reaching one hand toward the viewer to hold hands, slumped shoulders, small sigh cloud",
  "不要生氣牽牽": "apologetic pleading teary eyes, both hands reaching toward the viewer to hold hands, small heart between the hands, sorry expression",
  "心動了": "both hands pressed over the heart, blushing cheeks, sparkling lovestruck eyes, hearts bursting around the head",
  "暈了暈了": "lovestruck and dizzy, leaning sideways with swirling hearts around the head, flushed cheeks, dreamy smile",
  "戀愛腦": "dreamy lovestruck face with chin on both hands, a big heart-shaped thought bubble above the head, hearts everywhere",
  "上頭了": "flushed overwhelmed lovestruck face fanning self with one hand, steam and hearts rising from the head, dizzy happy eyes",
  "懂的就懂": "knowing wink with one finger pressed to the lips, confident nod, small sparkle beside the head, secret-shared expression",
  "觸爛": "both hands clutching the chest, eyes wide and shining with deep resonance, body leaning back as if struck in the heart, hearts and small lightning marks bursting around",
  "嗯嗯": "nodding repeatedly with hands clasped in front, attentive agreeable smile, small check mark beside the head",
  "好喔": "relaxed casual OK hand sign beside the face, easygoing smile and slight shrug, agreeable nod",
  "了解": "confident nod with an OK hand sign, light bulb and check mark above the head, understood expression",
  "知道了": "one hand raised in a got-it gesture, nodding with a bright confident smile, check mark floating beside",
  "收到收到": "snapping to attention with a crisp salute, serious confirming face, two check marks floating beside the head",
  "好的好的": "nodding eagerly with both hands making OK signs, bright agreeable grin, leaning forward",
  "可以可以": "double thumbs up leaning toward the viewer, enthusiastic approving grin, sparkles around the thumbs",
  "行行行": "waving one hand in relaxed agreement, nodding with an easy grin, shoulders relaxed",
  "蛤": "head tilted far to one side, one hand cupped to the ear, mouth open in confusion, huge question mark above the head",
  "虫合": "extreme close-up squinting in utter confusion, head tilted the other way, eyebrows knotted, question marks crowding around the face",
  "尊嘟假嘟": "both hands on cheeks, wide sparkling doubting eyes, mouth in a small o, question mark and exclamation mark floating beside",
  "真的喔": "leaning in with eyebrows raised in surprise, one hand covering the mouth, wide curious eyes",
  "假的啦": "waving one hand dismissively while laughing, shaking the head in disbelief, teasing grin",
  "離譜": "both arms thrown up in exasperation, jaw dropped, incredulous stare, stress lines radiating around the head",
  "太離譜了": "both hands clutching the head, leaning back with jaw dropped in total disbelief, bigger shock lines bursting around",
  "好扯喔": "pointing at the viewer with an incredulous laughing expression, one eyebrow raised high, other hand on the knee",
  "笑到不行": "bent over double clutching the stomach, laughing tears flying, eyes squeezed shut, shoulders shaking",
  "哈哈哈哈": "head thrown back in a huge open-mouthed laugh, both hands on the belly, laugh marks bursting around",
  "笑爛": "rolling on the side on the floor laughing, legs kicking, tears of laughter streaming, top-down view",
  "快笑死": "lying flat on the back laughing uncontrollably, tears streaming, one hand waving weakly for mercy",
  "破防了": "both hands clutching the chest, tears welling up with a moved trembling smile, a cracked shield shape and small hearts around",
  "哭了": "tears streaming down both cheeks, wiping eyes with both fists, trembling lip, close-up",
  "哭爆": "waterfall tears gushing from both eyes, mouth wide open wailing, crumpled tissues in both hands",
  "感動哭": "one hand over the heart, grateful tears rolling down, warm moved smile, soft golden glow and small hearts",
  "無語了": "lips pressed flat looking sideways in speechless disbelief, blank stare, ellipsis dots floating beside the head",
  "傻爆眼": "eyes bulging wide and jaw dropped, frozen stiff in stunned disbelief, shock lines around the head",
  "精神登出": "blank empty stare with head tilted, slumped shoulders, a small power-off symbol floating above the head, totally zoned out",
  "累了毀滅吧": "sprawled face down flat on the floor with arms spread wide, dramatic total-exhaustion pose, top-down view",
  "擺爛了": "lying sprawled in a star shape on the floor, blank whatever expression, one hand waving dismissively, top-down view",
  "開擺": "sitting down cross-legged with arms crossed and chin up, refusing to try anymore, stubborn relaxed grin",
  "卷不動了": "collapsed face down over a desk with papers and a dropped pen beside, exhausted from the rat race, sigh cloud",
  "社恐發作": "shrinking into a corner hiding behind both hands, peeking through fingers, nervous sweat drops, trembling",
  "I人模式": "sitting alone contentedly in a cozy corner wearing headphones and holding a book, peaceful introvert recharge pose, small do-not-disturb bubble",
  "腦霧了": "holding the head with both hands, a fog cloud swirling around the head, squinting confused expression",
  "暈碳了": "holding an empty rice bowl, eyelids drooping heavily after a big meal, yawning sleepily, head nodding",
  "不想上班": "clinging to a pillow and blanket shaking the head in refusal, pushing an alarm clock away with one foot",
  "上班好累": "slumped over a desk with head resting on folded arms, dark circles under tired eyes, long sigh cloud, office burnout",
  "想離職": "holding a resignation envelope out toward the viewer with a determined fed-up expression, other fist clenched",
  "好吧星期一": "dragging a briefcase along the ground with droopy resigned shoulders, long sigh, Monday dread expression, side view",
  "超頂": "both thumbs up high with a proud nod, star sparkles bursting around, top-tier approval grin",
  "超派": "arms crossed with chin up and a fierce cool glare, flame aura rising behind, intimidating confident stance",
  "絕了": "both hands on cheeks in amazement, jaw dropped, sparkles bursting around the head, admiring stare",
  "太絕了": "kneeling with both arms raised to the sky in total amazement, sparkles and light rays bursting around",
  "硬控我了": "frozen mid-step with wide locked-on eyes and both hands raised in surrender, captivated stunned expression, spotlight ring around the feet",
  "好厲害": "clapping hands with sparkling admiring eyes, impressed open-mouthed smile, small stars around",
  "超厲害": "both arms raised cheering with an amazed grin, confetti falling, jumping in admiration",
  "膜拜大佬": "kneeling in a worship bow toward the viewer with palms pressed together, reverent admiring expression, sparkles above",
  "求帶飛": "holding a game controller and reaching one hand up pleadingly toward the viewer, teary begging eyes, please-carry-me pose",
  "餓爆了": "clutching a rumbling stomach with both hands, drooling with dizzy hungry eyes, empty plate beside",
  "想喝珍奶": "reaching both hands eagerly toward an oversized bubble tea cup with a straw, pleading sparkling eyes, drooling slightly",
  "來杯咖啡": "holding a steaming coffee cup out toward the viewer offering it, warm inviting smile, steam curling into a heart",
  "吃什麼好": "chin resting on one fist in deep thought, a thought bubble above showing a bowl, a burger and a dessert, undecided hungry expression",
  "真冰涼": "pressing an icy drink cup against one cheek, blissful shivering smile, ice cubes and cool sparkles around",
  "馬上到": "running toward the viewer waving one hand, bag flying behind, speed lines, urgent arriving expression",
  "快點啦": "tapping a wristwatch impatiently with one foot tapping, waving the other hand urgently, annoyed hurry-up face",
  "別急別急": "both palms pressed down in a calming gesture, gentle reassuring smile, slow-down pose",
  "在門口了": "peeking around a door frame waving one hand, cheerful just-arrived expression, half body hidden behind the door",
  "出發了": "stepping forward with a backpack on and one fist raised, determined excited grin, ready-to-go pose",
  "我都行": "relaxed shrug with both palms up, easygoing smile, anything-is-fine expression",
  "你選就好": "gesturing with both open hands toward the viewer offering the choice, warm trusting smile, slight bow",
  "沒事沒事": "waving one hand reassuringly with a gentle smile, other hand patting the air calmly, no-worries expression",
  "冷靜冷靜": "both palms pressed down slowly with eyes closed taking a deep breath, calm composed expression, soft breeze lines",
  "接住你": "both arms open wide leaning forward ready to catch, warm reassuring smile, protective welcoming pose",
  "情緒價值": "offering a glowing heart with both hands toward the viewer, warm caring smile, sparkles and small hearts floating",
  "留友看": "holding a phone showing its screen toward the viewer and pointing at the screen, mischievous sharing grin",
  "已購買小孩愛吃": "holding a phone in one hand and a shopping bag in the other, proud thumbs-up review pose, satisfied grin",
  "這人一直刷我卡": "clutching a wallet protectively to the chest with a credit card slipping out, annoyed side-eye, nervous sweat drop",
  "放假啦": "leaping into the air with both arms spread wide, huge joyful grin, sun sparkles and confetti around, full body",
  "下班啦": "jumping away from a desk with a briefcase swinging, papers flying up, huge relieved grin, celebration pose",
  "下頭了": "turning away with a disappointed dismissive hand wave, deflated expression, faded hearts dissolving beside the head",
  "OK的啦！": "forming a big OK circle with thumb and index finger held toward the viewer, relaxed reassuring grin",
  "一切順利": "both thumbs up with a smooth sailing grin, lucky clover and sparkles floating around",
  "一言難盡": "staring into the distance with a complicated sigh, tangled scribble cloud above the head, hand rubbing the neck",
  "下次一定": "raising one hand in a solemn promise pose with an overly sincere face, other hand behind the back with crossed fingers",
  "不可能": "both arms crossed in a big X shape in front of the chest, shaking head firmly with a shocked expression",
  "不哭不哭": "holding out a tissue with a soothing worried smile, other hand patting the air gently",
  "不想說話": "mouth sealed with a zipper gesture, one hand covering the lips, turning the face away in silence",
  "不會吧": "stepping back with both hands raised in shock, mouth agape, dramatic surprise lines radiating",
  "不理你了": "back turned to the viewer with arms crossed and chin lifted, a small huff cloud puffing from the nose",
  "不行了": "collapsed kneeling on the ground with head bowed, one hand weakly raised in surrender, dizzy spirals above the head",
  "不要這個": "pushing away an item with both hands and shaking head firmly, X mark floating above it",
  "交給我": "reaching out both hands to receive a task box, confident capable smile, checkmark badge shining",
  "佛系": "serene meditation pose with a calm detached smile, lotus flower and soft golden glow decorations",
  "你可以的": "pointing encouragingly at the viewer with a big supportive grin, other fist pumped in cheering",
  "你決定": "both hands gesturing toward the viewer handing over the choice, trusting smile, a glowing decision button between",
  "佩服": "clapping hands together in sincere admiration, bowing head slightly, respectful impressed smile",
  "做夢中": "sleeping peacefully with a dream bubble showing stars and a floating island above, gentle smile",
  "傳給朋友": "tapping a phone screen sending paper planes flying out, cheerful sharing grin, message bubbles around",
  "傳訊息": "typing on a phone with message bubbles flying out, cheerful focused expression",
  "傻眼": "frozen stiff with blank wide eyes and dropped jaw, vertical shock lines above the head, arms hanging limp",
  "先別急": "one palm raised in a wait gesture with a patient steady smile, other hand holding a clock showing calm time",
  "先吃飯": "holding chopsticks and a steaming rice bowl up insistently, caring bossy expression, steam swirling",
  "先睡了": "yawning widely while pulling a blanket up to the chin, one hand waving goodnight, crescent moon decoration beside",
  "先睡覺": "pointing firmly at a bed with a pillow while yawning, sleepy but insistent expression, moon decoration",
  "先這樣": "dusting hands off with a provisional shrug, half-finished work beside, calm for-now smile",
  "內心崩潰": "calm blank face on the outside with a cracked eggshell effect around the head, dark swirling chaos lines behind",
  "再來一次": "beckoning with both hands in an encore gesture, excited grin, circular replay arrow sparkling above",
  "再睡五分鐘": "holding up five fingers sleepily while hugging a pillow, eyes barely open, snooze symbols floating",
  "再考慮": "chin resting on one fist with furrowed brows in deep thought, thought bubble with a balance scale above",
  "冷靜點": "both palms pressing down slowly in a calming gesture, steady breathing expression, cool blue aura",
  "出門了": "stepping forward with a bag over the shoulder waving goodbye, bright ready-to-go grin, door frame lines behind",
  "分享給你": "holding out a glowing gift box with both hands toward the viewer, generous excited grin",
  "划算": "holding a price tag with a big discount burst while giving thumbs-up, savvy satisfied grin",
  "別吵我": "both hands covering the ears with an annoyed scrunched face, sound-wave symbols bouncing off around the head",
  "別怕": "gentle protective stance with both hands raised soothingly, calm brave reassuring expression, soft shield glow",
  "別逼我出手": "rolling up one sleeve with a warning glare, other hand raised palm-out in a stop gesture, anger vein mark on the forehead",
  "別鬧了": "one hand pushing away playfully with an exasperated half-smile, other hand on the hip, sweat drop by the temple",
  "到家了": "flopping onto a sofa with shoes kicked off, relieved home-sweet-home sigh, warm lamp glow beside",
  "剛剛好": "fingers pinched in a perfect-fit gesture with a satisfied nod, balanced scale decoration in harmony",
  "加油！": "both fists pumped up in a cheering pose, determined open-mouth shout, energy flames and sparkles behind",
  "勇敢一點": "stepping forward with a clenched fist and determined brave face, cape-like scarf fluttering behind",
  "包在我身上": "thumping own chest proudly with both fists, ultra-confident grin, heroic light rays behind",
  "原來如此": "fist tapping into the open palm in sudden realization, eyes wide with understanding, lightbulb flashing",
  "可愛爆了": "hands squishing own cheeks with sparkling adoring eyes, hearts exploding in all directions",
  "吃貨日常": "surrounded by plates of snacks holding chopsticks in one hand and a skewer in the other, blissful foodie grin",
  "同感": "nodding vigorously with teary moved eyes, hand over heart, resonance waves between two hearts",
  "哄我": "arms crossed with a sulking pout and one cheek turned toward the viewer waiting to be comforted, teary sideways glance",
  "哈哈哈": "head tilted back laughing with mouth wide open, one hand slapping the knee, tears of laughter flying",
  "回覆我": "holding a phone up pleadingly with teary begging eyes, message bubble with dots floating above",
  "回購中": "tapping a phone reorder button with a satisfied loyal grin, shopping bags and repeat arrows around",
  "在家耍廢": "sprawled on a sofa in pajamas holding a snack bag, remote in the other hand, blissfully lazy grin",
  "在幹嘛": "leaning in curiously with chin resting on both hands, wide interested eyes, question marks and sparkles around",
  "在路上": "walking briskly with a phone in hand checking the map, hurrying expression, location pin and route line decorations",
  "坐著發呆": "sitting with chin in hand staring blankly into space, empty thought bubble, droopy relaxed eyelids",
  "夢到你": "sleeping with a dream bubble containing a warm heart and sparkles, sweet smiling face in sleep",
  "夢醒了": "sitting up suddenly with wide startled eyes and messy hair, dream bubble popping above the head",
  "大家早安": "stretching both arms up toward a rising sun decoration, bright refreshed morning grin",
  "大家晚安": "waving gently with a sleepy warm smile, crescent moon and stars decorations, blanket over one shoulder",
  "大推": "arms spread wide presenting with maximum enthusiasm, huge grin, giant starburst and confetti behind",
  "大神": "kneeling in worship pose with both arms raised toward a glowing halo above, awestruck expression",
  "天啊": "both hands clutching the head looking up at the sky in overwhelmed disbelief, mouth open in a gasp",
  "天才": "tapping the temple with one finger, brilliant idea lightbulb and formulas sparkling around the head, smug grin",
  "太好了！": "both arms thrown high in the air jumping with joy, huge beaming grin, confetti and starbursts exploding around",
  "太好笑了": "pointing forward while laughing with tears streaming, body bent sideways, one hand wiping a tear",
  "太強了": "both hands on head in amazed disbelief, starry eyes looking up in admiration, wow burst lines",
  "太扯了": "hands thrown up in disbelief with a twisted exasperated face, absurdity lines and sweat drops around",
  "好久不見": "both arms waving excitedly with a delighted surprised grin, sparkles and reunion stars bursting around",
  "好夢": "sleeping curled up hugging a pillow under a crescent moon, peaceful smile, soft stars twinkling",
  "好誇張": "eyes bulging with hands framing the face in exaggerated shock, huge impact lines bursting behind",
  "委屈": "lower lip trembling and pushed out, watery eyes looking down, shoulders hunched small, a single tear about to fall",
  "學到了": "writing eagerly in a notebook with a pencil, focused enlightened expression, sparkles around the page",
  "學霸": "adjusting glasses with a sharp confident smirk, stack of books and a glowing exam paper with top score beside",
  "小事一樁": "dusting off both hands casually with a smug easy grin, tiny sparkle of effortlessness",
  "就是它": "pointing decisively at a glowing chosen item, excited certain grin, spotlight rays on the choice",
  "就是這樣": "presenting gesture with both open palms toward the viewer, matter-of-fact shrug and calm smile",
  "就這樣吧": "sighing with a resigned accepting shrug, palms up, gentle letting-it-be expression",
  "崩潰了": "both hands gripping the hair in despair, mouth open in a silent scream, cracked lines and dark swirls around the head",
  "差不多了": "tilting one hand side to side in a so-so gesture with a shrugging half-smile",
  "帥翻了": "striking a cool pose flipping hair back with one hand, confident smirk, sparkles and shine effects",
  "平安健康": "palms together in a blessing pose with a calm caring smile, green leaf and warm light decorations",
  "幸福": "eyes closed with a blissful contented smile, hands over the heart, warm pink glow and floating hearts",
  "強顏歡笑": "forced stiff grin with twitching mouth corner, one tear sliding down despite the smile, hands clenched at the sides",
  "心累": "slumped over with head resting on one hand, half-closed exhausted eyes, a grey cloud hovering low overhead",
  "必買": "pointing urgently at a shopping bag with fiery determined eyes, must-have emphasis lines radiating",
  "忙碌中": "surrounded by stacks of papers holding a phone between ear and shoulder, typing with the other hand, frantic sweat drops",
  "快好了": "holding up a nearly finished craft with one last piece to place, excited almost-there expression, progress bar nearly full beside",
  "快樂": "skipping lightly with arms swinging, carefree beaming grin, musical notes and sparkles trailing",
  "惡夢退散": "waving both hands shooing away dark storm clouds, brave determined face, protective light shield glowing",
  "想你了": "hugging a pillow tightly to the chest with wistful dreamy eyes looking into the distance, soft hearts drifting up",
  "想吃東西": "daydreaming with drooling mouth and sparkling eyes, thought bubble filled with a burger, fries and a drink above the head",
  "想我沒": "pointing at own cheek with a hopeful expectant smile, head tilted, small hearts and a question mark floating",
  "愛你": "forming a big heart shape with both arms above the head, blushing adoring smile, hearts bursting around",
  "愛心攻擊": "blowing a kiss with one hand while shooting a stream of hearts from the other hand toward the viewer, playful wink",
  "感恩": "palms together with eyes closed in heartfelt thanks, serene smile, golden light rays behind",
  "慢慢來": "gentle slow-motion walking pose with one palm pressing down in a take-it-easy gesture, unhurried smile",
  "慢慢說": "leaning forward attentively with one hand cupped to the ear, patient listening expression",
  "懂了": "index finger pointing up with a lightbulb glowing above the head, knowing nod and confident smile",
  "懂你": "gentle knowing smile with a slow nod, hand reaching out in understanding, warm soft glow",
  "我也是": "pointing at self then at the viewer with an excited same-here grin, matching sparkles between",
  "我先笑": "covering the mouth with one hand while shoulders shake, eyes squeezed shut holding back laughter",
  "我再想想": "scratching the head with one hand and looking upward thoughtfully, gears and question marks turning above",
  "我只想躺平": "flopping face-down onto a soft bed with arms dangling off the edge, muffled defeated posture, pillow squashed under the face",
  "我沒意見": "hands raised in a neutral surrender gesture with a calm blank smile, stepping back politely",
  "我聽著": "chin resting on folded hands with focused attentive eyes, small listening sparkles by the ears",
  "我陪你": "sitting side by side posture with one arm extended in a comforting shoulder gesture, warm loyal smile",
  "所以咧": "arms crossed tapping one foot impatiently, raised eyebrow demanding the conclusion, clock ticking marks",
  "打給我": "hand in a phone-call gesture at the ear with an expectant grin, ringing sound waves around",
  "抱抱": "both arms stretched wide open toward the viewer inviting a hug, warm welcoming smile, soft glow around",
  "抱歉啦": "hands clasped pleadingly under the chin with apologetic pleading eyes and a sheepish grin, sweat drop on the forehead",
  "抱緊處理": "wrapping both arms tightly around a big soft heart cushion, determined comforting expression, hearts squeezing out",
  "拜託嘛": "hands pressed together begging with sparkling pleading eyes and a slight head tilt, tiny stars twinkling around the hands",
  "振作起來": "slapping both cheeks lightly to wake up, fiery determined eyes, rising energy flames behind",
  "推推": "both thumbs up pushing forward enthusiastically, bright recommending grin, sparkles and hearts popping",
  "推薦給你": "holding out a five-star rated item toward the viewer with an earnest recommending grin, stars shining above",
  "掰掰": "waving one hand high side to side with a cheerful farewell smile, other hand holding a small bag, motion arcs by the hand",
  "換一個": "swapping two boxes between hands with a dissatisfied frown, circular exchange arrows around",
  "摸摸頭": "reaching one hand forward in a gentle head-patting gesture, soft comforting smile, small sparkles at the fingertips",
  "撿到寶": "holding up a sparkling gem treasure with amazed delighted eyes, golden light rays bursting",
  "收到了嗎": "holding a phone showing a delivered message with a questioning hopeful look, question mark by the screen",
  "收到！": "crisp salute with one hand and a thumbs-up with the other, alert reliable expression, checkmark badge sparkling",
  "收藏了": "hugging a glowing bookmark star to the chest with a treasured smile, sparkles and hearts around",
  "改天再說": "waving one hand dismissively while backing away with an evasive grin, calendar page flying off beside",
  "放過我": "palms pressed together begging upward with desperate teary eyes, knees slightly bent in a pleading crouch",
  "放鬆": "leaning back in a chair with arms behind the head, eyes closed, totally relaxed posture, breeze lines",
  "救命啊": "both arms flailing upward in panic, mouth wide open shouting for help, sweat drops flying everywhere",
  "明天會更好": "looking toward a rising sun with hopeful smile, fist raised gently, dawn light and birds as small decorations",
  "是在哈囉": "one eyebrow raised high with a deadpan stare, hand raised in a confused hello wave, big question mark beside the head",
  "最好是": "arms crossed with a skeptical side-eye smirk, chin lifted in disbelief, one finger wagging no",
  "會好的": "looking up at a small rainbow arc with hopeful eyes, hand over heart, soft sunrise glow",
  "有事嗎": "head tilted with a puzzled frown, one hand scratching the back of the head, question mark floating beside",
  "有我在": "standing tall patting own chest with a dependable grin, protective stance, sparkles of reliability",
  "氣場全開": "standing powerfully with coat flaring in wind, intense gaze, dramatic aura flames rising behind",
  "沒事了": "wiping the forehead with the back of the hand in relief, relaxed exhale smile, small sparkle of calm",
  "沒問題": "big thumbs-up held high with a bright reliable grin, bold checkmark and sparkles beside",
  "沒錯": "confident nod with index finger raised, satisfied knowing smile, big checkmark glowing beside",
  "沒關係": "soft reassuring smile with a gentle patting gesture toward the viewer, warm forgiving aura",
  "深呼吸": "eyes closed inhaling deeply with chest expanded, hands rising slowly, calm air swirls around",
  "深呼吸一下": "inhaling with eyes closed and shoulders rising, then exhaling a visible calm breath cloud, hands lowering slowly",
  "溫柔體貼": "gently offering a folded blanket with a soft caring smile, warm pastel glow around",
  "滿足": "patting a full round belly with a deeply contented sigh, eyes closed in bliss, small hearts floating",
  "潮爆了": "striking a street-style pose pointing both index fingers, trendy grin, colorful graffiti stars around",
  "無奈": "shoulders shrugged high with both palms up, eyes closed in resignation, long sigh cloud escaping the mouth",
  "無話可說": "mouth flat in a straight line with blank resigned eyes, speech bubble empty and fading beside",
  "然後呢": "hands clasped under chin with wide expectant eyes, leaning forward eagerly awaiting the next part",
  "珍惜": "cradling a small glowing heart carefully in both palms, tender protective expression",
  "生氣了": "cheeks puffed out red with anger, fists clenched at the sides, steam jets puffing from both ears",
  "用心": "crafting something carefully with both hands, tongue out in concentration, heart sparkles rising from the work",
  "療癒": "hugging a soft round cushion with a peaceful healed smile, gentle green sparkles and soft light around",
  "相信自己": "hand pressed firmly over the heart with confident shining eyes, golden aura radiating outward",
  "省到了": "proudly holding a piggy bank with a coin dropping in, smart saving grin, sparkles around",
  "看到了": "pointing at own eyes then giving a thumbs-up, alert confirming expression, checkmark sparkle",
  "真心": "both hands over the heart with sincere earnest eyes, glowing heart light shining through the fingers",
  "真心推": "hand over heart presenting an item with sincere earnest eyes, warm trustworthy glow",
  "真的假的": "leaning forward with wide disbelieving eyes and hands on both cheeks, mouth in a round O shape, question marks popping",
  "真的嗎": "leaning close with sparkling hopeful eyes and hands clasped, mouth slightly open in anticipation",
  "眼淚擦擦": "dabbing tears with a handkerchief, sniffling with red-rimmed eyes, tissue box beside",
  "睡了嗎": "peeking over the edge of a blanket with only sleepy eyes visible, holding a phone with a glowing screen in the dark",
  "睡飽了": "stretching both arms wide with a fully refreshed bright grin, morning sparkles and energy lines",
  "福氣滿滿": "holding a big red fortune bag overflowing with gold coins, beaming lucky grin, fortune sparkles",
  "笑死": "doubled over clutching the belly, laughing uncontrollably with squeezed-shut eyes, motion lines shaking the whole body",
  "笑瘋了": "rolling on the floor laughing with legs kicking in the air, tears flying, body shaking with laughter",
  "筆記一下": "scribbling quickly on a notepad with tongue slightly out in concentration, pencil motion lines",
  "算了啦": "waving one hand in surrender with a tired forgiving smile, letting-go breeze lines",
  "精神百倍": "standing tall with fists raised and blazing energetic eyes, power aura and lightning sparkles around",
  "約起來": "holding a phone up showing a calendar while pointing at the viewer invitingly, excited planning grin",
  "細心": "examining a checklist closely with a magnifying glass, focused careful expression, neat checkmarks appearing",
  "絕對是": "pointing firmly downward with total conviction, stern certain expression, bold emphasis lines radiating",
  "繼續說": "rolling one hand in a go-on gesture with eager curious eyes, leaning in for more",
  "美翻了": "twirling gracefully with hands framing the face, radiant smile, petals and sparkles swirling around",
  "群組熱鬧": "holding a phone surrounded by many colorful chat bubbles popping up, laughing at the lively group chat",
  "翻白眼": "eyes rolled dramatically upward showing mostly whites, head tilted back, arms crossed in annoyance",
  "聽你的": "nodding obediently with hands clasped in front, attentive loyal expression, small checkmark sparkle",
  "萌翻了": "falling backward dramatically clutching the heart, overwhelmed by cuteness, hearts and stars swirling",
  "表面淡定": "calm serene face sipping tea with a steady hand, while the other hand trembles spilling drops, composed on the surface",
  "被罵了": "shrinking small with head bowed and shoulders raised, teary apologetic eyes, storm cloud and lightning marks above",
  "裝沒事": "whistling casually with hands behind the back and eyes looking away, forced innocent smile, sweat drop betraying nerves",
  "親一個": "puckering lips blowing a kiss toward the viewer, eyes closed sweetly, a big heart flying from the lips",
  "認真嗎": "leaning in with one eyebrow raised and arms crossed, scrutinizing doubtful expression",
  "誠意滿滿": "presenting a beautifully wrapped gift with both hands and a deep sincere bow, sparkles of sincerity",
  "說重點": "holding up a highlighter pen pointing at a single bold line on paper, impatient direct stare",
  "請稍候": "one palm raised politely with a patient smile, hourglass decoration turning beside",
  "謝謝你": "both palms pressed together at the chest with a grateful bow of the head, warm sincere smile, small hearts rising",
  "謝謝大家": "deep grateful bow with both hands over the heart, warm smile, petals and sparkles falling",
  "變帥了": "checking own sharp look with a confident wink and finger guns, shine sparkles around the hairstyle",
  "變漂亮了": "admiring own reflection pose touching the cheek in surprise, radiant glow, flowers and sparkles blooming around",
  "讓我靜靜": "sitting cross-legged with eyes closed in meditation pose, palms on knees, serene quiet aura and a small leaf drifting",
  "買好了": "holding up shopping bags triumphantly in both hands, satisfied grin, receipt and sparkles floating",
  "貼心": "holding a warm drink and a small handwritten note toward the viewer, thoughtful sweet smile, tiny hearts",
  "賴床中": "buried under a blanket with only messy hair and one arm visible, refusing to get up, alarm clock ignored beside",
  "賺到了": "hugging a pile of gold coins and money bills with a gleeful grin, coins sparkling around",
  "走開啦": "shooing motion with one hand flapping away, turning the body sideways with a huffy pout",
  "起不來": "half-risen from bed with heavy drooping eyelids, body slumping back down, gravity lines pulling down",
  "超值": "presenting a glowing product with both hands like a treasure, starry impressed eyes, value sparkles exploding",
  "超有料！！": "flexing both arms proudly with a smug grin, golden aura and sparkles radiating, chin raised high",
  "趕工中": "typing frantically on a laptop with papers flying, sweat drops and speed lines, eyes locked on the screen in panic",
  "踩雷了": "stepping back recoiling from a smoking broken item, horrified regretful face, dark smoke puffing up",
  "躲好躲滿": "peeking out cautiously from behind a big cardboard box, only the top of the head and wary eyes visible",
  "躺平了": "lying flat on the back spread-eagled on the floor, blank peaceful stare at the ceiling, completely given-up energy",
  "輕鬆啦": "leaning back with hands behind head and one leg crossed over the other, breezy carefree grin",
  "辛苦了": "offering a warm cup of tea with both hands and a gentle appreciative smile, soft steam curling up",
  "選這個": "tapping a glowing option button with one finger, confident decisive expression, checkmark popping",
  "避雷": "holding up a warning sign with a serious cautioning expression, other hand steering away from a hazard mark",
  "都可以": "both thumbs up with an easygoing nod, open palms gesture showing total flexibility, relaxed smile",
  "酷斃了": "arms crossed leaning back with a cool aloof smirk, dark shades graphic sparkles and attitude lines",
  "重來": "pressing a big reset button with determination, circular arrows spinning around, fresh-start sparkles",
  "重點是": "pointing firmly at a big highlighted star with a serious focus expression, emphasis lines converging",
  "長知識了": "holding an open book with amazed sparkling eyes, stars and lightbulbs popping above the head",
  "長話短說": "pinching thumb and finger close together showing tiny length, brisk expression, speech bubble shrinking beside",
  "開心": "both cheeks lifted in a big toothy grin, hands clasped under the chin, joy sparkles bursting",
  "開會勿擾": "holding up a do-not-disturb sign with a serious focused face, laptop and muted bell icon beside",
  "隨便啦": "shrugging with both hands spread and a carefree whatever grin, body leaning back relaxed",
  "隨緣吧": "sitting peacefully watching a leaf drift by, serene go-with-the-flow smile, soft wind swirls",
  "電力滿格": "holding a fully charged glowing battery icon overhead, energized grin, electric sparks crackling around",
  "霸氣外露": "seated like a boss with one leg crossed over the other, chin resting on fist, commanding confident smirk, golden aura",
  "靠我": "flexing one arm and pointing at it with a confident leave-it-to-me grin, sparkles on the muscle",
  "餓了": "both hands clutching a rumbling stomach, droopy hungry eyes, empty bowl and chopsticks held hopefully",
  "馬上好": "rushing pose with one hand raised signaling almost done, sweat drop and speed lines, hurried grin",
  "騙人的吧": "pointing accusingly with narrowed suspicious eyes, other hand on hip, doubt lines around the head",
  "高手": "calm master pose with arms folded and eyes closed serenely, wind swirling leaves around, quiet confidence",
  "黏著你": "clinging onto an oversized heart pillow with both arms and legs wrapped around it, adoring clingy smile"
};
// 每張梗字配一個對應動作：同組動作 id 不重複、跨組避開 recent（recentPoseIds），
// 同類多張時輪流用不同變體，變體用完才放寬避近期、絕不與同組重複。
export function pickTextActions(texts, recent = [], random = Math.random) {
  const recentSet = new Set(recent || []);
  const used = new Set();
  return (texts || []).map((text) => {
    const cat = classifyMemeText(text);
    // 專屬動作優先：id 以文字為準，同組文字不重複即動作 id 不重複；
    // 同一文字重複傳入時第二張退回分類變體，避免 id 撞號。
    const specificEn = SPECIFIC_TEXT_ACTIONS[text];
    if (specificEn && !used.has(`specific:${text}`)) {
      const pick = { id: `specific:${text}`, cat, en: specificEn, text };
      used.add(pick.id);
      return pick;
    }
    const variants = TEXT_ACTION_CATEGORIES[cat].actions.map((en, i) => ({ id: `${cat}-${i}`, cat, en, text }));
    const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const fresh = shuffle(variants.filter((v) => !used.has(v.id) && !recentSet.has(v.id)));
    // 該類變體全在近期清單時，挑最久以前用過的那個（間隔最長），不隨機撞最近的
    const notUsed = variants.filter((v) => !used.has(v.id))
      .sort((a, b) => (recent || []).lastIndexOf(b.id) - (recent || []).lastIndexOf(a.id));
    const pick = fresh[0] || notUsed[0] || shuffle(variants)[0];
    used.add(pick.id);
    return pick;
  });
}

// ── 每格獨特性計畫（2026-12-20 洗歌定版：各自獨特，不准千篇一律）──
// 舊版文字位置/顏色/取景只在 prompt 裡叫模型「自己變化」，沒有逐格指定，
// 模型預設值每格都一樣。定版：五個維度各 12 種以上逐格指派、同組零重複、
// 相鄰格必不同；整格組合指紋存 recentCellFingerprints，跨組避開近期 240 格。
export const TEXT_LAYOUTS = [
  ["vertical-left","vertical text column along the left edge"],
  ["vertical-right","vertical text column along the right edge"],
  ["horizontal-top","horizontal text across the top"],
  ["horizontal-bottom","horizontal text across the bottom"],
  ["diagonal-up","diagonal text tilted upward from lower-left to upper-right"],
  ["diagonal-down","diagonal text tilted downward from upper-left to lower-right"],
  ["curved-top","text curved in an arc over the character head"],
  ["curved-bottom","text curved in an arc under the character"],
  ["bubble-left","text inside a round speech bubble at upper-left"],
  ["bubble-right","text inside a round speech bubble at upper-right"],
  ["badge-corner","text inside a starburst badge at one corner"],
  ["banner-bottom","text on a ribbon banner across the lower third"],
  ["side-stack","text stacked in two short lines beside the character"],
];
export const TEXT_COLORS = [
  ["red-white","vivid red letters with thick white outline"],
  ["pink-white","hot pink letters with thick white outline"],
  ["orange-dark","bright orange letters with dark brown outline"],
  ["yellow-dark","sunny yellow letters with dark outline"],
  ["green-white","fresh green letters with thick white outline"],
  ["teal-white","teal letters with thick white outline"],
  ["blue-white","sky blue letters with thick white outline"],
  ["navy-yellow","deep navy letters with yellow outline"],
  ["purple-white","vivid purple letters with thick white outline"],
  ["magenta-cream","magenta letters with cream outline"],
  ["brown-cream","warm brown letters with cream outline"],
  ["black-yellow","black letters with bright yellow outline"],
  ["gradient-rainbow","rainbow gradient letters with white outline"],
];
export const TEXT_EFFECTS = [
  ["thick-outline","extra thick rounded letter strokes, huge and bold"],
  ["drop-shadow","bold letters with a soft drop shadow"],
  ["double-outline","letters with a double outline, inner white and outer color"],
  ["marker-highlight","letters over a translucent marker highlight swipe"],
  ["sticker-border","letters with a clean white sticker border around the whole text block"],
  ["glossy","glossy letters with a bright highlight shine on top"],
  ["puffy","puffy inflated balloon-like letters"],
  ["brush","energetic brush-stroke letter edges"],
  ["outline-hollow","hollow outline letters filled with a lighter tint"],
  ["sparkle-dots","letters decorated with tiny sparkle dots around them"],
  ["shadow-offset","letters with a hard offset shadow in a contrasting color"],
  ["rounded-soft","extra rounded soft letters with gentle pastel shading"],
];
export const CELL_FRAMINGS = [
  ["extreme-closeup","extreme close-up, face fills most of the cell"],
  ["closeup","close-up head and shoulders, large in frame"],
  ["medium-waist","medium shot from the waist up"],
  ["full-body","full body with generous padding around"],
  ["full-body-small","smaller full body with lots of empty space for text"],
  ["three-quarter","three-quarter body view, character offset to one side"],
  ["side-view","side view composition, character facing sideways"],
  ["low-angle","low camera angle looking up at the character"],
  ["high-angle","high camera angle looking down at the character"],
  ["diagonal-comp","dynamic diagonal composition, character tilted in frame"],
  ["peek-edge","character peeking in from one edge of the cell"],
  ["off-center","character placed off-center with text filling the empty side"],
  ["foreground-hands","hands or prop large in the foreground, face behind"],
];
export const CELL_EFFECTS = [
  ["sparkles","small sparkles floating around"],
  ["hearts","small hearts floating around"],
  ["sweat-drops","sweat drops flying off"],
  ["speed-lines","short speed lines behind the movement"],
  ["stars","tiny stars scattered around"],
  ["petals","flower petals drifting around"],
  ["confetti","colorful confetti pieces falling"],
  ["music-notes","musical notes floating around"],
  ["steam-puffs","small steam puffs rising"],
  ["rain-cloud","a small rain cloud overhead"],
  ["sun-rays","warm sun rays behind"],
  ["bubbles","soap bubbles floating around"],
  ["lightning","small lightning marks of energy"],
  ["motion-arcs","curved motion arcs showing movement"],
  ["zzz-marks","sleepy curved marks drifting up"],
  ["exclaim-marks","bold exclamation-style accent marks"],
];
function shuffleCopy(arr, random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// 逐格指派五維度：同組每維度零重複；整格指紋避開近期，撞了就重抽配對（最多 200 次取最少撞）。
export function pickCellDesigns(textActions, recentFingerprints = [], random = Math.random) {
  const recentSet = new Set(recentFingerprints || []);
  const count = (textActions || []).length;
  let best = null, bestHits = Infinity;
  for (let attempt = 0; attempt < 200; attempt++) {
    const layouts = shuffleCopy(TEXT_LAYOUTS, random).slice(0, count);
    const colors = shuffleCopy(TEXT_COLORS, random).slice(0, count);
    const effects = shuffleCopy(TEXT_EFFECTS, random).slice(0, count);
    const framings = shuffleCopy(CELL_FRAMINGS, random).slice(0, count);
    const deco = shuffleCopy(CELL_EFFECTS, random).slice(0, count);
    const cells = textActions.map((x, i) => {
      const design = { layout: layouts[i], color: colors[i], textEffect: effects[i], framing: framings[i], deco: deco[i] };
      const fingerprint = [x.text, x.id, design.layout[0], design.color[0], design.textEffect[0], design.framing[0], design.deco[0]].join("|");
      return { ...x, design, fingerprint };
    });
    const hits = cells.filter((c) => recentSet.has(c.fingerprint)).length;
    if (hits < bestHits) { best = cells; bestHits = hits; }
    if (hits === 0) break;
  }
  return best || [];
}

// 主角描述裡的固定動作/構圖（騎著X、坐在X上、抱著X…）不能套用到每一格：
// 抽出夥伴/道具，改成「只在少數格出現、位置多變」，姿勢以每格清單為準。
// 照片模式不呼叫此函式（照片 prompt 零動物字眼鐵則，photoSafeSubject 已整段丟棄）。
const FIXED_ACTION_RE = /(騎著|騎在|坐在|站在|躺在|趴在|抱著|背著|牽著|拉著|推著|拿著|舉著|頂著|靠著)([^，。、；]{1,12}?)(上|上面|旁邊|一起)?(?=，|。|、|；|$)/;
export function defixSubjectAction(subject) {
  const s = String(subject || "");
  const m = s.match(FIXED_ACTION_RE);
  if (!m) return { subject: s, companion: null };
  const companion = m[2].replace(/^(一隻|一個|一台|一輛|一把|一頂|一件)/, "").trim();
  if (!companion) return { subject: s, companion: null };
  const cleaned = s.replace(m[0], "").replace(/，{2,}/g, "，").replace(/^，|，$/g, "").trim();
  return { subject: cleaned || s, companion };
}

// ── 一組 12 張：生成一張 4×3 素材圖再裁切 ──
export const SET_EXPRESSIONS = ["開心笑","大笑","比讚OK","謝謝鞠躬","驚訝","想睡","加油歡呼","愛心眼","哭哭","生氣","害羞","揮手掰掰"];
export async function generateStickerSheet({ style, subject, photoUrl = null, scene = null, sceneMode = null, recentTexts = [], onTexts = null, memeCycle = null, onMemeCycle = null, recentPoses = [], onPoses = null, recentFingerprints = [], onFingerprints = null, fetchImpl = fetch }) {
  assertPhotoVignetteGeneration({ photoUrl, style, scene, sceneMode });
  const mode = "vignette";
  assertSubjectPresent(subject);
  let companion = null;
  if (photoUrl) subject = photoSafeSubject(subject);
  else { const d = defixSubjectAction(subject); subject = d.subject; companion = d.companion; }
  const { apiKey, base, name: relayName, model } = pickRelay();
  console.log("[sticker] relay provider", relayName, "model", model);
  const styleKey = assertStyleForMode(style, photoUrl);
  const s = STYLES[styleKey];
  const memePick = pickMemeTextsCycle(12, memeCycle, recentTexts); const sheetTexts = memePick.texts; onTexts?.(sheetTexts); onMemeCycle?.(memePick.cycle); console.log("[sticker] meme cycle round", memePick.cycle.round, "remaining", memePick.remaining, "/", MEME_TEXTS.length, memePick.reset ? "(reshuffled)" : "");
  const sheetActions = pickTextActions(sheetTexts, recentPoses); onPoses?.(sheetActions.map((x) => x.id));
  const sheetPoses = pickCellDesigns(sheetActions, recentFingerprints);
  onFingerprints?.(sheetPoses.map((x) => x.fingerprint));
  console.log("[sticker] sheet text-actions", sheetPoses.map((x) => `${x.text}=${x.id}`).join(","));
  console.log("[sticker] sheet cell-designs", sheetPoses.map((x) => x.fingerprint).join(" ; "));
  const cellPlan = sheetPoses.map((x, i) => `Cell ${i + 1}: text "${x.text}"; action: ${photoUrl ? photoSafeExpressionText(x.en) : x.en}; framing: ${x.design.framing[1]}; text design: ${x.design.layout[1]}, ${x.design.color[1]}, ${x.design.textEffect[1]}; deco: ${x.design.deco[1]}`).join(". ");
  const prompt = (photoUrl ? `${PHOTO_BIBLE} ` : "") +
    `LINE sticker sheet, exactly 12 separate stickers in a 4 columns x 3 rows grid on a pure white #FFFFFF background. ` +
    `PROTAGONIST (must be exactly this): ${subject}. ${photoUrl ? "" : CHARACTER_BIBLE + " "}Style: ${s.prompt}. ${photoUrl ? "This dedicated real-person photo style redraws that exact person in every cell; identity anchors in the first paragraph override every style word." : "Style changes rendering and mood only, never the protagonist species or body plan."} ` +
    (photoUrl && styleKey === "photo_korean"
      ? `PHOTOGRAPHIC REALISM (mandatory for this selected style): every cell is a photorealistic photograph of that exact same real person, natural adult head and body proportions, real skin texture, individual real hair strands, realistic clothing fabric and natural photographic lighting, exactly as a real camera photo of that person would look. `
      : "") +
    `${characterAnchorText({ subject, photoUrl })} ` +
    (photoUrl
      ? `Identity is fixed in every cell: the same real person's recognizable face shape, hairstyle, eyebrows, eyes, nose, mouth, ears and skin tone as the reference photo, rendered consistently in the selected dedicated photo style. The chosen outfit may replace the reference clothing and stays consistent across the set. `
      : `Identity is fixed in every cell: same face outline, eye and mouth style, body proportions, base outfit, accessories, main colors and line style. `) +
    `What varies per cell is only what the plan below assigns: action, facial expression, framing, text position/color/effect, decorative effect and small action props. ` +
    `Exactly one protagonist per cell, never crossing into neighboring cells` +
    (companion ? `; the one exception is the companion or prop "${companion}", which appears in at most 3 cells, each time in a different position (beside, behind, peeking in), secondary to the protagonist, while the other cells show the protagonist alone` : "") +
    `. Peeking and close-up cells may crop the body at the cell edge by design; every other cell keeps the character fully inside its own cell. ` +
    `${sceneRulesFor(mode)} No grid lines and no cast shadows; ${mode === "vignette" ? "each cell's only scene boundary is its own irregular bleeding watercolor vignette edge, never a rectangular cell border; the extras inside the vignette are the small setting elements plus one or two small props the assigned action needs and the assigned deco" : "no cell borders; the only extras are one or two small props the assigned action needs plus the assigned deco"}, and a text bubble, badge, banner or letter shadow only where the assigned text design says so. Outfit and scene elements never decide the expression, pose, gesture or composition. ${PROP_PRIORITY_RULE} ` +
    `Every cell has exactly its assigned text, in very large bold rounded Traditional Chinese letters that never cover the face, and no other text anywhere: no numbers, captions, scene descriptions or small text, no quote marks around the text. ` +
    `UNIQUE CELL PLAN (mandatory): each action was chosen from the meaning of its cell text, so ${photoUrl ? "perform that text with a clear readable expression and natural facial muscles" : "act that text out like a mime with a huge readable expression"}; never use a generic standing pose, never swap actions between cells, and no two cells share the same action, framing, text position, text color, letter effect or deco, so neighboring cells look clearly different at a glance. This plan overrides any pose implied by outfit, scene or companion. ${cellPlan}. ` +
    `Texts in cell order, exactly these 12 and nothing else: ${sheetTexts.join(" / ")}. ` +
    `Soft even lighting; ${photoUrl ? "rendering, material and proportions consistent with the selected dedicated photo style in every cell" : "bold clean outlines"}; safe margins in every cell for cropping to LINE sticker size (maximum 370x320); no watermark.` +
    (photoUrl && styleKey === "photo_korean" ? ` PHOTOGRAPHIC REALISM REMINDER: all 12 cells remain photorealistic photographs of that exact same real person with natural adult proportions and real skin and hair texture.` : "") +
    (photoUrl ? ` FINAL REMINDER: all 12 cells show the same real human person from the attached reference photo, redrawn in the selected dedicated photo style, with that person's recognizable face shape, hairstyle, eyebrows, eyes, nose, mouth and ears in every cell; the outfit, expression, action and situation change.` : "");
  if (photoUrl) {
    assertPhotoPrompt(prompt, styleKey);
    console.log(`[sticker] photo mode sheet: relay edits only style=${styleKey} sceneMode=${mode}`);
    return relayEditImage(base, apiKey, prompt, "1536x1024", photoUrl, fetchImpl, model);
  }
  console.log(`[sticker] sheet relay ${model} generations style=${styleKey} sceneMode=${mode}`);
  const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, prompt, size: "1536x1024", n: 1 }) });
  return parseImageResponse(res);
}

// 把素材圖裁成 12 張並逐張處理成 LINE 規格，回傳 Buffer 陣列
export async function sliceStickerSheet(sheetUrl, fetchImpl = fetch, sceneMode = null) {
  const mode = assertSceneMode(sceneMode);
  let buf;
  if (sheetUrl.startsWith("data:")) buf = Buffer.from(sheetUrl.split(",")[1], "base64");
  else { const r = await fetchImpl(sheetUrl); buf = Buffer.from(await r.arrayBuffer()); }
  const sharp = (await import("sharp")).default;
  const meta = await sharp(buf).metadata();
  const cw = Math.floor(meta.width / 4), ch = Math.floor(meta.height / 3);
  const out = [];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) {
    const cell = await sharp(buf).extract({ left: col * cw, top: row * ch, width: cw, height: ch }).png().toBuffer();
    out.push(await toLineStickerSpec(cell, mode));
  }
  return out;
}

// ── 自動 APNG：程式彈跳動畫（20 格、270×270、透明）──
export async function makeBounceApng(imageBuf) {
  const sharp = (await import("sharp")).default;
  const { encodeApng } = await import("./apng.mjs");
  const W = 270, H = 270;
  const base = await sharp(imageBuf).resize(240, 240, { fit: "inside" }).png().toBuffer();
  const meta = await sharp(base).metadata();
  const frames = [];
  for (let i = 0; i < 20; i++) {
    const t = i / 20;
    const bounce = Math.abs(Math.sin(t * Math.PI * 2)) * 16;
    const scale = 1 + 0.03 * Math.sin(t * Math.PI * 2);
    const nw = Math.round(meta.width * scale), nh = Math.round(meta.height * scale);
    const resized = await sharp(base).resize(nw, nh).png().toBuffer();
    const { data } = await sharp({ create: { width: W, height: H, channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: resized, left: Math.round((W - nw) / 2),
                    top: Math.round(H - nh - 8 - bounce) }])
      .raw().toBuffer({ resolveWithObject: true });
    frames.push(data);
  }
  return encodeApng(frames, W, H, 200);
}

// 動態貼圖暫停中：不使用任何影片模型生成；videoToApng 僅保留給未來非 MiniMax 影片來源抽格。
export async function videoToApng(videoBuf) {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const ffmpegPath = (await import("ffmpeg-static")).default;
  const sharp = (await import("sharp")).default;
  const { encodeApng } = await import("./apng.mjs");
  const dir = fs.mkdtempSync(`${os.tmpdir()}/apng-`);
  fs.writeFileSync(`${dir}/in.mp4`, videoBuf);
  // 抽 20 格（前 4 秒，每秒 5 格），縮到 270×270
  await promisify(execFile)(ffmpegPath, ["-i", `${dir}/in.mp4`, "-t", "4",
    "-vf", "fps=5,scale=270:270:force_original_aspect_ratio=decrease,pad=270:270:(ow-iw)/2:(oh-ih)/2:color=white",
    `${dir}/f%02d.png`]);
  const files = fs.readdirSync(dir).filter((f) => f.startsWith("f")).sort().slice(0, 20);
  if (!files.length) throw new Error("frame extraction failed");
  const frames = [];
  for (const f of files) {
    const spec = await toLineStickerSpec(fs.readFileSync(`${dir}/${f}`));
    const { data } = await sharp(spec).resize(270, 270, { fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 } }).ensureAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    frames.push(data);
  }
  while (frames.length < 20) frames.push(frames[frames.length - 1]);
  return encodeApng(frames, 270, 270, 200);
}

// ── 打包上架：40 張 + 主圖 240x240 + 標籤 96x74，zip 下載 ──
function crc32(buf) {
  let table = crc32.t;
  if (!table) { table = crc32.t = []; for (let n = 0; n < 256; n++) { let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function makeZip(files) { // files: [{name, data:Buffer}] store 模式
  const chunks = [], central = []; let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(f.data.length, 18);
    local.writeUInt32LE(f.data.length, 22); local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, f.data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(f.data.length, 20);
    cen.writeUInt32LE(f.data.length, 24); cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += 30 + name.length + f.data.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cenBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cenBuf, end]);
}
export async function buildPackZipInfo(userId, selected, mainPath, tabPath) {
  // 打包閘門：剛好 40 張、主圖/標籤必須在清單內、路徑必須是自己的打包/原圖路徑
  if (!Array.isArray(selected) || selected.length !== 40)
    throw new Error(`pack zip requires exactly 40 stickers, got ${selected?.length ?? 0}`);
  if (!mainPath || !selected.includes(mainPath) || !tabPath || !selected.includes(tabPath))
    throw new Error("pack zip main/tab must be in selected list");
  const ownRe = new RegExp(`^${String(userId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(?:pack/)?[A-Za-z0-9][A-Za-z0-9._-]*\\.png$`);
  for (const p of selected) if (!ownRe.test(p) || p.includes(".."))
    throw new Error(`pack zip path not owned: ${p}`);
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const dl = async (p) => {
    const res = await fetch(`${base}/storage/v1/object/sticker-images/${p}`,
      { headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`pack download failed ${res.status}: ${p}`);
    const buf = Buffer.from(await res.arrayBuffer());
    // PNG magic 驗證：下載到錯誤頁/空檔不可打包交付
    if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47)
      throw new Error(`pack download not PNG: ${p}`);
    return buf;
  };
  // 40 張平行下載（併發 8）：原本逐張 await 是打包最卡的一段；主圖/標籤在清單內就重用不重抓
  const bufs = new Array(selected.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(8, selected.length) }, async () => {
    while (cursor < selected.length) { const i = cursor++; bufs[i] = await dl(selected[i]); }
  }));
  const files = selected.map((_, i) => ({ name: `${String(i + 1).padStart(2, "0")}.png`, data: bufs[i] }));
  const reuse = async (p) => { const i = selected.indexOf(p); return i >= 0 ? bufs[i] : dl(p); };
  const [mainBuf, tabBuf] = await Promise.all([reuse(mainPath || selected[0]), reuse(tabPath || selected[0])]);
  const [mainImg, tabImg] = await Promise.all([toLineMainImage(mainBuf), toLineTabImage(tabBuf)]);
  files.push({ name: "main.png", data: mainImg });
  files.push({ name: "tab.png", data: tabImg });
  const zip = makeZip(files);
  const path = `${userId}/pack-${Date.now()}.zip`;
  const up = await fetch(`${base}/storage/v1/object/sticker-images/${path}`,
    { signal: AbortSignal.timeout(30000),
      method: "POST", headers: { ...headers, "Content-Type": "application/zip" }, body: zip });
  if (!up.ok) throw new Error(`zip upload failed ${up.status}`);
  const sign = await fetch(`${base}/storage/v1/object/sign/sticker-images/${path}`,
    { signal: AbortSignal.timeout(8000),
      method: "POST", headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: 604800 }) });
  if (!sign.ok) throw new Error(`zip sign failed ${sign.status}`);
  const signed = (await sign.json()).signedURL;
  if (!signed) throw new Error("zip sign failed: empty signedURL");
  return { url: signed.startsWith("http") ? signed : `${base}/storage/v1${signed}`, path };
}
export async function buildPackZip(userId, selected, mainPath, tabPath) {
  return (await buildPackZipInfo(userId, selected, mainPath, tabPath)).url;
}

// ── 自動上架佇列（2026-12-30 洗歌定版：所有用戶開放）──
// 打包下載命名＋同意後，佇列 JSON 寫進 sticker-images bucket 的 submit-queue/，
// 不新增 SQL/付費服務；球球排程經 submit-queue 管理端點讀取依序送審。
export async function packHashOf(selected, main, tab) {
  const raw = JSON.stringify({ selected, main, tab });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const SUBMIT_NAME_BLOCKED = new Set(["功能", "選單", "做貼圖", "貼圖", "貼圖大亨", "我的貼圖",
  "打包", "打包區", "打包下載", "打包狀態", "貼圖教學", "教學", "取消", "取消了", "不用了",
  "不要了", "算了", "先不用", "先不要", "同意自動上架", "✅同意自動上架", "❌先不要，只下載",
  "扭蛋機", "扭蛋", "管理者", "coupon", "貴賓", "分享好友"]);
export function validateZhTitle(raw) {
  const t = String(raw || "").trim().replace(/\s+/g, " ");
  if (!t || [...t].length > 40) return null;
  if (/[\r\n<>]/.test(t)) return null;
  if (SUBMIT_NAME_BLOCKED.has(t.replace(/\s+/g, ""))) return null;
  if (/https?:|www\.|\.(com|net|org|tw|me|io)\b/i.test(t)) return null; // URL 不可當名稱
  if (!/[\p{L}\p{N}]/u.test(t)) return null; // 純符號不行
  return t;
}
export function validateEnTitle(raw) {
  const t = String(raw || "").trim().replace(/\s+/g, " ");
  if (!t || [...t].length > 40) return null;
  if (!/^[A-Za-z0-9 '&.-]+$/.test(t) || !/[A-Za-z]/.test(t)) return null;
  return t;
}
// AI 翻譯結果清理：去 think/引號/標籤前綴/多行說明，只取第一行候選再嚴格驗證；
// 不合法回 null（呼叫端明示請用戶手動補，不默默亂填）
export function cleanEnTitleCandidate(raw) {
  let t = String(raw || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!t) return null;
  t = t.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || "";
  t = t.replace(/^(english\s*)?(title|translation)\s*[:：]\s*/i, "");
  t = t.replace(/^["'“”‘’「『]+|["'“”‘’」』]+$/g, "").trim();
  t = t.replace(/\.+$/, "").trim();
  const valid = validateEnTitle(t);
  if (!valid) return null;
  // 全小寫/全大寫時轉 Title Case；已有大小寫混排保留原樣
  if (valid === valid.toLowerCase() || valid === valid.toUpperCase())
    return valid.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, p, c) => p + c.toUpperCase());
  return valid;
}
function supabaseStorageBase() {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return { base, headers };
}
// 佇列檔名由命名流程建立時間＋packHash 決定：webhook 重送/連點同意重算出同一檔名，
// x-upsert:false 讓第二次寫入 409，視為已入列，不重複排。
export function submitQueueFileName(flowCreatedAt, packHash) {
  const iso = new Date(flowCreatedAt).toISOString().replace(/[:.]/g, "-");
  return `submit-queue/${iso}-${String(packHash).slice(0, 12)}.json`;
}
export async function writeSubmitQueue(record, fileName, fetchImpl = fetch) {
  const { base, headers } = supabaseStorageBase();
  const res = await fetchImpl(`${base}/storage/v1/object/sticker-images/${fileName}`, {
    signal: AbortSignal.timeout(10000),
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", "x-upsert": "false" },
    body: JSON.stringify(record),
  });
  if (res.ok) return { file: fileName, existed: false };
  if (res.status === 409) return { file: fileName, existed: true };
  throw new Error(`submit queue write failed ${res.status}`);
}
export async function readSubmitQueueRecord(fileName, fetchImpl = fetch) {
  const { base, headers } = supabaseStorageBase();
  const res = await fetchImpl(`${base}/storage/v1/object/sticker-images/${fileName}`, {
    signal: AbortSignal.timeout(8000), headers,
  });
  if (!res.ok) return null;
  return res.json().catch(() => null);
}
// Pabbly 上架通知：env 未設跳過；短 timeout、失敗只 log，絕不擋入列流程（比照扭蛋通知）
export async function notifyPabblySubmit(record, fetchImpl = fetch) {
  const url = (process.env.PABBLY_SUBMIT_WEBHOOK_URL || "").trim();
  if (!url) return false;
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        time: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Taipei" }),
        event: "submit_queued",
        zhTitle: record.zhTitle, enTitle: record.enTitle,
        queuedAt: record.queuedAt, priority: record.priority,
        priceTwd: record.priceTwd,
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) { console.error("[submit] pabbly notify failed", res.status); return false; }
    return true;
  } catch (e) {
    console.error("[submit] pabbly notify failed", e?.message || e);
    return false;
  }
}

// ── GPX 路線匯入（健行筆記連結 → 3D 飛行預覽）──
export async function storeGpxImport(name, gpxText, fetchImpl = fetch) {
  const base = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const isJwt = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key.trim());
  const headers = { apikey: key, ...(isJwt ? { Authorization: `Bearer ${key}` } : {}) };
  const path = `gpx-imports/${name}`;
  const up = await fetchImpl(`${base}/storage/v1/object/sticker-images/${path}`, {
    signal: AbortSignal.timeout(15000), method: "POST",
    headers: { ...headers, "Content-Type": "application/gpx+xml", "x-upsert": "true" },
    body: gpxText,
  });
  if (!up.ok) throw new Error(`gpx upload ${up.status}`);
  return signStickerImage(path, fetchImpl);
}
