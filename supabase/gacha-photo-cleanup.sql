-- 已捐出的真人照片扭蛋獎品清理（Supabase SQL Editor 執行）
-- 1) 先看：獎品池裡來源是真人照片組的獎品（available=還沒被抽走，claimed=已被抽走）
select p.id, p.status, p.donor_label, p.source_path, p.claimed_by, s.prompt
from public.gacha_prizes p
join public.sticker_images i on i.storage_path = p.source_path
join public.sticker_sets s on s.id = i.set_id
where p.status in ('available','claimed')
  and (s.prompt like '%真人照片%' or s.prompt like '%照片裡的主角%'
       or s.prompt like '%參考照片%' or s.prompt like '%照片主角%'
       or s.prompt like '%用照片當主角%');

-- 2) 下架還沒被抽走的真人獎品（抽獎程式也會自動下架，這是立即清理）
update public.gacha_prizes p
set status = 'removed', updated_at = now()
from public.sticker_images i
join public.sticker_sets s on s.id = i.set_id
where p.source_path = i.storage_path
  and p.status = 'available'
  and (s.prompt like '%真人照片%' or s.prompt like '%照片裡的主角%'
       or s.prompt like '%參考照片%' or s.prompt like '%照片主角%'
       or s.prompt like '%用照片當主角%');

-- 3) 已被抽走的（claimed）無法自動收回收藏/打包複製份：
--    用第 1 步清單人工確認，必要時聯絡抽到的人刪除；
--    確認後可把該筆標 removed（收藏清單以 status=claimed 查詢，標記後收藏頁看不到，
--    但對方已入選打包的複製份仍在其打包區，需人工處理）。
