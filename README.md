# 阿布吉 LINE 機器人

LINE 官方帳號 `@601utkfi` 的 webhook 專案。部署在 Netlify，接收 LINE 事件並自動回覆。

## 結構

- `netlify/functions/line-webhook.mjs`：webhook 入口，驗證簽章、處理 follow／message／postback 事件
- `config/replies.json`：招呼語、選單文字、影片分類連結、快速選單（改內容只要改這個檔）
- `netlify.toml`：Netlify 部署設定

## 功能

| 輸入 | 回覆 |
|---|---|
| 任何文字 | 依關鍵字比對回覆（影片分類連結） |
| `功能`／`選單`／`menu`／`幫助` | 叫出快速選單 |
| `愛旅行`／`小教室`／`居家改造`／`學料理`／`露營趣`／`熱門影片` | 對應的 YouTube 播放清單連結 |

快速選單按鈕直接開 YouTube 播放清單，連結與 LINE 圖文選單一致。

## 部署步驟

1. 把這個專案推到 GitHub（repo: `johnyarcher2100/abuji-line-bot`）。
2. Netlify 後台 → Add new site → Import an existing project → 選 GitHub repo，部署設定會自動讀 `netlify.toml`。
3. Netlify 後台 → Site settings → Environment variables（不要寫進程式碼、不要貼在聊天）：
   - `LINE_CHANNEL_SECRET`：LINE Developers Console → channel → Basic settings → Channel secret
   - `LINE_CHANNEL_ACCESS_TOKEN`：Messaging API 分頁的 long-lived token（不要重新發行，舊的會失效）
4. 部署完成後，webhook 網址是 `https://abuji-line-bot.netlify.app/.netlify/functions/line-webhook`。
5. LINE Developers Console → channel → Messaging API 分頁 → Webhook URL 填上一步的網址 → Verify 成功後開啟 Use webhook。
6. LINE Official Account Manager → 回應設定：把內建的招呼語與自動回應關閉，避免和 webhook 重複回覆。

## 修改回覆內容

改 `config/replies.json` 後推到 GitHub，Netlify 會自動重新部署。

關鍵字比對規則：

- 影片分類（`exact: false`）用「包含」比對 — 打「我想看愛旅行」也會命中
- 其他關鍵字用「完全比對」 — 避免整句話誤觸
- 選單關鍵字（功能／選單／menu／幫助）用「完全比對」

## 圖文選單

LINE 圖文選單（rich menu）目前設定為 `richmenu-6172d617ce28b41fb40d0f384d03e8ce`，名稱「阿布吉主選單 v2」，
2×3 共 6 格，連結跟 `config/replies.json` 的影片分類相同。要改圖文選單在 LINE Developers Console 操作。
