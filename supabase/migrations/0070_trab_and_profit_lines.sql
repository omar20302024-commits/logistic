-- ============================================================================
-- 0070 — تقريران بالسطر: تربات السائقين، وربح الخارجيين
-- ============================================================================
--
-- 🔒 دالتا قراءة. لا جدول يُمَس، ولا عمود، ولا بيانات.
--
-- الموجود اليوم `fn_driver_payments_report` وهو **ملخّص**: صفٌّ لكل سائق
-- بعدد رحلاته ومجموع تربه. والمطلوب هنا **السطر**: رحلةً رحلةً، بخط سيرها
-- وتفصيل تربها — ليُصدَّر إلى Excel ويُراجَع بنداً بنداً.
--
-- 🔑 ترب الرحلة جزآن: `driver_base_payment` ترب المدينة الأساسي، والفرق
--    بينه وبين `driver_trip_payment` هو ترب المواقع الإضافية. فيُفرَد
--    العمودان ويُترك الإجمالي كما هو مخزَّناً — لا يُجمع في SQL ولا في
--    الواجهة، فالمخزَّن هو ما صُرف.
--
-- 📌 والفصل بين التقريرين ليس شكلياً: الأول **للداخليين** ولا يحمل سعر
--    العميل ولا الربح إطلاقاً (قاعدتا #3 و#11)، فيصلح أن يُسلَّم. والثاني
--    **للخارجيين** وهو داخليٌّ بحت: فيه سعر العميل وتكلفة المورّد والربح،
--    ولا يخرج من المكتب.
--
-- الملف قابل لإعادة التشغيل بأمان.
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 1) تربات السائقين بالسطر — للداخليين
-- ----------------------------------------------------------------------------
drop function if exists fn_driver_trab_lines(date, date, uuid, uuid);

create function fn_driver_trab_lines(
  p_from       date,
  p_to         date,
  p_driver_id  uuid default null,
  p_company_id uuid default null
)
returns table (
  trip_date       date,
  trip_number     text,
  company_name    text,
  driver_name     text,
  vehicle_no      text,
  from_location   text,
  to_location     text,
  branches_count  int,
  extra_points    int,
  base_payment    numeric,
  extra_payment   numeric,
  total_payment   numeric
)
language sql stable
as $fn$
  select
    t.trip_date,
    t.trip_number,
    c.name,
    d.name,
    v.vehicle_no,
    t.from_location,
    t.to_location,
    t.branches_count,
    fn_extra_loading_points(t.from_location),
    coalesce(t.driver_base_payment, 0),
    -- المواقع الإضافية = الإجمالي − الأساسي. والسالب يصير صفراً: ترب
    -- أقلّ من الأساسي يعني تعديلاً يدوياً لا «مواقع بالسالب»
    greatest(coalesce(t.driver_trip_payment, 0) - coalesce(t.driver_base_payment, 0), 0),
    coalesce(t.driver_trip_payment, 0)
  from trips t
  join drivers d   on d.id = t.driver_id
  join companies c on c.id = t.company_id
  left join vehicles v on v.id = t.vehicle_id
  where t.trip_date between p_from and p_to
    and (t.status <> 'cancelled' or should_count_cancelled())
    and d.employment_type = 'internal'
    and (p_driver_id  is null or t.driver_id  = p_driver_id)
    and (p_company_id is null or t.company_id = p_company_id)
  order by t.trip_date, d.name, t.trip_number;
$fn$;

-- ----------------------------------------------------------------------------
-- 2) ربح الرحلات الخارجية بالسطر — داخليٌّ بحت
--
-- ⚠️ يحمل سعر العميل والربح، فلا يُسلَّم لسائق ولا لمورّد. وهو منفصل عن
--    `fn_vendor_payable_trips` التي تُسلَّم للمورّد ولا تُرجع السرّي أصلاً.
-- ----------------------------------------------------------------------------
drop function if exists fn_external_trip_profit_lines(date, date, uuid);

create function fn_external_trip_profit_lines(
  p_from      date,
  p_to        date,
  p_vendor_id uuid default null
)
returns table (
  trip_date      date,
  trip_number    text,
  company_name   text,
  driver_name    text,
  vendor_name    text,
  from_location  text,
  to_location    text,
  branches_count int,
  trip_amount    numeric,
  vendor_cost    numeric,
  profit         numeric
)
language sql stable
as $fn$
  select
    t.trip_date,
    t.trip_number,
    c.name,
    d.name,
    ven.name,
    t.from_location,
    t.to_location,
    t.branches_count,
    coalesce(t.trip_amount, 0),
    coalesce(t.driver_trip_payment, 0),
    (coalesce(t.trip_amount, 0) - coalesce(t.driver_trip_payment, 0))
  from trips t
  join drivers d   on d.id = t.driver_id
  join companies c on c.id = t.company_id
  left join vendors ven on ven.id = d.vendor_id
  where t.trip_date between p_from and p_to
    and (t.status <> 'cancelled' or should_count_cancelled())
    and d.employment_type = 'external'
    -- السائق الخارجي بلا مورّد يبقى في التقرير: هو خارجيٌّ يعمل لحسابه،
    -- وإسقاطه كان سيُخفي ربحاً حقيقياً
    and (p_vendor_id is null or d.vendor_id = p_vendor_id)
  order by t.trip_date, ven.name nulls last, d.name, t.trip_number;
$fn$;

notify pgrst, 'reload schema';
