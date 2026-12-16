# 阿布吉 LINE 機器人

LINE 官方帳號 `@601utkfi` 的 webhook 專案。部署在 Netlify，接收 LINE 事件並自動回覆。

## 結構

- `netlify/functions/line-webhook.mjs`：webhook 入口，驗證簽章、處理 follow／message／postback 事件
- `netlify/functions/lib/youtube.mjs`：YouTube 資料層（抓頻道首頁「熱門影片」shelf、播放清單）
- `netlify/functions/lib/flex.mjs`：Flex Message Carousel 組裝
- `netlify/functions/lib/coupon.mjs`：Coupon 優惠券共用邏輯（密碼、錢包、輪播卡）
- `netlify/functions/coupon-admin.mjs`：Coupon 管理後台 API
- `supabase/schema.sql`：Supabase 建表 SQL（執行一次）
- `public/admin.html`：Coupon 管理後台頁面
- `config/replies.json`：招呼語、選單文字、影片分類連結、快速選單（改內容只要改這個檔）
- `netlify.toml`：Netlify 部署設定

## 功能

| 輸入 | 回覆 |
|---|---|
| `功能`／`選單`／`menu`／`幫助` | 叫出快速選單 |
| `愛旅行`／`小教室`／`居家改造`／`學料理`／`露營趣` | 對應播放清單 Flex Carousel |
| `熱門影片` | 熱門影片 Flex Carousel |
| `貴賓` | 貴賓謎題（8 位日期數字）→ 專區影片 Carousel |
| `coupon`／`優惠券` 或點「🎟️ coupon」 | 優惠券中心（見下） |

## 🎟️ Coupon 優惠券系統

使用者點 Quick Reply「🎟️ coupon」（或打 `coupon`／`優惠券`）→ 輸入 8 位數入口密碼 →
進入優惠券錢包（Flex Carousel，格式與熱門影片相同）→「查看優惠券」顯示可掃描 QR Code →
「🗑️ 用完刪除」經確認後只從該使用者錢包移除（其他人不受影響，冪等）。

- 資料存 Supabase Postgres，圖片存 Supabase Storage **private** bucket `coupons`；
  後端用 service role key 透過 REST API 存取（零 npm 依賴，不用 supabase-js）。
- 密碼只存 salted SHA-256 hash（`coupon_settings` 表），程式碼與設定檔沒有明文。
- 答錯 5 次鎖定 10 分鐘，每位使用者獨立；等待輸入狀態 10 分鐘過期。
- 已驗證使用者下次點 coupon 直接進錢包；後台改密碼後所有人需重新驗證。
- QR 圖片顯示時由後端產生 signed URL（有效期 1 小時）給 LINE；bucket 不公開、無公開網址。
- 資料表：`coupons`、`coupon_users`（驗證/鎖定/awaiting）、
  `coupon_redemptions`（用完刪除，unique(line_user_id, coupon_id) 冪等）、`coupon_settings`。
  全部開啟 RLS 且不建公開 policy，只有後端 service role 能存取。

### Supabase 設定（部署前做一次）

1. Supabase Dashboard → SQL Editor → 貼上 `supabase/schema.sql` 整份執行（建表 + private bucket）。
   若 bucket 那行失敗，改到 Storage → New bucket，名稱 `coupons`、Public 關閉，手動建立。
2. Supabase Dashboard → Settings → API，取得 Project URL 與 `service_role` key。
3. 在 Netlify 環境變數設定 `SUPABASE_URL` 與 `SUPABASE_SERVICE_ROLE_KEY`（見下），
   **不要把 service role key 貼在聊天或寫進程式碼**，它有完整資料庫權限。

### 管理後台

- 網址：`https://abuji-line-bot.netlify.app/admin.html`
- 登入密碼：環境變數 `ADMIN_PASSWORD`（在 Netlify 後台設定，見下）。
- 上傳流程：登入 → 填名稱／說明／有效期限／使用規則 → 選 QR Code 圖片（JPG/PNG/WebP，5MB 內，有預覽）→ 選類型 → 儲存。
- 類型：
  - **shared 共用券**：所有通過入口密碼的使用者都看得到、可用。適合可重複使用的折扣碼 QR。
  - **unique 獨立券**：只分配給指定 LINE user ID（U 開頭，可在後台使用者清單複製）。
    **momo 一次性 QR Code 務必設 unique**，一張券只給一位使用者，避免同一張被多人掃描核銷。
- 後台可編輯／停用／刪除（軟刪除，保留使用紀錄）優惠券、看統計與使用者清單、修改入口密碼（8 位數字）。

### 注意事項

- 「用完刪除」只是使用者自行標記，**不代表 momo 已核銷**；本系統未串接 momo 核銷平台。
- 同一張一次性 QR 不要設成共用券發給所有人。
- 使用者只能看到自己有權使用的券；postback 動作會先檢查驗證狀態，偽造 postback 無法繞過密碼。

## 環境變數（Netlify 後台設定，不要寫進程式碼）

- `LINE_CHANNEL_SECRET`：LINE Developers Console → channel → Basic settings → Channel secret
- `LINE_CHANNEL_ACCESS_TOKEN`：Messaging API 分頁的 long-lived token（不要重新發行，舊的會失效）
- `ADMIN_PASSWORD`：Coupon 管理後台登入密碼（新增）
- `SUPABASE_URL`：Supabase Project URL（例如 `https://xxxx.supabase.co`）
- `SUPABASE_SERVICE_ROLE_KEY`：Supabase service_role key（後端專用，勿外流）

## 部署步驟

1. 把專案推到 GitHub（repo: `johnyarcher2100/abuji-line-bot`），Netlify 會自動部署（零 npm 依賴）。
2. Netlify 後台 → Site settings → Environment variables 設定上面五個變數後 redeploy。
3. Webhook 網址：`https://abuji-line-bot.netlify.app/.netlify/functions/line-webhook`（已設定，不用改）。
4. LINE Official Account Manager 內建招呼語與自動回應保持關閉，避免與 webhook 重複回覆。

## 修改回覆內容

改 `config/replies.json` 後推到 GitHub，Netlify 會自動重新部署。
影片分類（`exact: false`）用「包含」比對；其他關鍵字與選單關鍵字用「完全比對」；
標了 `flex` 的關鍵字走 Flex Message 路徑。

## 本機測試

```bash
node test/coupon.test.mjs
```

用 mock Supabase REST 測試密碼驗證／鎖定、shared 與 unique 可見性、效期過濾、用完刪除冪等、Storage signed URL，不連真實 Supabase。
