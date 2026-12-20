-- 阿布吉扭蛋機資料表（在 Supabase SQL Editor 整段貼上執行一次即可，可重複執行）
create table if not exists public.gacha_settings (
  id int primary key,
  is_open boolean not null default false,
  event_id text,
  updated_at timestamptz not null default now()
);
insert into public.gacha_settings (id, is_open) values (1, false)
  on conflict (id) do nothing;

create table if not exists public.gacha_prizes (
  id uuid primary key default gen_random_uuid(),
  donor_id text not null,
  donor_label text not null default '阿布吉朋友',
  source_path text not null,
  storage_path text not null,
  status text not null default 'available'
    check (status in ('available','claimed','withdrawn','removed')),
  consent boolean not null default true,
  claimed_by text,
  claimed_event text,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- 同一張圖同時只能有一筆待抽捐贈，防重複捐
create unique index if not exists gacha_prizes_active_source
  on public.gacha_prizes (donor_id, source_path) where status = 'available';
create index if not exists gacha_prizes_status_idx on public.gacha_prizes (status);
create index if not exists gacha_prizes_donor_idx on public.gacha_prizes (donor_id);
create index if not exists gacha_prizes_claimed_idx on public.gacha_prizes (claimed_by);

create table if not exists public.gacha_draws (
  id uuid primary key default gen_random_uuid(),
  event_id text not null,
  user_id text not null,
  prize_id uuid not null unique references public.gacha_prizes(id),
  slot int,
  webhook_event_id text,
  created_at timestamptz not null default now()
);
-- 已跑過舊版 SQL 的也能重跑這整段補欄位（idempotent）
alter table public.gacha_draws add column if not exists slot int;
alter table public.gacha_draws add column if not exists webhook_event_id text;
create index if not exists gacha_draws_event_user_idx
  on public.gacha_draws (event_id, user_id);
-- 每場每人第 slot 次只能有一筆：擋連點/併發超抽（3 次、捐贈者 4 次）
create unique index if not exists gacha_draws_event_user_slot
  on public.gacha_draws (event_id, user_id, slot) where slot is not null;
-- 同一個 LINE webhook 事件只能抽一次：擋重送重複扣次數
create unique index if not exists gacha_draws_webhook_event
  on public.gacha_draws (webhook_event_id) where webhook_event_id is not null;

-- 與其他表一致：開 RLS、不給公開 policy，只有後端 service role 能存取
alter table public.gacha_settings enable row level security;
alter table public.gacha_prizes enable row level security;
alter table public.gacha_draws enable row level security;
