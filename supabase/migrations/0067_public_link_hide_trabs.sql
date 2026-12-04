-- ============================================================================
-- 0067 — رابط السائق: إظهار مبالغ التربات أو إخفاؤها
-- ============================================================================
--
-- 🔒 عمود واحد بقيمة افتراضية `true`، ودالتان تُستبدَلان. لا بيانات تتغيّر:
--    كل رابطٍ قائم اليوم يبقى على حاله حرفياً حتى تُطفئ المفتاح بنفسك.
--
-- الحاجة: أن يرى السائق **رحلاته** دون أن يعرف ترب كلٍّ منها ولا مجموعها،
-- مع إمكانية إظهارها متى شئت.
--
-- 🔑 الإخفاء بالمصدر لا بالعرض — وهذه ليست أناقةً معمارية بل ضرورة:
--    الرابط عام، ودوالّه الثلاث ممنوحة لـ`anon`. فلو أخفت الواجهة الأعمدة
--    بقيت الأرقام في استجابة JSON، ومن فتح أدوات المتصفح قرأها. فالدالة
--    هنا **لا تُرجع الرقم أصلاً** حين يكون المفتاح مطفأً: `null` لا صفر،
--    فالصفر كذبٌ يقرأه السائق «لا ترب لي».
--
-- 📌 ما يُخفى معاً — ولا يصحّ إخفاء بعضه دون بعض:
--      • ترب كل رحلة (الأساسي والمواقع الإضافية والإجمالي)
--      • إجمالي الترب
--      • السلف والخصومات المفتوحة **على التربات**
--      • إجمالي المستحق للسائق
--    والأخير هو الفخّ: مجموعه مبنيٌّ على التربات، فلو بقي ظاهراً لاستخرج
--    السائق التربات بالطرح. إخفاءٌ يُستنتَج منه المخفي ليس إخفاءً.
--
-- ✅ وما يبقى ظاهراً دائماً، لأنه لا يُشتقّ من التربات ومن حقّه أن يراه:
--    جدول الرحلات (التاريخ والرقم والشركة وخط السير والمواقع)، والراتب
--    بأيامه وإضافاته وخصومه والمتبقي منه، والعهدة، وما صرفه على العمل.
--
-- ⚠️ `fn_statement_by_token` ممنوحة لـ`anon` والـdrop يُسقط المنحة. إعادتها
--    في آخر الملف إجبارية وإلا وقف رابط السائق (درس 0053–0056).
--
-- يعتمد على 0056. شغّله بعده.
-- الملف قابل لإعادة التشغيل بأمان.
-- ----------------------------------------------------------------------------

alter table drivers
  add column if not exists public_show_trabs boolean not null default true;

comment on column drivers.public_show_trabs is
  'رابط السائق العام: true يعرض مبالغ التربات ومجموعها، false يعرض الرحلات بلا مبالغ';

-- ----------------------------------------------------------------------------
-- 1) رحلات الرابط — نفس الأعمدة، والمبالغ null حين يكون المفتاح مطفأً
--
-- `create or replace`: مجموعة الأعمدة لم تتغيّر، فالمنحة لـanon تبقى سليمة.
-- ----------------------------------------------------------------------------
create or replace function fn_statement_trips_by_token(p_token text)
returns table (
  trip_date            date,
  trip_number          text,
  company_name         text,
  from_location        text,
  to_location          text,
  branches_count       int,
  extra_loading_points int,
  driver_base_payment  numeric,
  driver_trip_payment  numeric
)
language sql
stable
security definer
set search_path = public
as $fn$
  with d as (
    select
      id,
      coalesce(public_show_trabs, true) as show_trabs,
      make_date(
        coalesce(statement_year,  extract(year  from current_date)::int),
        coalesce(statement_month, extract(month from current_date)::int),
        1
      ) as f
    from drivers
    where public_token = p_token
      and public_link_enabled
      and p_token is not null
      and length(p_token) >= 20
  ),
  p as (
    select id, show_trabs, f as from_date,
           (f + interval '1 month' - interval '1 day')::date as to_date
    from d
  )
  -- لا نمرّ بـ fn_driver_public_trips: هي للمسؤول وتعرض الكل عن قصد.
  -- والأعمدة هنا نسخة منها حرفياً — لا سعر رحلة ولا ربح ولا ديزل (#3 و#11).
  select
    t.trip_date,
    t.trip_number,
    c.name,
    t.from_location,
    t.to_location,
    t.branches_count,
    fn_extra_loading_points(t.from_location),
    case when p.show_trabs then t.driver_base_payment end,
    case when p.show_trabs then t.driver_trip_payment end
  from p
  join trips t on t.driver_id = p.id
   and t.trip_date between p.from_date and p.to_date
  join companies c on c.id = t.company_id
  where t.settlement_id is null
    and (t.status <> 'cancelled' or should_count_cancelled())
  order by t.trip_date;
$fn$;

-- ----------------------------------------------------------------------------
-- 2) ترويسة الكشف — تُضيف `show_trabs` وتكتم أرقام التربات حين يُطفأ
--
-- العمود الجديد يُعلن الحالة للواجهة صراحةً: بدونه كانت ستستنتجها من
-- `null`، والاستنتاج يُخطئ يوم يصير null معناه «لا بيانات».
-- ----------------------------------------------------------------------------
drop function if exists fn_statement_by_token(text);

