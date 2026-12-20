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

export const STYLES = {
  korean: { label: "🥰 韓系療癒", prompt: "Korean healing sticker style, soft pastel colors, round chubby character, warm gentle expression, hand-drawn texture, cozy and comforting" },
  worker: { label: "🤣 厭世社畜", prompt: "tired office worker meme style, dark eye circles, exhausted collapsed expression, overtime burnout humor, self-deprecating everyday complaint energy" },
  meme: { label: "🤪 迷因表情", prompt: "meme reaction sticker style, extremely exaggerated facial expression, soul leaving body, eye rolling, laughing out of control, bold comedic impact" },
  clay: { label: "✨ 立體黏土", prompt: "3D clay figure style, rounded sculpted character, soft studio lighting, delicate handmade clay texture, collectible figure look" },
  animal: { label: "🐱 擬人動物", prompt: "anthropomorphic animal character with human emotions and gestures, cute and expressive, playful daily interaction energy" },
  taiwan: { label: "🔥 台味嘴砲", prompt: "Taiwanese humor sticker style, local slang energy, playful teasing expression, everyday life roast comedy, bold lively colors" },
  doodle: { label: "🖍️ 手繪塗鴉", prompt: "hand-drawn doodle style, casual loose lines, simple shapes, visible sketch strokes, lively expressive face" },
  anime: { label: "🌸 日系Q版", prompt: "Japanese chibi anime style, big sparkling eyes, delicate character design, manga emotion effects, rich varied poses" },
};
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
"太好了！","哈哈哈","笑死","真的假的","是在哈囉","最好是","懂了","收到！","OK的啦！","謝謝你","抱歉啦","等我一下","早安","晚安","加油！","愛你","想你了","抱抱","拜託嘛","委屈","傻眼","崩潰了","心累","躺平了","我只想躺平","吃土吧","躲好躲滿","在線等，急！！","超有料！！","別逼我出手","愛心攻擊","掰掰","太好笑了","我融化了","靈魂出竅","被打趴了","救命啊","不行了","放過我","別鬧了","有事嗎","沒事了","穩了","衝啊","先睡了","餓了","想吃東西","沒錢了","月底了","發薪日","星期一","下班了","放假了","出去玩","在家耍廢","追劇中","打電動","健身去","減肥明天","再吃一口","咖啡續命","珍奶萬歲","夜市走起","下雨了","熱爆了","冷死了","塞車中","遲到了","快到了","迷路了","手機沒電","網路斷了","訊息已讀","不回訊息","已讀亂回","貼圖支援","表情包來了","截圖存證","八卦時間","吃瓜中","看戲中","鼓掌","撒花","恭喜發財","生日快樂","新年快樂","聖誕快樂","情人節快樂","母親節快樂","父親節快樂","中秋快樂","端午快樂","萬聖節快樂","考試加油","面試順利","升職加薪","業績達標","老闆英明","同事救我","會議中","加班中","趕工中","交報告","被罵了","裝沒事","強顏歡笑","表面淡定","內心崩潰","無奈","翻白眼","不想說話","讓我靜靜","別吵我","走開啦","黏著你","不理你了","生氣了","哄我","親一個","晚安好夢","早安呀","午安","吃飯了嗎","睡了嗎","在幹嘛","想我沒","好久不見","約起來","說走就走","下次一定","改天再說","再考慮","我再想想","隨便啦","都可以","你決定","聽你的","我沒意見","真的嗎","騙人的吧","不可能","絕對是","沒錯","就是這樣","原來如此","長知識了","學到了","筆記一下","收藏了","分享給你","傳給朋友","群組熱鬧","大家晚安","大家早安","辛苦了","謝謝大家","感恩","珍惜","幸福","快樂","開心","滿足","療癒","放鬆","深呼吸","慢慢來","沒關係","會好的","一切順利","好運來","福氣滿滿","財源滾滾","平安健康","心想事成","夢想成真","勇敢一點","相信自己","你可以的","我陪你","別怕","有我在","靠我","交給我","包在我身上","小事一樁","輕鬆啦","沒問題","搞定了","完成了","成功了","勝利","冠軍","第一名","太強了","佩服","大神","高手","學霸","天才","可愛爆了","萌翻了","帥翻了","美翻了","酷斃了","潮爆了","閃亮登場","主角光環","氣場全開","霸氣外露","溫柔體貼","暖男","暖女","貼心","細心","用心","真心","誠意滿滿","驚喜","禮物來了","紅包拿來","請客","我請客","下次你請","AA制","記帳中","省錢中","剁手了","買買買","購物車滿了","快遞到了","拆包裹","新衣服","新髮型","變漂亮了","變帥了","減肥成功","運動打卡","跑步去","爬山去","露營去","海邊走起","旅行中","拍照打卡","美食獵人","吃貨日常","甜點時間","下午茶","宵夜時間","火鍋萬歲","燒烤走起","壽司控","拉麵控","雞排加珍奶","滷肉飯","牛肉麵","小籠包","蔥油餅","蚵仔煎","芒果冰","鳳梨酥","太陽餅","伴手禮","台灣味","夜市人生","機車族","捷運人生","公車遲到","高鐵衝刺","台鐵便當","環島中","墾丁度假","花蓮好美","台南美食","台中太陽餅","台北101","九份老街","阿里山日出","日月潭","太魯閣","澎湖花火","金門高粱","馬祖藍眼淚","綠島潛水","蘭嶼飛魚","笑瘋了","我先笑","太扯了","認真嗎","不會吧","天啊","喔買尬","好誇張","冷靜點","深呼吸一下","先別急","慢慢說","我聽著","繼續說","然後呢","所以咧","重點是","說重點","長話短說","一言難盡","無話可說","我也是","同感","懂你","抱緊處理","摸摸頭","不哭不哭","眼淚擦擦","振作起來","明天會更好","先吃飯","先睡覺","先洗澡","出門了","到家了","在路上","等紅燈","找車位","停好了","買好了","寄出了","收到了嗎","看到了","回覆我","打給我","傳訊息","開會勿擾","忙碌中","請稍候","馬上好","快好了","差不多了","完美","剛剛好","就是它","選這個","不要這個","換一個","再來一次","重來","先這樣","就這樣吧","算了啦","隨緣吧","佛系","躺著贏","站著睡","坐著發呆","腦袋空空","靈魂放假","身體在上班","心在放假","週五了","週末愉快","連假來了","收假了","開工大吉","下班衝刺","打卡下班","準時下班","拒絕加班","薪水小偷","摸魚中","假裝忙碌","會議好長","報告好難","簡報救我","客戶來了","老闆來了","快跑","裝忙","低頭族","滑手機","電量告急","充電中","訊號不好","WiFi救我","更新中","當機了","重開機","存檔了嗎","備份一下","截圖了","錄影中","直播中","上線了","下線了","隱身中","勿擾模式","飛航模式","靜音中","震動中","鈴聲大作","鬧鐘響了","賴床中","起不來","再睡五分鐘","夢醒了","做夢中","夢到你","好夢","惡夢退散","睡飽了","精神百倍","電力滿格","需要咖啡","需要珍奶","需要宵夜","需要抱抱","需要放假","需要加薪","需要好運","好運連連","抽中了","中獎了","撿到寶","賺到了","省到了","划算","超值","必買","已下單","出貨了","到貨了","取貨去","退貨中","換貨中","評價五星","推薦給你","私藏名單","口袋名單","必吃清單","踩雷了","避雷","推推","大推","真心推","回購中",
];
// 梗話抽選鐵則：Fisher-Yates 洗牌（不用 sort 隨機，分布偏）、同組不重複、
// 跨組避開近期用過（recent 由呼叫端從 sticker_state.data.recentMemeTexts 傳入並存回）。
// prompt 不准寫固定範例字讓模型照抄（舊版 12 個範例字每組都出現=重複主因）。
export function pickMemeTexts(count = 12, recent = [], random = Math.random) {
  const recentSet = new Set(recent || []);
  const fresh = MEME_TEXTS.filter((t) => !recentSet.has(t));
  const pool = [...(fresh.length >= count ? fresh : MEME_TEXTS)];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}
