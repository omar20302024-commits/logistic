-- ============================================================================
-- 0069 — إقفال الشهر: مَن أُقفل ومَن بقي
-- ============================================================================
--
-- 🔒 دالة قراءة واحدة. لا جدول يُمَس، ولا عمود، ولا بيانات.
--
-- الشاشة كانت تعرض كل السائقين بلا تمييز، ولا تحسب شيئاً قبل أن تختار.
-- فبعد إقفال مجموعة لا تعرف مَن بقي إلا بالذاكرة.
--
-- 🔑 «مقفول» ليست كلمة واحدة: للسائق بابان — تربات وراتب — وقد يُصفّى
--    أحدهما من صفحته دون الآخر. فتُرجع الدالة حالة كلٍّ على حدة، والشاشة
--    تعدّه **متبقّياً** ما دام أحدهما ناقصاً. كلمةٌ واحدة كانت ستُخفي
--    نصف الحقيقة.
--
-- 📌 والمقياس هو ما بقي مفتوحاً فعلاً لا وجود سندٍ باسمه: رحلة غير
--    مصفّاة، أو سلفة/خصم مفتوح، أو عهدة غير مصفّاة، أو راتب له متبقٍّ.
--    فلو أُنشئ سند ثم سُجّلت رحلة متأخرة في الشهر نفسه، عاد السائق
--    «متبقّياً» — وهو الصحيح.
--
-- الملف قابل لإعادة التشغيل بأمان.
-- ----------------------------------------------------------------------------

drop function if exists fn_month_close_status(date, date);

create function fn_month_close_status(p_from date, p_to date)
returns table (
  driver_id         uuid,
  driver_name       text,
  employment_type   text,
  open_trips        bigint,
  open_trabs        numeric,
  open_custody      bigint,
  open_adjustments  bigint,
  settlements_count bigint,
  has_salary_row    boolean,
  salary_remaining  numeric,
  trabs_done        boolean,
  salary_done       boolean,
  had_anything      boolean
)
language sql stable
as $fn$
  select
    d.id,
    d.name,
    d.employment_type::text,
    coalesce(t.cnt, 0),
    coalesce(t.trabs, 0),
    coalesce(cu.cnt, 0),
    coalesce(adj.cnt, 0),
    coalesce(st.cnt, 0),
    (sal.driver_id is not null),
    coalesce(sal.remaining_amount, 0),
    -- التربات تمّت: لا رحلة ولا عهدة ولا سلفة/خصم مفتوح في الفترة
    (coalesce(t.cnt, 0) = 0 and coalesce(cu.cnt, 0) = 0 and coalesce(adj.cnt, 0) = 0),
    -- الراتب تمّ: لا مسير له (فلا شيء يُدفع) أو لم يبقَ منه شيء
    (sal.driver_id is null or coalesce(sal.remaining_amount, 0) <= 0),
    -- هل كان عليه شيء أصلاً في هذا الشهر؟ سائقٌ بلا أي حركة ليس «مقفولاً»
    -- ولا «متبقّياً» — وخلطه بالاثنين يُضخّم القوائم بلا فائدة
    (coalesce(t.cnt, 0) > 0 or coalesce(cu.cnt, 0) > 0 or coalesce(adj.cnt, 0) > 0
      or coalesce(st.cnt, 0) > 0 or sal.driver_id is not null)
  from drivers d
  left join lateral (
    select count(*) as cnt, coalesce(sum(tr.driver_trip_payment), 0) as trabs
    from trips tr
    where tr.driver_id = d.id
      and tr.trip_date between p_from and p_to
      and tr.settlement_id is null
      and (tr.status <> 'cancelled' or should_count_cancelled())
  ) t on true
  left join lateral (
    select count(*) as cnt
    from driver_custody_entries c
    where c.driver_id = d.id
      and c.date between p_from and p_to
      and c.settlement_id is null
  ) cu on true
  left join lateral (
    select
      (select count(*) from driver_advances a
        where a.driver_id = d.id and a.date between p_from and p_to
          and a.settlement_id is null)
      +
      (select count(*) from driver_deductions x
        where x.driver_id = d.id and x.date between p_from and p_to
          and x.settlement_id is null) as cnt
  ) adj on true
  left join lateral (
    select count(*) as cnt
    from driver_settlements s
    where s.driver_id = d.id
      and s.from_date <= p_to
      and s.to_date   >= p_from
  ) st on true
  left join lateral (
    select v.driver_id, v.remaining_amount
    from v_salary_statements v
    where v.driver_id = d.id
      and v.year  = extract(year  from p_from)::int
      and v.month = extract(month from p_from)::int
  ) sal on true
  where d.status = 'active'
  order by d.name;
$fn$;

notify pgrst, 'reload schema';
