-- 阿布吉全域修正 SQL（2026-12-26 規格預設包）
-- 在 Supabase SQL Editor 整段貼上執行；全部 idempotent，可重複執行。
-- 只建表/補欄位/補索引，不刪任何既有資料。

-- ============================================================
-- 1) 全域 webhook 事件去重表
--    LINE webhook 重送時，同一 webhookEventId 只能處理一次。
--    後端用法（先佔位、成功才處理副作用）：
--      insert into public.webhook_events (event_id) values ($1)
--      on conflict (event_id) do nothing returning event_id;
--      -- 有回傳列 = 第一次，繼續處理；無回傳 = 重送，直接回 200 跳過。
--    保守預設：保留 30 天即可（待洗歌定規格），清理見檔尾維護段。
-- ============================================================
create table if not exists public.webhook_events (
  event_id text primary key,
  created_at timestamptz not null default now()
);
create index if not exists webhook_events_created_idx
  on public.webhook_events (created_at);
alter table public.webhook_events enable row level security;
-- 不給公開 policy：只有後端 service role 能存取（與其他表一致）。

-- ============================================================
-- 2) 扭蛋捐贈來源判定欄位
--    原本靠 sticker_sets.prompt 文字猜真人照片組；補上明確欄位後，
--    捐贈當下把判定結果寫入，之後抽獎/清理直接看欄位、不再猜 prompt。
--    source_kind: 'ok' = 可捐、'photo' = 真人照片組（禁止捐/應下架）、
--                 'unknown' = 查不到來源（保守不可捐）、null = 舊資料未判定。
-- ============================================================
alter table if exists public.gacha_prizes
  add column if not exists source_kind text;
alter table if exists public.gacha_prizes
  add column if not exists source_checked_at timestamptz;
do $$
begin
  alter table public.gacha_prizes
    add constraint gacha_prizes_source_kind_check
    check (source_kind is null or source_kind in ('ok','photo','unknown'));
exception
  when duplicate_object then null;  -- 已存在就跳過（可重跑）
  when undefined_table then null;   -- 尚未跑 gacha.sql 時不擋整段
end $$;
-- 快速找出「已判定真人、還在獎品池」的待下架獎品
do $$
begin
  create index if not exists gacha_prizes_photo_available_idx
    on public.gacha_prizes (status)
    where source_kind = 'photo' and status = 'available';
exception
  when undefined_table then null;   -- 尚未跑 gacha.sql 時不擋整段
  when undefined_column then null;
end $$;

-- ============================================================
-- 3) coupon 計次 / 鎖定欄位（若舊 schema 缺欄位才補，已有則跳過）
--    對應 lib/coupon.mjs：fail_count 密碼失敗計次（5 次鎖 10 分鐘）、
--    locked_until 鎖定到期、awaiting_until 等待輸入密碼到期、
--    verified_at / password_version 驗證狀態、last_seen_at 最後出現。
-- ============================================================
alter table if exists public.coupon_users
  add column if not exists fail_count int not null default 0;
alter table if exists public.coupon_users
  add column if not exists locked_until timestamptz;
alter table if exists public.coupon_users
  add column if not exists awaiting_until timestamptz;
alter table if exists public.coupon_users
  add column if not exists verified_at timestamptz;
alter table if exists public.coupon_users
  add column if not exists password_version int;
alter table if exists public.coupon_users
  add column if not exists last_seen_at timestamptz;

-- ============================================================
-- 4) flight-videos bucket + 一次性上傳 token 記錄 + lifecycle 說明
--    bucket 定義與 supabase/flight-videos.sql 相同（private、60MB、mp4/webm），
--    重跑只是校正設定，不會動到既有影片。
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('flight-videos', 'flight-videos', false, 62914560, array['video/mp4','video/webm'])
on conflict (id) do update
  set public = false,
      file_size_limit = 62914560,
      allowed_mime_types = array['video/mp4','video/webm'];

-- 一次性上傳 token 的伺服器端記錄（配合 flight-upload 後端）：
-- 後端發 token 時寫入 token_id（只存雜湊後的 id，不存明文 token/secret），
-- prepare/sign 驗證成功即填 used_at 作廢；expires_at 過期視同無效。
create table if not exists public.flight_upload_tokens (
  token_id text primary key,
  path text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists flight_upload_tokens_expires_idx
  on public.flight_upload_tokens (expires_at);
alter table public.flight_upload_tokens enable row level security;
-- 不給公開 policy：只有後端 service role 能存取。

-- lifecycle 清理說明（保守預設，待洗歌定規格）：
--   * 播放簽名連結 30 天有效，但影片物件本身不會自動刪除，會一直佔 Storage。
--   * 建議保留期 = 連結效期 + 7 天緩衝 = 37 天，之後刪除物件。
--   * 刪除必須走 Storage API（service role），不要直接 delete storage.objects
--     的列——那只刪 metadata、底層檔案還在。做法：排程（pg_cron 呼叫
--     Netlify function，或 Netlify scheduled function）先用下面查詢列出
--     過期物件，再逐一呼叫 Storage remove API。
--   * 查過期物件（唯讀，可先跑這段看有多少）：
--       select name, created_at from storage.objects
--       where bucket_id = 'flight-videos'
--         and created_at < now() - interval '37 days'
--       order by created_at;
--   * flight_upload_tokens 過期列可直接刪（見維護段）。

-- ============================================================
-- 維護段（手動或排程執行；預設不自動跑，需要時取消註解）
-- ============================================================
-- delete from public.webhook_events
--   where created_at < now() - interval '30 days';
-- delete from public.flight_upload_tokens
--   where expires_at < now() - interval '7 days';
