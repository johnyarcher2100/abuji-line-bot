# 阿布吉 LINE 機器人

LINE 官方帳號 `@601utkfi` 的 webhook 專案。部署在 Netlify，接收 LINE 事件並自動回覆。

## 結構

- `netlify/functions/line-webhook.mjs`：webhook 入口，驗證簽章、處理 follow／message／postback 事件
- `config/replies.json`：招呼語、關鍵字回覆、預設回覆（改內容只要改這個檔）
- `netlify.toml`：Netlify 部署設定

## 部署步驟

1. 把這個專案推到 GitHub（新建 repo，例如 `abuji-line-bot`）。
2. Netlify 後台 → Add new site → Import an existing project → 選 GitHub repo，部署設定會自動讀 `netlify.toml`。
3. Netlify 後台 → Site settings → Environment variables，新增兩個變數（不要寫進程式碼、不要貼在聊天）：
   - `LINE_CHANNEL_SECRET`：LINE Developers Console → channel → Basic settings → Channel secret
   - `LINE_CHANNEL_ACCESS_TOKEN`：Messaging API 分頁的 long-lived token（和球球連線用的是同一組，不要重新發行，重新發行舊的會失效）
4. 部署完成後，webhook 網址是 `https://<你的站名>.netlify.app/.netlify/functions/line-webhook`。
5. LINE Developers Console → channel → Messaging API 分頁 → Webhook URL 填上一步的網址 → Verify 成功後開啟 Use webhook。
6. LINE Official Account Manager → 回應設定：把內建的招呼語與自動回應關閉，避免和 webhook 重複回覆。

## 修改回覆內容

改 `config/replies.json` 後推到 GitHub，Netlify 會自動重新部署。關鍵字比對是「包含」比對，順序越前面優先。