// 單張模式每次從情境池抽不同組合，不要永遠只出池裡前兩張。
export function pickStickerExpressions(count = STICKERS_PER_SET, random = Math.random) {
  const pool = [...EXPRESSIONS];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const texts = pickMemeTexts(count, [], random);
  return pool.slice(0, count).map((e, i) => e.text && random() < 0.75
    ? { ...e, text: texts[i] } : e);
}
// 主角範例只示範「固定設定」的方法，不是把每個主角都套成同一個女孩；
// 畫風跟著用戶選的風格走（可愛風才是 3D chibi，動漫/像素/簡約各走各的），
// 不要在這裡再強制 3D，否則會跟用戶選的風格互相打架。
// 照片 prompt 只用正向描述、絕不出現任何動物字眼：否定詞（never animal/dog/cat…）
// 會把動物概念種進模型（negation priming），2026-12-20 實測照片仍生出動物即與此有關。
const PHOTO_BIBLE = "CRITICAL PHOTO IDENTITY: the protagonist in every sticker is the real human person in the attached reference photo, and only that person. " +
  "Preserve their face faithfully and realistically: same face shape, eyes, nose, mouth, hairstyle, age impression and skin tone, clearly recognizable as that exact person. " +
  "The character has a human head with human hair, a human body, human arms and hands, and wears human clothing. " +
  "Only the body proportions, outfit, pose, expression and sticker rendering follow the selected style; the human face stays faithful to the reference photo.";
