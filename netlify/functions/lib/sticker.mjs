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

// 場景強制規則：真人照片、照片卡通化人物與 AI 原創卡通人物共用同一套，
// 整組與單張 prompt 都必須帶入（見 generateStickerSheet / generateStickers）。
export const SCENE_RULES = "SCENE RULES (mandatory, identical for real-person photo, photo-cartoonized and original cartoon characters): every sticker background is pure white #FFFFFF only. The selected scene provides only small decorations, light effects, atmosphere and visual accents around the character; the background itself stays empty pure white #FFFFFF, with no complete indoor room, outdoor place, street, forest or any realistic scenery, horizon or walls. The scene never decides the facial expression, body action, pose or gesture; expression, action and emotion come only from the assigned sticker text and the character requirements. Decorations stay around the character and never cover the face, body, gestures or sticker text. Adapt each sticker's scene decorations moderately to its text and emotion without changing the character design. A custom scene may only add surrounding decorations and must keep the pure white #FFFFFF background and the character as the sole subject.";

// ── 風格雙組架構（2026-12-21 洗歌定版）──
// A. 真人照片專屬風格：針對真人照片重新繪製（不是套濾鏡），保留五官辨識。
export const PHOTO_STYLES = {
  photo_korean: { label: "📸 100%真實五官・輕美顏", prompt: "dedicated real-person photo style: photorealistic rendering of the exact same person from the reference photo with 100% faithful real facial features, natural adult proportions, real hair strands and realistic clothing fabric; preserve that exact person's face shape, hairstyle, eyebrows, eye shape and spacing, nose, mouth, lips, ears, cheekbones, chin and jawline exactly as in the reference photo; subtle beauty retouching limited to skin quality only: smoother and more even skin tone, soft healthy glow, gently softened blemishes, redness and dark circles, while keeping natural visible skin texture and pores; the person's identity, facial proportions and appearance stay exactly the same" },
  photo_japanese_q: { label: "📸 日系Q版真人風", prompt: "dedicated real-person photo style: redraw the person from the reference photo in Japanese chibi proportions with a big head and small body, cute rounded rendering, keeping that exact person's recognizable face shape, hairstyle and facial features clearly identifiable" },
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
  // 獨特性：同一情緒類別每組最多 2 張，避免整組都是睡覺/吃喝看起來同一模態；
  // 分類器定義在檔案後段，呼叫時模組已載入完成，可安全引用。
  const picked = [], catCount = {};
  for (const t of pool) {
    if (picked.length >= count) break;
    const cat = classifyMemeText(t);
    if ((catCount[cat] || 0) >= 2) continue;
    catCount[cat] = (catCount[cat] || 0) + 1;
    picked.push(t);
  }
  for (const t of pool) { // 保底：類別上限湊不滿才放寬，仍不重複
    if (picked.length >= count) break;
    if (!picked.includes(t)) picked.push(t);
  }
  return picked;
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
  "The selected dedicated photo style decides the rendering medium and any proportions it explicitly specifies, while the identity anchors above never change. The outfit, facial expression, body action and pose, and the situation, scene atmosphere, props and decorative effects around the person may change; the chosen outfit may replace the clothing in the reference photo. Even a very exaggerated expression only moves the facial muscles; the underlying eyebrows, eyes, nose, mouth, ears, face shape and hairstyle remain that exact person's.";
const CHARACTER_BIBLE = "CRITICAL: the protagonist is EXACTLY what the user subject says and nothing else. If the subject is a small robot, draw a small robot; if a cat, a cat; never substitute a human or any other character. If the protagonist is an animal or creature (dinosaur, cat, dog, otter, ghost, bubble tea), the body must clearly be that creature with its species features (for a dinosaur: dinosaur head, tail, spikes, claws), never a human child with ears. Outfit and accessories are worn BY that creature, they never change its species. Invent one complete consistent design for THAT protagonist (face, hairstyle or fur or metal body, signature accessory, outfit, main colors, proportions) and keep that identity and base outfit identical in every sticker; only the assigned action, expression, framing, props and text design vary. Style changes rendering and mood only, never the species or body plan.";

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
const PRESERVE_KEYS = ["pack", "photos", "garbage", "trash", "batchDel", "batchPack", "recentMemeTexts", "recentPoseIds", "recentCellFingerprints"]; // trash 只為清舊版回收區留存，新刪除一律真刪不進 trash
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
const ANIMAL_SUBJECT_RE = /戲精柴犬|傲嬌喵星人|軟爛水獺|暴走小恐龍|百變小幽靈|珍奶小萌物|厭世打工人|天使惡魔|雙面人|柴犬|喵星人|水獺|恐龍|貓|狗|犬|兔|熊|豬|狐|狼|虎|獅|猴|鼠|鳥|魚|鹿|羊|牛|馬|雞|鴨|鵝|蛇|龍|象|蛙|蝶|蜂|幽靈|珍奶|精靈|翅膀|尾巴|獸|機器人|外星人|殭屍|吸血鬼|狼人|美人魚|蘿莉|正太|animal|dog|cat|shiba|rabbit|bear|fox|wolf|tiger|monkey|ghost|creature|pet|deer|sheep|cow|horse|chicken|duck|snake|dragon|elephant|panda|penguin|owl|frog|butterfly|robot|alien|zombie|vampire|mermaid/i;
// 照片模式換臉/變形字眼：主角片段含這些整段丟棄（連否定詞都不進 prompt，避免種概念）
const IDENTITY_CHANGE_RE = /玩偶|公仔|娃娃|黏土|手辦|模型|Q版|卡通|動漫|漫畫臉|大頭|小女孩|小男孩|小孩|兒童|幼兒|寶寶|變年輕|年輕版|換臉|變臉|金髮|染髮|長髮|短髮|捲髮|禿頭|鬍子|化妝|美顏|濾鏡|瘦臉|大眼|圓臉|尖下巴|整形|換髮型|新髮型|爆炸頭|雙馬尾|馬尾|辮子|平頭|光頭|髮色|變瘦|變胖|瘦身|增肌|變老|老化|墨鏡|太陽眼鏡|眼罩|面具|口罩|帽子|棒球帽|睡帽|節慶帽|女僕|公主|王子|doll|toy|plush|clay|figure|chibi|sculpted|collectible|cartoon|anime|manga|kawaii|big eyes|round face|young girl|young boy|child|baby|mascot|figurine/i;
// 照片模式裝扮對照表：只保留服裝本體，拿掉遮臉遮髮配件（墨鏡/眼罩/眼鏡/帽子），
// 奇幻裝拿掉精靈翅膀等生物元素、保留魔法師騎士造型，避免整段被過濾或蓋過真人臉。
// 2026-12-21 洗歌定版 8 大裝扮；照片安全版只留服裝本體與氛圍，
// 拿掉遮臉遮髮配件（墨鏡/帽子/眼罩/眼鏡）與生物元素（天使惡魔精靈翅膀毛絨），
// 保留本人臉型、髮型與重要五官，只換服裝、表情、動作與情境。
const PHOTO_OUTFIT_PROMPTS = {
  "韓系日常穿搭": "韓系日常穿搭（韓系潮流服飾、針織上衣、寬褲、運動鞋、清新可愛百搭有型的日常造型）",
  "社畜職場求生": "社畜職場求生（西裝襯衫領帶、識別證、咖啡杯、筆電、正經上班族的職場求生穿搭）",
  "軟萌居家療癒": "軟萌居家療癒（舒服睡衣、浴袍、拖鞋、抱枕、毛毯、慵懶撒嬌療癒的居家魅力）",
  "青春學院偶像": "青春學院偶像（青春學院制服、領結、書包、書本、充滿活力的校園人氣角色）",
  "運動元氣明星": "運動元氣明星（帥氣運動服、球衣、球鞋、護腕、熱血活力自信滿滿的運動風格）",
  "奇幻魔法冒險": "奇幻魔法冒險（魔法師長袍、騎士披風、皇冠、魔法棒、充滿想像力的奇幻變身）",
  "街頭潮流玩家": "街頭潮流玩家（嘻哈服飾、Oversize衣服、金項鍊、潮鞋、酷帥有態度的個性魅力）",
  "節慶派對變裝": "節慶派對變裝（新年聖誕萬聖節生日派對節慶服飾、禮物、燈籠、歡樂吸睛的限定造型）",
  // 舊裝扮名稱相容（舊卡/舊狀態）：一律換成新版照片安全裝扮
  "日常潮流裝": "韓系日常穿搭（韓系潮流服飾、針織上衣、寬褲、運動鞋、清新可愛百搭有型的日常造型）",
  "上班職場裝": "社畜職場求生（西裝襯衫領帶、識別證、咖啡杯、筆電、正經上班族的職場求生穿搭）",
  "居家睡衣裝": "軟萌居家療癒（舒服睡衣、浴袍、拖鞋、抱枕、毛毯、慵懶撒嬌療癒的居家魅力）",
  "學院青春裝": "青春學院偶像（青春學院制服、領結、書包、書本、充滿活力的校園人氣角色）",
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
  // 場景共用規則不變，但照片 prompt 零動物字眼鐵則優先：
  // 清新活力系的「蝴蝶」在照片模式只拿掉該裝飾詞，其餘場景裝飾與純白規則全保留，
  // 避免整段場景因一個動物字眼被丟棄（卡通模式照用完整描述）。
  raw = raw.replace(/彩虹、蝴蝶、清新色彩/g, "彩虹、清新色彩");
  for (const [name, safe] of Object.entries(PHOTO_OUTFIT_PROMPTS))
    // 新版展開格式「名稱：描述（配件）」與舊版「名稱（配件）」都整段換安全版
    raw = raw.replace(new RegExp(name + "(?:：[^（]*（[^）]*）|（[^）]*）)", "g"), safe);
  const rest = raw.split(/[，；;。]/)
    .filter((x) => x && !ANIMAL_SUBJECT_RE.test(x) && !IDENTITY_CHANGE_RE.test(x)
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
  [/eyes curved into happy crescents/g, "happy smiling eyes"],
  [/\s*like a child\b/g, ""],
];
function photoSafeExpressionText(t) {
  let out = String(t || "");
  for (const [re, v] of PHOTO_EXPRESSION_FIXES) out = out.replace(re, v);
  return out;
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
  let companion = null;
  if (photoUrl) subject = photoSafeSubject(subject);
  else { const d = defixSubjectAction(subject); subject = d.subject; companion = d.companion; }
  const apiKey = process.env.NEW_API_KEY || process.env.AI_IMAGE_API_KEY;
  if (!apiKey) throw new Error("NEW_API_KEY 未設定");
  const base = (process.env.AI_IMAGE_API_URL || "https://tbnx.plus7.plus").replace(/\/+$/, "").replace(/\/v1$/, "");
  const styleKey = resolveStyleKey(style, !!photoUrl);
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
    `Scenario: ${photoUrl ? photoSafeExpressionText(e.scene) : e.scene}. Emotion: ${e.emotion}. Facial expression: ${photoUrl ? photoSafeExpressionText(e.face) : e.face}. Body action: ${photoUrl ? photoSafeExpressionText(e.body) : e.body}. This action decides the expression, pose and gesture; outfit, scene and companion never override it.` +
      (companion ? ` The companion or prop "${companion}" may appear once as a secondary element; the protagonist stays the only main character.` : ` Exactly one protagonist, no other main character.`),
    `Small decorative effects only: ${photoUrl ? photoSafeExpressionText(e.effect) : e.effect}.`,
    e.text ? `Text: write ONLY "${e.text}" in very large bold round cute Traditional Chinese letters, ${layouts[i][1]}, ${colors[i][1]}, never covering the face. No quote marks, brackets, numbers, captions or any other text. No wrong or garbled characters.` : `No text at all: expression and visual gag alone convey the emotion. No letters, numbers or captions anywhere.`,
    photoUrl
      ? `The person's face shape, hairstyle and key facial features stay recognizable as in the reference photo within the selected dedicated photo style; the outfit, expression, action and situation change freely. Expression is exaggerated and instantly recognizable while the underlying facial features remain that person's. Framing follows the action: close-up or peeking may crop the body, full-body shows the whole body; face, text and key prop always fully inside the frame with safe margins (LINE maximum 370x320). Unless the action already specifies framing, use a varied angle instead of always front-centered.`
      : `Identity and base outfit stay fixed; expression is exaggerated and instantly recognizable. Framing follows the action: close-up or peeking may crop the body, full-body shows the whole body; face, text and key prop always fully inside the frame with safe margins (LINE maximum 370x320). Unless the action already specifies framing, use a varied angle instead of always front-centered.`,
    SCENE_RULES + ` No frame; only the small props the action needs and the decorative effects above.`,
    ...(photoUrl ? [`FINAL REMINDER: this sticker shows the same real human person from the attached reference photo, redrawn in the selected dedicated photo style, with that person's recognizable face shape, hairstyle, eyebrows, eyes, nose, mouth and ears; the outfit, expression, action and situation are new.`] : []),
  ].join(" ");
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };

  // 中轉站各端點支援不一：先用第一張探測可用接法，再並行生成其餘 7 張，
  // 避免每一輪都要重新部署測試。
  const attempts = [
    { name: "images gpt-image-2", run: async (expr, idx) => {
        if (photoUrl) return relayEditImage(base, apiKey, promptFor(expr, idx), "1024x1024", photoUrl, fetchImpl);
        const res = await fetchImpl(`${base}/v1/images/generations`, { method: "POST", headers,
          body: JSON.stringify({ model: "gpt-image-2", prompt: promptFor(expr, idx), size: "1024x1024", n: 1 }) });
        return parseImageResponse(res);
      } },
  ];

  // 2 張直接並行生成（不探測），趕在 Netlify 30 秒時限內存進 Supabase
  // 照片主角只走中轉站 /v1/images/edits 帶照片；非照片走 generations。
  // 失敗拋錯標 failed，不 fallback 其他模型、不默默文字生成。
  console.log(photoUrl ? `[sticker] photo mode: relay edits only style=${styleKey}` : `[sticker] relay gpt-image-2 generations style=${styleKey}`);
  const settled = await Promise.allSettled(picked.map((expr, idx) => attempts[0].run(expr, idx)));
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

export function styleQuickReply(isPhoto = false) {
  return {
    items: Object.entries(isPhoto ? PHOTO_STYLES : CARTOON_STYLES).map(([key, s]) => ({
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
    options: ["韓系日常穿搭", "社畜職場求生", "軟萌居家療癒", "青春學院偶像", "運動元氣明星", "奇幻魔法冒險", "街頭潮流玩家", "節慶派對變裝", "不加裝扮"] },
  { key: "scene", question: "最後選場景氛圍：",
    options: ["心動夢幻系", "搞怪爆擊系", "暖心療癒系", "酷炫潮流系", "清新活力系", "厭世崩潰系", "歡樂慶祝系", "極簡質感系", "純白背景"] },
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
  "厭世打工人": "厭世打工人：一個頂著凌亂頭髮、濃厚黑眼圈與無精打采表情的上班族，穿著隨性的上班服，擅長用死魚眼、無奈嘴角和誇張肢體動作表達職場崩潰、生活無力與內心吐槽",
  "傲嬌喵星人": "傲嬌喵星人：一隻奶油白色、圓臉短耳、帶著微翹嘴角與高傲眼神的貓咪，擁有靈活尾巴與俏皮肉球，外表高冷卻內心黏人，擅長撒嬌、吃醋、裝酷與口是心非",
  "戲精柴犬": "戲精柴犬：一隻橘黃色柴犬，擁有招牌粗眉、圓滾滾臉頰與極度豐富的五官表情，天生愛演又自帶喜劇效果，能從浮誇大笑、震驚崩潰到假哭翻白眼，每個動作都像在演八點檔",
  "軟爛水獺": "軟爛水獺：一隻圓潤咖啡色水獺，擁有慵懶半瞇眼、短短手腳與柔軟肚皮，最愛躺平、放空和抱著小枕頭，面對任何事情都一副隨便啦的佛系態度，擅長用懶散姿勢製造幽默反差",
  "暴走小恐龍": "暴走小恐龍：一隻鮮綠色的小型恐龍，擁有圓鼓鼓的肚子、短短手臂、背部尖刺與小小尖牙，個子不大卻脾氣超大，生氣時張牙舞爪、氣噗噗跺腳，下一秒又能露出無辜可愛的表情",
  "百變小幽靈": "百變小幽靈：一隻乳白色、漂浮水滴狀身體、頭頂兩個小尖角的調皮幽靈，擁有簡單鮮明的豆豆眼與靈活嘴型，能自由變形、拉長、縮成一團或突然爆炸，個性古靈精怪又愛惡作劇",
  "珍奶小萌物": "珍奶小萌物：一杯擁有焦糖奶茶色杯身、黑色珍珠與吸管造型的擬人化珍珠奶茶，杯身帶著圓潤可愛的表情，珍珠能化作靈活的小手小腳，個性熱情貪吃又愛交朋友，充滿台灣飲料文化特色",
  "天使惡魔雙面人": "天使惡魔雙面人：一個左右半身分別呈現純白天使與紅色惡魔造型的雙面角色，一側有小光環與羽翼，另一側有惡魔角與小尾巴，能在善良溫柔與腹黑搗蛋之間瞬間切換，擅長表現內心小劇場與正邪交戰",
};
// 2026-12-21 洗歌定版 8 大裝扮風格（描述原文照用，後接具體服裝配件）
export const OUTFITS = {
  "韓系日常穿搭": "韓系日常穿搭：穿上韓系潮流服飾，打造清新可愛、百搭又有型的日常造型（針織上衣、連帽衣、寬褲牛仔褲、運動鞋、背包耳機）",
  "社畜職場求生": "社畜職場求生：從正經上班族到厭世打工人，用職場穿搭演繹各種爆笑日常（西裝襯衫領帶、識別證眼鏡、咖啡杯筆電）",
  "軟萌居家療癒": "軟萌居家療癒：換上舒服睡衣與毛絨配件，展現慵懶、撒嬌又療癒的居家魅力（睡衣浴袍拖鞋、睡帽抱枕、眼罩毛毯）",
  "青春學院偶像": "青春學院偶像：穿上青春制服與學院配件，變身充滿活力的校園人氣角色（制服百褶裙領結、書包眼鏡、書本耳機）",
  "運動元氣明星": "運動元氣明星：穿上帥氣運動服與球鞋，展現熱血、活力與自信滿滿的運動風格（運動服球衣、球鞋護腕、籃球足球毛巾）",
  "奇幻魔法冒險": "奇幻魔法冒險：化身魔法師、天使、惡魔或騎士，展開充滿想像力的奇幻變身（魔法師長袍、騎士披風、天使惡魔精靈、魔法棒翅膀皇冠）",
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
// 2026-12-21 洗歌定版 8 種場景：只負責人物周圍裝飾/光效/氣氛/視覺點綴，
// 背景一律純白 #FFFFFF（強制規則見 SCENE_RULES）；真人與卡通共用同一組。
export const SCENES = {
  "心動夢幻系": "心動夢幻系：粉嫩愛心、閃亮星光、柔和光暈、漂浮花瓣",
  "搞怪爆擊系": "搞怪爆擊系：漫畫爆炸框、放射速度線、震驚符號、汗滴、問號及驚嘆號",
  "暖心療癒系": "暖心療癒系：溫暖光圈、柔軟雲朵、小花、咖啡杯、溫柔光點",
  "酷炫潮流系": "酷炫潮流系：霓虹描邊、電光、塗鴉筆觸、幾何色塊、潮流圖形",
  "清新活力系": "清新活力系：小草、花朵、陽光、彩虹、蝴蝶、清新色彩",
  "厭世崩潰系": "厭世崩潰系：烏雲、閃電、黑色氣場、碎裂線條、冷汗、灰暗陰影",
  "歡樂慶祝系": "歡樂慶祝系：彩帶、氣球、紙花、金色星星、煙火、亮片",
  "極簡質感系": "極簡質感系：手繪線條、小型符號、簡單光點、低彩度色塊",
  // 舊場景名稱相容（舊卡/舊狀態）：展開成對應新版場景，不再顯示給用戶選
  "夢幻療癒系": "心動夢幻系：粉嫩愛心、閃亮星光、柔和光暈、漂浮花瓣",
  "爆笑漫畫系": "搞怪爆擊系：漫畫爆炸框、放射速度線、震驚符號、汗滴、問號及驚嘆號",
  "溫馨生活系": "暖心療癒系：溫暖光圈、柔軟雲朵、小花、咖啡杯、溫柔光點",
  "霓虹潮流系": "酷炫潮流系：霓虹描邊、電光、塗鴉筆觸、幾何色塊、潮流圖形",
  "自然清新系": "清新活力系：小草、花朵、陽光、彩虹、蝴蝶、清新色彩",
  "厭世戲劇系": "厭世崩潰系：烏雲、閃電、黑色氣場、碎裂線條、冷汗、灰暗陰影",
  "熱鬧節慶系": "歡樂慶祝系：彩帶、氣球、紙花、金色星星、煙火、亮片",
  "極簡留白系": "極簡質感系：手繪線條、小型符號、簡單光點、低彩度色塊",
};
export function buildSubject(data) {
  if (data.scene && SCENES[data.scene]) data = { ...data, scene: SCENES[data.scene] };
  if (data.outfit && OUTFITS[data.outfit]) data = { ...data, outfit: OUTFITS[data.outfit] };
  if (data.subject && PROTAGONISTS[data.subject]) data = { ...data, subject: PROTAGONISTS[data.subject] };
  return [data.subject, data.outfit && data.outfit !== "不加裝扮" ? data.outfit : "",
          data.scene ? `場景裝飾：${data.scene}（背景一律純白 #FFFFFF，場景只做人物周圍的裝飾、光效、氣氛及視覺點綴，不畫完整實景背景；場景不決定人物表情、動作、姿勢或手勢，動作表情情緒由貼圖文字與角色需求決定；裝飾不可遮擋人物臉部、身體、手勢及貼圖文字；每張裝飾依貼圖文字與情緒適度調整但不改變人物設定；自訂場景只能增加周圍裝飾）` : ""]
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
// 442 梗字全分類（classifyMemeText），每類多種動作變體，同組不重複、跨組避近期。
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
  eat: { label: "吃喝", match: /吃|餓|珍奶|咖啡|夜市|美食|甜點|下午茶|宵夜|火鍋|燒烤|壽司|拉麵|雞排|滷肉|牛肉麵|小籠包|蔥油餅|蚵仔煎|芒果冰|鳳梨酥|太陽餅|便當|喝|嘴饞/, actions: [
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
  money: { label: "金錢購物", match: /錢|月底|發薪|吃土|紅包|請客|你請|省到|AA|記帳|省錢|剁手|買|購物|快遞|包裹|下單|出貨|到貨|取貨|退貨|換貨|划算|超值|賺|中獎|抽中|撿到寶|財源|恭喜發財|加薪|薪水/, actions: [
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
  work: { label: "工作", match: /上班|下班|加班|會議|開會|報告|簡報|客戶|老闆|同事|業績|升職|面試|考試|趕工|忙碌|假裝忙|裝忙|摸魚|開工|打卡|星期一|週五|收假/, actions: [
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
  laugh: { label: "大笑", match: /哈哈|笑|好笑|笑死|笑瘋|先笑|強顏歡笑/, actions: [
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
  angry: { label: "生氣警告", match: /生氣|別逼|出手|翻白眼|別鬧|別吵|走開|不理你|警告|哄我|踩雷|避雷/, actions: [
    "stomping one foot with fists clenched, steam puffing from the head, angry pout",
    "arms crossed turning away with a huff, chin up, side profile",
    "pointing a warning finger at the viewer, one eyebrow raised, close-up",
    "pinching the nose and rolling the eyes, annoyed sigh, close-up",
    "holding up a stop hand toward the viewer, serious stern face",
    "cheeks puffed up sulking, hugging knees, waiting to be comforted",
    "turning the back to the viewer, arms crossed, refusing to look",
    "slamming a palm on an invisible table, glaring, anger mark on forehead"] },
  sad: { label: "難過委屈", match: /委屈|崩潰|心累|哭|眼淚|被罵|被打趴|融化|靈魂|救命|不行了|放過我|無奈|傻眼|內心|裝沒事|表面淡定|一言難盡|無話可說/, actions: [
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
  love: { label: "愛心撒嬌", match: /愛你|愛心|想你|想我|抱抱|抱緊|親一個|拜託|黏著|摸摸頭|情人節|夢到你|需要抱抱/, actions: [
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
  hurry: { label: "催促等待", match: /等我|在線等|急|遲到|快到|衝啊|快跑|馬上|快好|請稍候|回覆我|打給我|傳訊息|不回訊息|已讀|催/, actions: [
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
  greet: { label: "問候", match: /早安|午安|好久不見|在幹嘛|吃飯了嗎|睡了嗎|大家|掰掰|出門了|到家了|在路上/, actions: [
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
  celebrate: { label: "慶祝節日", match: /太好了|恭喜|生日|新年|聖誕|母親節|父親節|中秋|端午|萬聖節|鼓掌|撒花|成功|勝利|冠軍|第一名|搞定|完成|完美|穩了|放假|連假|週末|開工大吉|驚喜|禮物/, actions: [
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
  encourage: { label: "加油打氣", match: /加油|沒事了|勇敢|相信|你可以|我陪你|別怕|有我在|靠我|交給我|包在我|小事|輕鬆|沒問題|OK|會好的|一切順利|好運|福氣|平安|心想事成|夢想|振作|明天會更好|慢慢來|沒關係|放鬆|深呼吸|冷靜|先別急|療癒|幸福|快樂|開心|滿足/, actions: [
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
  question: { label: "疑問驚訝", match: /真的假的|哈囉|最好是|有事嗎|真的嗎|騙人|不可能|太扯|認真嗎|不會吧|天啊|喔買尬|好誇張|所以咧|然後呢|重點|長話短說|慢慢說|我聽著|繼續說|說重點/, actions: [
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
  agree: { label: "同意懂了", match: /懂了|懂你|我也是|同感|收到|絕對是|沒錯|就是這樣|原來如此|長知識|學到了|筆記|收藏|分享|傳給|推薦|推推|大推|真心推|評價|口袋名單|私藏|必吃|回購|看到了|收到了嗎|就是它|選這個|完美|剛剛好/, actions: [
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
  decide: { label: "猶豫選擇", match: /下次一定|改天|再考慮|再想想|隨便|都可以|你決定|聽你的|沒意見|不要這個|換一個|再來一次|重來|先這樣|就這樣|算了|隨緣|佛系|差不多了/, actions: [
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
  travel: { label: "旅遊外出", match: /出去玩|說走就走|約起來|旅行|環島|墾丁|花蓮|台南|台中|台北|九份|阿里山|日月潭|太魯閣|澎湖|金門|馬祖|綠島|蘭嶼|海邊|露營|爬山|度假|老街|台灣味|伴手禮|夜市人生|機車|捷運|公車|高鐵|塞車|迷路|等紅燈|找車位|停好了|寄出了|買好了/, actions: [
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
  tech: { label: "手機科技", match: /手機|網路|訊息|貼圖支援|表情包|截圖|低頭族|滑手機|電量|充電|訊號|WiFi|更新|當機|重開機|存檔|備份|錄影|直播|上線|下線|隱身|勿擾|飛航|靜音|震動|鈴聲|追劇|打電動|八卦|吃瓜|看戲|群組/, actions: [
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
  cool: { label: "耍帥可愛", match: /超有料|太強|佩服|大神|高手|學霸|天才|可愛|萌翻|帥翻|美翻|酷斃|潮爆|閃亮|主角光環|氣場|霸氣|新衣服|新髮型|變漂亮|變帥|減肥成功/, actions: [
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
  rest: { label: "耍廢放空", match: /耍廢|躲好|靜靜|不想說話|發呆|腦袋空空|靈魂放假|心在放假|身體在上班|先吃飯|先睡覺/, actions: [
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
  for (const cat of TEXT_ACTION_ORDER) if (TEXT_ACTION_CATEGORIES[cat].match.test(t)) return cat;
  return "generic";
}
// 每張梗字配一個對應動作：同組動作 id 不重複、跨組避開 recent（recentPoseIds），
// 同類多張時輪流用不同變體，變體用完才放寬避近期、絕不與同組重複。
export function pickTextActions(texts, recent = [], random = Math.random) {
  const recentSet = new Set(recent || []);
  const used = new Set();
  return (texts || []).map((text) => {
    const cat = classifyMemeText(text);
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
export async function generateStickerSheet({ style, subject, photoUrl = null, recentTexts = [], onTexts = null, recentPoses = [], onPoses = null, recentFingerprints = [], onFingerprints = null, fetchImpl = fetch }) {
  let companion = null;
  if (photoUrl) subject = photoSafeSubject(subject);
  else { const d = defixSubjectAction(subject); subject = d.subject; companion = d.companion; }
  const apiKey = process.env.NEW_API_KEY || process.env.AI_IMAGE_API_KEY;
  if (!apiKey) throw new Error("NEW_API_KEY 未設定");
  const base = (process.env.AI_IMAGE_API_URL || "https://tbnx.plus7.plus").replace(/\/+$/, "").replace(/\/v1$/, "");
  const styleKey = resolveStyleKey(style, !!photoUrl);
  const s = STYLES[styleKey];
  const sheetTexts = pickMemeTexts(12, recentTexts); onTexts?.(sheetTexts);
  const sheetActions = pickTextActions(sheetTexts, recentPoses); onPoses?.(sheetActions.map((x) => x.id));
  const sheetPoses = pickCellDesigns(sheetActions, recentFingerprints);
  onFingerprints?.(sheetPoses.map((x) => x.fingerprint));
  console.log("[sticker] sheet text-actions", sheetPoses.map((x) => `${x.text}=${x.id}`).join(","));
  console.log("[sticker] sheet cell-designs", sheetPoses.map((x) => x.fingerprint).join(" ; "));
  const cellPlan = sheetPoses.map((x, i) => `Cell ${i + 1}: text "${x.text}"; action: ${photoUrl ? photoSafeExpressionText(x.en) : x.en}; framing: ${x.design.framing[1]}; text design: ${x.design.layout[1]}, ${x.design.color[1]}, ${x.design.textEffect[1]}; deco: ${x.design.deco[1]}`).join(". ");
  const prompt = (photoUrl ? `${PHOTO_BIBLE} ` : "") +
    `LINE sticker sheet, exactly 12 separate stickers in a 4 columns x 3 rows grid on a pure white #FFFFFF background. ` +
    `PROTAGONIST (must be exactly this): ${subject}. ${photoUrl ? "" : CHARACTER_BIBLE + " "}Style: ${s.prompt}. ${photoUrl ? "This dedicated real-person photo style redraws that exact person in every cell; identity anchors in the first paragraph override every style word." : "Style changes rendering and mood only, never the protagonist species or body plan."} ` +
    (photoUrl
      ? `Identity is fixed in every cell: the same real person's recognizable face shape, hairstyle, eyebrows, eyes, nose, mouth, ears and skin tone as the reference photo, rendered consistently in the selected dedicated photo style. The chosen outfit may replace the reference clothing and stays consistent across the set. `
      : `Identity is fixed in every cell: same face outline, eye and mouth style, body proportions, base outfit, accessories, main colors and line style. `) +
    `What varies per cell is only what the plan below assigns: action, facial expression, framing, text position/color/effect, decorative effect and small action props. ` +
    `Exactly one protagonist per cell, never crossing into neighboring cells` +
    (companion ? `; the one exception is the companion or prop "${companion}", which appears in at most 3 cells, each time in a different position (beside, behind, peeking in), secondary to the protagonist, while the other cells show the protagonist alone` : "") +
    `. Peeking and close-up cells may crop the body at the cell edge by design; every other cell keeps the character fully inside its own cell. ` +
    `${SCENE_RULES} No grid lines, no cell borders and no cast shadows; the only extras are one or two small props the assigned action needs plus the assigned deco, and a text bubble, badge, banner or letter shadow only where the assigned text design says so. Outfit and scene elements never decide the expression, pose, gesture or composition. ` +
    `Every cell has exactly its assigned text, in very large bold round cute Traditional Chinese letters that never cover the face, and no other text anywhere: no numbers, captions, scene descriptions or small text, no quote marks around the text. ` +
    `UNIQUE CELL PLAN (mandatory): each action was chosen from the meaning of its cell text, so act that text out like a mime with a huge readable expression; never use a generic standing pose, never swap actions between cells, and no two cells share the same action, framing, text position, text color, letter effect or deco, so neighboring cells look clearly different at a glance. This plan overrides any pose implied by outfit, scene or companion. ${cellPlan}. ` +
    `Texts in cell order, exactly these 12 and nothing else: ${sheetTexts.join(" / ")}. ` +
    `Soft even lighting; ${photoUrl ? "rendering, material and proportions consistent with the selected dedicated photo style in every cell" : "bold clean outlines"}; safe margins in every cell for cropping to LINE sticker size (maximum 370x320); no watermark.` +
    (photoUrl ? ` FINAL REMINDER: all 12 cells show the same real human person from the attached reference photo, redrawn in the selected dedicated photo style, with that person's recognizable face shape, hairstyle, eyebrows, eyes, nose, mouth and ears in every cell; the outfit, expression, action and situation change.` : "");
  if (photoUrl) {
    console.log(`[sticker] photo mode sheet: relay edits only style=${styleKey}`);
    return relayEditImage(base, apiKey, prompt, "1536x1024", photoUrl, fetchImpl);
  }
  console.log(`[sticker] sheet relay gpt-image-2 generations style=${styleKey}`);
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