create function fn_statement_by_token(p_token text)
returns table (
  driver_name           text,
  driver_phone          text,
  from_date             date,
  to_date               date,
  org_name              text,
  org_phone             text,
  currency_symbol       text,
  reviewed_by           text,
  show_trabs            boolean,
  trips_count           bigint,
  total_driver_payment  numeric,
  total_advances        numeric,
  total_deductions      numeric,
  custody_balance       numeric,
  driver_paid_expenses  numeric,
  salary_basic          numeric,
  salary_earned         numeric,
  salary_additions      numeric,
  salary_additions_note text,
  trab_advances_open    numeric,
  trab_deductions_open  numeric,
  total_deductions_note text,
  total_advances_note   text,
  pre_hire_days         int,
  leave_days            int,
  worked_days           int,
  net_salary            numeric,
  total_due_to_driver   numeric
)
language sql
stable
security definer
set search_path = public
as $fn$
  with d as (
    select
      id, name, phone,
      coalesce(public_show_trabs, true) as show_trabs,
      make_date(
        coalesce(statement_year,  extract(year  from current_date)::int),
        coalesce(statement_month, extract(month from current_date)::int),
        1
      ) as f
    from drivers
    where public_token = p_token
      and public_link_enabled
      and p_token is not null
      and length(p_token) >= 20
  ),
  p as (
    select id, name, phone, show_trabs, f as from_date,
           (f + interval '1 month' - interval '1 day')::date as to_date
    from d
  )
  select
    p.name, p.phone, p.from_date, p.to_date,
    s.org_name, s.org_phone, s.currency_symbol, s.reviewed_by,
    p.show_trabs,
    -- غير المصفّى وحده، ليطابق جدول الرحلات والمستحق (0049).
    -- العدّاد يبقى ظاهراً دائماً: عدد الرحلات ليس مبلغاً.
    open_t.trips_count,
    case when p.show_trabs then open_t.total_driver_payment end,
    sm.total_advances,
    sm.total_deductions, sm.custody_balance, sm.driver_paid_expenses,
    sm.salary_basic, sm.salary_earned, sm.salary_additions, sm.salary_additions_note,
    -- سلف وخصومات **التربات** جزء من كتلة الترب، فتُكتم معها
    case when p.show_trabs then sm.trab_advances_open end,
    case when p.show_trabs then sm.trab_deductions_open end,
    sm.total_deductions_note, sm.total_advances_note,
    sm.pre_hire_days, sm.leave_days,
    sm.worked_days, sm.net_salary,
    -- الفخّ: المستحق مبنيٌّ على التربات، فبقاؤه ظاهراً يكشفها بالطرح
    case when p.show_trabs then sm.total_due_to_driver end
  from p
  cross join (select * from settings where id = true) s
  cross join lateral fn_driver_public_summary(p.id, p.from_date, p.to_date) sm
  cross join lateral (
    select
      count(*)                                      as trips_count,
      coalesce(sum(t.driver_trip_payment), 0)       as total_driver_payment
    from trips t
    where t.driver_id = p.id
      and t.trip_date between p.from_date and p.to_date
      and t.settlement_id is null
      and (t.status <> 'cancelled' or should_count_cancelled())
  ) open_t;
$fn$;

-- ⚠️ إجباري بعد الـdrop أعلاه — بدونه الرابط يقف
grant execute on function fn_statement_by_token(text) to anon;

notify pgrst, 'reload schema';