const CHARACTER_BIBLE = "CRITICAL: the protagonist is EXACTLY what the user subject says and nothing else. If the subject is a small robot, draw a small robot; if a cat, a cat; never substitute a human or any other character. If the protagonist is an animal or creature (dinosaur, cat, dog, otter, ghost, bubble tea), the body must clearly be that creature with its species features (for a dinosaur: dinosaur head, tail, spikes, claws), never a human child with ears. Outfit and accessories are worn BY that creature, they never change its species. Invent one complete consistent design for THAT protagonist (face, hairstyle or fur or metal body, signature accessory, outfit, main colors, proportions) and keep it identical in every sticker. Rendered in the selected style.";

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
const PRESERVE_KEYS = ["pack", "photos", "garbage", "trash", "batchDel", "batchPack", "recentMemeTexts"]; // trash 只為清舊版回收區留存，新刪除一律真刪不進 trash
export async function setState(db, userId, step, data = {}, prevOpt = undefined) {
  const trashReplace = data?.__trashReplace === true;
  data = { ...data }; delete data.__trashReplace;
  const missing = PRESERVE_KEYS.some((k) => !(k in data));
  if (missing || (Array.isArray(data.trash) && !trashReplace)) {
    // trash 聯集要看 DB 最新值，不能用呼叫端可能過期的 prevOpt，否則併發刪除仍會互相洗掉
    const prev = (Array.isArray(data.trash) && !trashReplace)
      ? await getState(db, userId).catch(() => prevOpt ?? null)
      : (prevOpt !== undefined ? prevOpt : await getState(db, userId).catch(() => null));
    const prevPack = prev?.data?.pack || (prev?.step === "pack" ? prev.data : null);
    if (prevPack && !data.pack) data = { ...data, pack: prevPack };
    for (const k of PRESERVE_KEYS) {
      if (k === "pack") continue;
      if (!(k in data) && prev?.data?.[k] !== undefined) data = { ...data, [k]: prev.data[k] };
    }
    if (Array.isArray(data.trash) && !trashReplace && Array.isArray(prev?.data?.trash)) {
      const have = new Set(data.trash.map((t) => t.path));
      const extra = prev.data.trash.filter((t) => !have.has(t.path));
      if (extra.length) data = { ...data, trash: [...extra, ...data.trash] };
    }
  }
  await db.upsert("sticker_state",
    { line_user_id: userId, step, data, updated_at: new Date().toISOString() },
    "line_user_id");
}
export async function clearState(db, userId, prevOpt = undefined) {
  const prev = prevOpt !== undefined ? prevOpt : await getState(db, userId).catch(() => null);
  const prevPack = prev?.data?.pack || (prev?.step === "pack" ? prev.data : null);
  const kept = {};
  for (const k of PRESERVE_KEYS) if (k !== "pack" && prev?.data?.[k] !== undefined) kept[k] = prev.data[k];
  await db.upsert("sticker_state",
    { line_user_id: userId, step: null, data: { ...(prevPack ? { pack: prevPack } : {}), ...kept },
      updated_at: new Date().toISOString() },
    "line_user_id");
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
const ANIMAL_SUBJECT_RE = /戲精柴犬|傲嬌喵星人|軟爛水獺|暴走小恐龍|百變小幽靈|珍奶小萌物|柴犬|喵星人|水獺|恐龍|貓|狗|犬|兔|熊|豬|狐|狼|虎|獅|猴|鼠|鳥|魚|幽靈|珍奶|精靈|翅膀|尾巴|獸|animal|dog|cat|shiba|rabbit|bear|fox|wolf|tiger|monkey|ghost|creature|pet/i;
export function photoSafeSubject(subject) {
  // 照片模式一律以固定真人主角開頭；其餘片段（裝扮/場景）逐段過濾，
  // 含任何動物/生物字眼的片段整段丟棄，不讓它進 prompt。
  const rest = String(subject || "").split("，")
    .filter((x) => x && !ANIMAL_SUBJECT_RE.test(x) && !/照片|真人主角|參考照片/.test(x));
  return ["照片裡的真人主角（照參考照片的長相、髮型固定設計）", ...rest].join("，");
}
function photoSafeStylePrompt(styleKey, prompt) {
  return styleKey === "animal"
    ? "cute expressive sticker style with human emotions and gestures, playful daily interaction energy (the protagonist stays the human person in the reference photo)"
    : prompt;
}
async function relayEditImage(base, apiKey, prompt, size, photoUrl, fetchImpl) {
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
  form.append("model", "gpt-image-2");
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

export async function generateStickers({ style, subject, photoUrl = null, fetchImpl = fetch }) {
  if (photoUrl) subject = photoSafeSubject(subject);
  const apiKey = process.env.NEW_API_KEY || process.env.AI_IMAGE_API_KEY;
  if (!apiKey) throw new Error("NEW_API_KEY 未設定");
  const base = (process.env.AI_IMAGE_API_URL || "https://tbnx.plus7.plus").replace(/\/+$/, "").replace(/\/v1$/, "");
  const s = STYLES[style] || STYLES.korean;
  const promptFor = (e) => [
    `Create one LINE sticker with strong emotional expression, humorous and instantly readable at small size.`,
    photoUrl ? PHOTO_BIBLE : CHARACTER_BIBLE,
    `PROTAGONIST (must be exactly this): ${subject}. Style: ${photoUrl ? photoSafeStylePrompt(style, s.prompt) : s.prompt}. Rich expressive character design.`,
    `Funny everyday scenario: ${e.scene}. Emotion: ${e.emotion}. Facial expression: ${e.face}. Body action: ${e.body}. The pose must clearly convey the emotion; never reuse the same pose.`,
    `Special effects: ${e.effect}.`,
    e.text ? `Sticker text: write ONLY the short Taiwan Traditional Chinese text: ${e.text} in VERY LARGE bold round cute font (at least 15% of image height), in a varied playful layout that fits the scene: choose per sticker among text above the head, vertical text on the left or right side, horizontal text at the bottom, diagonal tilted text, text curved around the character, or inside a cute speech bubble; vary text color to match the emotion (red for excitement, pink for love, gray-blue for sadness). Never use the same fixed position every time. Do not draw quote marks or brackets around the text. Absolutely no other text: no numbers, no scene descriptions, no captions, no small text anywhere. No wrong or garbled characters.` : `No text at all in this sticker: the exaggerated expression and visual gag alone must convey the emotion. Absolutely no letters, numbers or captions anywhere.`,
    `Rules: exactly one character, no other people, never change hairstyle, face shape, outfit or hat, exaggerated easily-recognizable expression, full character visible, never crop head, hands, feet or important props, character and text fully inside the frame.`,
    `Background: plain pure white background only (will be made transparent later), no scenery, no frame.`,
    `Camera: choose a varied angle and framing (close-up, full-body, side view, top-down, low-angle, peeking from edge) fitting the scenario, not always front centered. Composition: character occupies about 70% of the square canvas, generous padding, designed for LINE sticker maximum 370x320 with safe margins, expression clear at small size.`,
  ].join(" ");
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };

  // 中轉站各端點支援不一：先用第一張探測可用接法，再並行生成其餘 7 張，
  // 避免每一輪都要重新部署測試。
  const attempts = [
    { name: "images gpt-image-2", run: async (expr) => {
        if (photoUrl) return relayEditImage(base, apiKey, promptFor(expr), "1024x1024", photoUrl, fetchImpl);
        const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST", headers,
          body: JSON.stringify({ model: "gpt-image-2", prompt: promptFor(expr), size: "1024x1024", n: 1 }) });
        return parseImageResponse(res);
      } },
  ];

  // 2 張直接並行生成（不探測），趕在 Netlify 30 秒時限內存進 Supabase
  // 情境每次隨機抽 2 個不同梗。
  const picked = pickStickerExpressions();
  // 照片主角只走中轉站 /v1/images/edits 帶照片；非照片走 generations。
  // 失敗拋錯標 failed，不 fallback 其他模型、不默默文字生成。
  console.log(photoUrl ? "[sticker] photo mode: relay edits only" : "[sticker] relay gpt-image-2 generations");
  const settled = await Promise.allSettled(picked.map((expr) => attempts[0].run(expr)));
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
export async function storeStickerImage(url, path, raw = false, fetchImpl = fetch) {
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
  if (!raw) buf = await toLineStickerSpec(buf);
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

export function styleQuickReply() {
  return {
    items: Object.entries(STYLES).map(([key, s]) => ({
      type: "action",
      action: { type: "postback", label: s.label, data: `sticker:style:${key}`, displayText: s.label },
    })),
  };
}

// ── 引導式選擇（少打字）：主角 → 裝扮 → 場景 ──
export const GUIDED_STEPS = [
  { key: "subject", question: "選一個主角（也可以自己打字輸入）：",
    options: ["📸 用照片當主角", "厭世打工人", "傲嬌喵星人", "戲精柴犬", "軟爛水獺", "暴走小恐龍", "百變小幽靈", "珍奶小萌物", "天使惡魔雙面人"] },
  { key: "outfit", question: "選裝扮風格：",
    options: ["日常潮流裝", "上班職場裝", "居家睡衣裝", "學院青春裝", "運動活力裝", "奇幻變身裝", "潮流街頭裝", "節慶限定裝", "不加裝扮"] },
  { key: "scene", question: "最後選場景氛圍：",
    options: ["夢幻療癒系", "爆笑漫畫系", "溫馨生活系", "霓虹潮流系", "自然清新系", "厭世戲劇系", "熱鬧節慶系", "極簡留白系", "純白背景"] },
];
export function guidedQuickReply(stepIdx) {
  const step = GUIDED_STEPS[stepIdx];
  return { items: [
    ...step.options.map((o) => ({ type: "action", action: {
      type: "postback", label: o.slice(0, 20),
      data: `sticker:pick:${stepIdx}:${encodeURIComponent(o)}`, displayText: o } })),
    { type: "action", action: { type: "postback", label: "✏️ 自己輸入",
      data: `sticker:custom:${stepIdx}`, displayText: "自己輸入" } },
  ]};
}
export const PROTAGONISTS = {
  "厭世打工人": "厭世打工人（黑眼圈、疲憊社畜、生活共鳴）",
  "傲嬌喵星人": "傲嬌喵星人（可愛貓咪、撒嬌又傲嬌）",
  "戲精柴犬": "戲精柴犬（誇張表情、戲很多的柴犬）",
  "軟爛水獺": "軟爛水獺（躺平幽默、軟爛放鬆）",
  "暴走小恐龍": "暴走小恐龍（搞笑反差、暴走可愛）",
  "百變小幽靈": "百變小幽靈（創意變形、百變造型）",
  "珍奶小萌物": "珍奶小萌物（台灣珍珠奶茶擬人、台灣特色）",
  "天使惡魔雙面人": "天使惡魔雙面人（一半天使一半惡魔、人際吐槽）",
};
export const OUTFITS = {
  "日常潮流裝": "日常潮流裝（連帽衣、T恤、牛仔褲、運動鞋、棒球帽、背包耳機）",
  "上班職場裝": "上班職場裝（西裝襯衫領帶、識別證眼鏡、咖啡杯筆電）",
  "居家睡衣裝": "居家睡衣裝（睡衣浴袍拖鞋、睡帽抱枕、眼罩毛毯）",
  "學院青春裝": "學院青春裝（制服百褶裙領結、書包眼鏡、書本耳機）",
  "運動活力裝": "運動活力裝（運動服球衣、球鞋護腕、籃球足球毛巾）",
  "奇幻變身裝": "奇幻變身裝（魔法師騎士天使惡魔精靈、魔法棒翅膀皇冠）",
  "潮流街頭裝": "潮流街頭裝（Oversize衣服、墨鏡金項鍊、帽子潮鞋）",
  "節慶限定裝": "節慶限定裝（新年聖誕萬聖節情人節生日、節慶帽禮物燈籠）",
};
export const SCENES = {
  "夢幻療癒系": "夢幻療癒氛圍（粉彩柔光愛心、雲朵星星花瓣、溫暖幸福浪漫）",
  "爆笑漫畫系": "爆笑漫畫氛圍（速度線爆炸特效、震驚符號汗滴、震撼崩潰誇張）",
  "溫馨生活系": "溫馨生活氛圍（客廳臥室咖啡廳、暖黃燈光窗景、舒服放鬆日常）",
  "霓虹潮流系": "霓虹潮流氛圍（霓虹燈漸層光、都市夜景、酷炫神秘個性）",
  "自然清新系": "自然清新氛圍（森林草地花朵、陽光微風落葉、清新愉快平靜）",
  "厭世戲劇系": "厭世戲劇氛圍（烏雲雷電暴雨、黑色陰影戲劇光、絕望無奈悲傷）",
  "熱鬧節慶系": "熱鬧節慶氛圍（煙火彩帶氣球、新年生日聖誕裝飾、歡樂慶祝祝福）",
  "極簡留白系": "極簡留白氛圍（乾淨留白簡單線條、小型符號局部點綴、清楚俐落直接）",
};
export function buildSubject(data) {
  if (data.scene && SCENES[data.scene]) data = { ...data, scene: SCENES[data.scene] };
  if (data.outfit && OUTFITS[data.outfit]) data = { ...data, outfit: OUTFITS[data.outfit] };
  if (data.subject && PROTAGONISTS[data.subject]) data = { ...data, subject: PROTAGONISTS[data.subject] };
  return [data.subject, data.outfit && data.outfit !== "不加裝扮" ? data.outfit : "",
          data.scene && data.scene !== "純白背景" ? `場景氛圍元素：${data.scene}（只做角色周圍的裝飾特效與小道具，背景仍是純白，不要整張場景背景、不要地平線或房間牆面，否則去背會失敗）` : ""]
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

function isNearWhite(data, i) {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  return Math.min(r, g, b) > 238 && Math.max(r, g, b) - Math.min(r, g, b) < 14;
}

// 只移除與圖片邊緣連通的近白色背景；角色內部的白色保留。
function removeConnectedWhiteBackground(data, width, height) {
  const seen = new Uint8Array(width * height);
  const stack = [];
  const push = (x, y) => {
    const p = y * width + x;
    if (!seen[p] && isNearWhite(data, p * 4)) { seen[p] = 1; stack.push(p); }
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

export async function toLineStickerSpec(buf) {
  try {
    const sharp = (await import("sharp")).default;
    // 先縮到上限內再做像素處理，控制 flood fill 成本
    const { data, info } = await sharp(buf)
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    removeConnectedWhiteBackground(data, info.width, info.height);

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

    // 角色本體縮進「370×320 扣掉邊距與描邊」的範圍
    const fitW = 370 - 2 * (MARGIN + OUTLINE);
    const fitH = 320 - 2 * (MARGIN + OUTLINE);
    const { data: cData, info: cInfo } = await sharp(cropped)
      .resize(fitW, fitH, { fit: "inside" })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });

    // 補白色描邊：先把角色放進留了描邊空間的畫布再膨脹，
    // 不然角色貼著裁切邊緣時描邊會被畫布切掉。膨脹遮罩畫白，角色疊在上面。
    const pad = OUTLINE;
    const pW = cInfo.width + 2 * pad, pH = cInfo.height + 2 * pad;
    const padded = Buffer.alloc(pW * pH * 4, 0);
    for (let y = 0; y < cInfo.height; y++) {
      cData.copy(padded, ((y + pad) * pW + pad) * 4,
        y * cInfo.width * 4, (y + 1) * cInfo.width * 4);
    }
    const mask = dilateAlpha(padded, pW, pH, OUTLINE);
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

// ── 一組 12 張：生成一張 4×3 素材圖再裁切 ──
export const SET_EXPRESSIONS = ["開心笑","大笑","比讚OK","謝謝鞠躬","驚訝","想睡","加油歡呼","愛心眼","哭哭","生氣","害羞","揮手掰掰"];
export async function generateStickerSheet({ style, subject, photoUrl = null, recentTexts = [], onTexts = null, fetchImpl = fetch }) {
  if (photoUrl) subject = photoSafeSubject(subject);
  const apiKey = process.env.NEW_API_KEY || process.env.AI_IMAGE_API_KEY;
  if (!apiKey) throw new Error("NEW_API_KEY 未設定");
  const base = (process.env.AI_IMAGE_API_URL || "https://tbnx.plus7.plus").replace(/\/+$/, "").replace(/\/v1$/, "");
  const s = STYLES[style] || STYLES.korean;
  const sheetTexts = pickMemeTexts(12, recentTexts); onTexts?.(sheetTexts);
  const prompt = (photoUrl ? `${PHOTO_BIBLE} ` : "") +
    `LINE sticker sheet, exactly 12 separate stickers in a 4 columns x 3 rows grid on a pure white background. ` +
    `PROTAGONIST (must be exactly this): ${subject}. ${photoUrl ? "" : CHARACTER_BIBLE} Subject again: ${subject}. Style: ${photoUrl ? photoSafeStylePrompt(style, s.prompt) : s.prompt}. Rich expressive character design. ` +
    `Keep the exact same character identity in every cell: identical face outline, eyes, mouth style, body proportions, clothing, accessories, main colors and line style. Change only the facial expression and body pose per cell. ` +
    `Each cell contains exactly one complete character, centered, with generous white space around it, never touching neighboring cells, never cropped. ` +
    `No grid lines, no borders, no shadows, no background scenery, no extra characters, no merged characters. ` +
    `Design like a best-selling LINE sticker set: emotional resonance (this is so me), chat practicality, humor and contrast, relationship warmth, huge readable expressions, short text only, one consistent character with varied poses/props/framing, and memorable signature gags. Mix strong and mild emotions, positive and negative. Not every cell has text. The 12 cells are funny everyday chat scenarios with meme energy. Each cell: exaggerated expression, different body pose, a simple prop, matching effects, and ONLY the short text in VERY LARGE bold round cute font, with the text layout VARIED in every cell like a professional sticker set: mix vertical text on the left, vertical text on the right, horizontal text on top, horizontal text at the bottom, diagonal tilted text, text curved around the character, and speech-bubble text; vary text size and color per cell to match the emotion. No two neighboring cells should place text the same way. NEVER draw any numbers, scene descriptions, captions or small text. Vary the camera angle and framing in every cell so they do not all look the same: mix close-up face shots, full-body shots, side views, top-down views, low-angle views, character peeking from an edge, character lying down, back view turning around. Cells in reading order (pose only): celebrating with jump; hiding under blanket lying flat; hugging knees staring at phone close-up; starry eyes double thumbs up low angle; winking OK hand sign close to camera; sitting on ground holding bowl of dirt top-down; peeking from under blanket edge; holding notebook nodding side view; laughing with tears holding belly; pinching nose rolling eyes close-up; throwing hearts and flowers; waving goodbye walking away back view. Write EXACTLY these 12 texts in order, one per cell, and no other text anywhere: ${sheetTexts.join(" / ")}. ` +
    `Composition: each character centered in its cell, full body visible, no cropping, occupying about 70% of the cell with generous padding. Lighting: soft even lighting, no shadows outside the character. Details: bold clean outlines, highly detailed, professional quality, consistent character size in all cells, suitable for cropping each cell to LINE sticker size (maximum 370x320). Constraints: no text other than the specified sticker text in each cell, no watermark, humorous and useful for everyday chat.` +
    (photoUrl ? ` FINAL REMINDER: all 12 cells show the same real human person from the attached reference photo, with that person's human face, hair and clothing in every cell.` : "");
  if (photoUrl) {
    console.log("[sticker] photo mode sheet: relay edits only");
    return relayEditImage(base, apiKey, prompt, "1536x1024", photoUrl, fetchImpl);
  }
  console.log("[sticker] sheet relay gpt-image-2 generations");
  const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: "gpt-image-2", prompt, size: "1536x1024", n: 1 }) });
  return parseImageResponse(res);
}

