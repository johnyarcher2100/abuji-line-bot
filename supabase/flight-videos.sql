-- 飛行影片分享連結：建立 private bucket（在 Supabase SQL Editor 執行一次）
-- private + 簽名連結：拿到連結的人 30 天內可播，過期失效；不公開列出檔案。
-- 若想要永久連結，改 public=true 並把 flight-upload.mjs 的 sign 改回傳 public URL。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('flight-videos', 'flight-videos', false, 62914560, array['video/mp4','video/webm'])
on conflict (id) do update
  set public = false,
      file_size_limit = 62914560,
      allowed_mime_types = array['video/mp4','video/webm'];
-- 不需另外建 RLS policy：上傳與簽名都由 Netlify function 用 service role 金鑰執行，
-- 瀏覽器只拿到一次性簽名上傳網址與 30 天簽名播放連結。
