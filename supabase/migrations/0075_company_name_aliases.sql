-- ============================================================================
-- 0075 — أسماء العملاء البديلة: يتعلّمها النظام مرّةً فلا يسأل بعدها
-- ============================================================================
--
-- 🔒 جدول جديد وعمود جديد بقيمة فارغة. لا عميل يُمَس، ولا رحلة، ولا
--    فاتورة، ولا بيانات قائمة إطلاقاً.
--
-- المشكلة نفسها التي عالجها 0071 للسائقين، لكنها هنا **أخطر**: الاسم في
-- أودو «شركة عنوان القهوة للتجارة» وعندنا «عنوان القهوة»، والمطابقة اليوم
-- نصٌّ خام (`trim().toLowerCase()`) بلا توحيدٍ للهمزات ولا للتاء المربوطة.
-- فكل مزامنة تعرض أربعة من ستة عملاء على أنهم «جدد»، ولو حُفظوا انقسم
-- إيراد العميل الواحد على حسابَين ولا يظهر النقص إلا في تقرير الشركات.
--
-- ⚠️ وخطأ العميل أثقل من خطأ السائق: السائق يمسّ ترباً، والعميل يمسّ
--    **فاتورةً وإيراداً**. ولهذا لا مطابقة تقريبية هنا البتّة — «مطاعم
--    فهد» و«مطاعم فهد بندر» قد يكونان عميلَين، والتخمين بينهما يُرسل
--    فاتورة إلى غير صاحبها.
--
-- الحل ثلاث طبقات، من الأوثق إلى الأضعف:
--
-- 🔑 1) **رقم العميل في أودو** (`odoo_partner_id`): أودو يُرسل العميل
--       علاقةً (`partner_id`) تحمل رقماً ثابتاً، وكنّا نأخذ الاسم ونرمي
--       الرقم. وهو الرابط الذي لا يكسره تغيير الاسم هناك.
--
-- 🔑 2) **الأسماء البديلة** (`company_name_aliases`): للملفات التي لا
--       تحمل أرقاماً — الاسم كما كُتب في المصدر مربوطاً بعميلنا.
--
-- 🔑 3) الاسم نفسه بعد التوحيد — وهذا يقع في التطبيق لا هنا.
--
-- ⚠️ والمفتاح هو **الاسم بعد التوحيد** (`normalized`)، والتفرّد عليه وحده
--    لا على (عميل + اسم): الاسم الواحد لا يجوز أن يقود إلى عميلَين وإلا
--    صار الربط تخميناً. فإن تكرّر، آخرُ تصحيحٍ من المستخدم هو الذي يبقى.
--
-- 📌 ولا يُسجَّل ربطٌ إلا باختيار المستخدم صراحةً: لا يتعلّم النظام من
--    نفسه، فلا تُخلق روابط من العدم.
--
-- الملف قابل لإعادة التشغيل بأمان.
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 1) رقم العميل في أودو — الرابط الذي لا يكسره تغيير الاسم
-- ----------------------------------------------------------------------------
alter table companies
  add column if not exists odoo_partner_id bigint;

create unique index if not exists idx_companies_odoo_partner
  on companies(odoo_partner_id) where odoo_partner_id is not null;

comment on column companies.odoo_partner_id is
  'رقم العميل في أودو (0075) — يربط ولو تغيّر الاسم هناك';

-- ----------------------------------------------------------------------------
-- 2) الأسماء البديلة
-- ----------------------------------------------------------------------------
create table if not exists company_name_aliases (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  -- الاسم كما كُتب في المصدر، يُعرض للمستخدم كما هو
  alias      text not null,
  -- وصورته الموحَّدة، وعليها تقع المطابقة والتفرّد
  normalized text not null,
  -- من أين جاء: odoo | file — للعرض لا للمنطق
  source     text,
  created_at timestamptz not null default now(),

  constraint chk_company_alias_not_blank check (btrim(alias) <> ''),
  constraint chk_company_normalized_not_blank check (btrim(normalized) <> '')
);

-- اسمٌ واحد لا يقود إلى عميلَين
create unique index if not exists idx_company_alias_normalized
  on company_name_aliases(normalized);

create index if not exists idx_company_alias_company
  on company_name_aliases(company_id);

alter table company_name_aliases enable row level security;
drop policy if exists "company_name_aliases_admin_all" on company_name_aliases;
create policy "company_name_aliases_admin_all" on company_name_aliases
  for all using ((select is_admin())) with check ((select is_admin()));

notify pgrst, 'reload schema';
