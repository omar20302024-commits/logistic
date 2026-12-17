-- ============================================================================
-- 0071 — أسماء السائقين البديلة: يتعلّمها النظام مرّةً فلا يسأل بعدها
-- ============================================================================
--
-- 🔒 جدول جديد وعمود جديد بقيمة فارغة. لا سائق يُمَس، ولا رحلة، ولا
--    بيانات قائمة إطلاقاً.
--
-- المشكلة: الاسم في أودو «محمد احمد حسن» وفي النظام «محمد حسن»، والمطابقة
-- اليوم **حرفٌ بحرف** فلا تجدهما سواءً. فكل مزامنة تعرض ثلاثين «سائقاً
-- جديداً»، ولو حُفظوا تفرّقت تربات السائق الواحد على أربعة حسابات ولا
-- يظهر النقص إلا في كشف حسابه.
--
-- الحل طبقتان:
--
-- 🔑 1) **رقم السائق في أودو** (`odoo_partner_id`): الرابط الأقوى، لأنه
--       لا يتغيّر بتغيُّر الاسم. ولو أعادت الشركة تسمية السائق كلياً في
--       أودو بقي مربوطاً عندنا. وهذا هو درس `source_key` نفسه: اربط برقمٍ
--       ثابت لا بنصٍّ يُكتب.
--
-- 🔑 2) **الأسماء البديلة** (`driver_name_aliases`): للملفات التي لا
--       تحمل أرقاماً — الاسم كما كُتب في الملف مربوطاً بسائقنا.
--
-- ⚠️ والمفتاح هو **الاسم بعد التوحيد** (`normalized`): الهمزات والتاء
--    المربوطة والمسافات تختلف بين كاتبٍ وآخر، فتوحيدها يمنع أن يُسجَّل
--    «أحمد» و«احمد» ربطَين منفصلين لسائقٍ واحد.
--
-- ⚠️ والتفرّد على `normalized` وحده لا على (سائق + اسم): الاسم الواحد لا
--    يجوز أن يقود إلى سائقَين — وإلا صار الربط تخميناً. فإن تكرّر، آخرُ
--    تصحيحٍ من المستخدم هو الذي يبقى.
--
-- 📌 ولا يُسجَّل ربطٌ إلا باختيار المستخدم صراحةً: لا يتعلّم النظام من
--    نفسه، فلا تُخلق روابط من العدم.
--
-- الملف قابل لإعادة التشغيل بأمان.
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 1) رقم السائق في أودو — الرابط الذي لا يكسره تغيير الاسم
-- ----------------------------------------------------------------------------
alter table drivers
  add column if not exists odoo_partner_id bigint;

create unique index if not exists idx_drivers_odoo_partner
  on drivers(odoo_partner_id) where odoo_partner_id is not null;

comment on column drivers.odoo_partner_id is
  'رقم السائق في أودو (0071) — يربط ولو تغيّر الاسم هناك';

-- ----------------------------------------------------------------------------
-- 2) الأسماء البديلة
-- ----------------------------------------------------------------------------
create table if not exists driver_name_aliases (
  id         uuid primary key default gen_random_uuid(),
  driver_id  uuid not null references drivers(id) on delete cascade,
  -- الاسم كما كُتب في المصدر، يُعرض للمستخدم كما هو
  alias      text not null,
  -- وصورته الموحَّدة، وعليها تقع المطابقة والتفرّد
  normalized text not null,
  -- من أين جاء: odoo | file — للعرض لا للمنطق
  source     text,
  created_at timestamptz not null default now(),

  constraint chk_alias_not_blank check (btrim(alias) <> ''),
  constraint chk_normalized_not_blank check (btrim(normalized) <> '')
);

-- اسمٌ واحد لا يقود إلى سائقَين
create unique index if not exists idx_driver_alias_normalized
  on driver_name_aliases(normalized);

create index if not exists idx_driver_alias_driver
  on driver_name_aliases(driver_id);

alter table driver_name_aliases enable row level security;
drop policy if exists "driver_name_aliases_admin_all" on driver_name_aliases;
create policy "driver_name_aliases_admin_all" on driver_name_aliases
  for all using ((select is_admin())) with check ((select is_admin()));

notify pgrst, 'reload schema';