// 把素材圖裁成 12 張並逐張處理成 LINE 規格，回傳 Buffer 陣列
export async function sliceStickerSheet(sheetUrl, fetchImpl = fetch) {
  let buf;
  if (sheetUrl.startsWith("data:")) buf = Buffer.from(sheetUrl.split(",")[1], "base64");
  else { const r = await fetchImpl(sheetUrl); buf = Buffer.from(await r.arrayBuffer()); }
  const sharp = (await import("sharp")).default;
  const meta = await sharp(buf).metadata();
  const cw = Math.floor(meta.width / 4), ch = Math.floor(meta.height / 3);
  const out = [];
  for (let row = 0; row < 3; row++) for (let col = 0; col < 4; col++) {
    const cell = await sharp(buf).extract({ left: col * cw, top: row * ch, width: cw, height: ch }).png().toBuffer();
    out.push(await toLineStickerSpec(cell));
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
export async function buildPackZip(userId, selected, mainPath, tabPath) {
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const dl = async (p) => Buffer.from(await (await fetch(
    `${base}/storage/v1/object/sticker-images/${p}`,
    { headers, signal: AbortSignal.timeout(15000) })).arrayBuffer());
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
  const signed = (await sign.json()).signedURL;
  return signed ? `${base}/storage/v1${signed}` : null;
}
