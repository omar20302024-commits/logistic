-- ============================================================================
-- 0072 — كشف المستحقات الشهري: الرواتب والتربات **منفصلين**
-- ============================================================================
--
-- 🔒 دالتا قراءة. لا جدول يُمَس، ولا عمود، ولا بيانات.
--
-- 🔑 والفصل بين البابين ليس شكلاً: للسائق دلوان للسلف والخصومات — دلو
--    الراتب ودلو التربات (0055) — وخلطهما يخصم المبلغ مرّتين. فدالة
--    الرواتب لا تقرأ إلا `settle_against = 'salary'` (وهو ما يحسبه
--    `v_salary_statements` أصلاً)، ودالة التربات لا تقرأ إلا `'trabs'`.
--
-- 📌 ولا تُجمع الدالتان في رقم واحد عمداً: المستخدم يصرف الراتب في موعده
--    والتربات عند التصفية، فجمعهما يعطي رقماً لا يُصرف في يومٍ واحد.
--
-- الملف قابل لإعادة التشغيل بأمان.
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 1) مستحقات الرواتب — ومعها متأخرات الشهور السابقة
--
-- ⚠️ المتأخرات تُحسب من `remaining_amount` لكل شهرٍ **أقدم** من المطلوب،
--    لا من فرقٍ محسوب هنا: فالمصدر واحد مع شاشة الرواتب وكشف الحساب، ولو
--    حُسبت ثانيةً هنا لافترق الرقمان عند أول إجازة أو إضافة.
--
-- 💰 و«مبالغ أخرى» هي العهدة غير المصفّاة: ما صرفه أو أرجعه ناقص ما
--    استلمه. موجبُها له وسالبُها عليه، وتُعرض في عمودٍ مستقل لا تُدسّ في
--    الراتب — فهي ليست راتباً ولا تُصرف بالضرورة معه.
-- ----------------------------------------------------------------------------
drop function if exists fn_monthly_salary_dues(int, int);

create function fn_monthly_salary_dues(p_year int, p_month int)
returns table (
  driver_id        uuid,
  driver_name      text,
  basic_salary     numeric,
  worked_days      int,
  leave_days       int,
  earned_salary    numeric,
  additions        numeric,
  deductions       numeric,
  advances         numeric,
  net_salary       numeric,
  paid_amount      numeric,
  remaining_amount numeric,
  arrears          numeric,
  arrears_months   bigint,
  other_dues       numeric,
  -- ما دفعه السائق من جيبه على العمل، وبيانُ بنوده
  work_expenses    numeric,
  work_expenses_note text,
  total_due        numeric,
  has_salary_row   boolean
)
language sql stable
as $fn$
  with bounds as (
    select
      make_date(p_year, p_month, 1) as month_start,
      (make_date(p_year, p_month, 1) + interval '1 month' - interval '1 day')::date
        as month_end
  )
  select
    d.id,
    d.name,
    coalesce(s.basic_salary, 0),
    coalesce(s.worked_days, 0),
    coalesce(s.leave_days, 0),
    coalesce(s.earned_salary, 0),
    coalesce(s.additions_total, 0),
    coalesce(s.deductions_total, 0),
    coalesce(s.advances_total, 0),
    coalesce(s.net_salary, 0),
    coalesce(s.paid_amount, 0),
    coalesce(s.remaining_amount, 0),
    coalesce(old.total, 0),
    coalesce(old.months, 0),
    coalesce(cust.balance, 0),
    coalesce(exp.total, 0),
    exp.note,
    (coalesce(s.remaining_amount, 0) + coalesce(old.total, 0) + coalesce(cust.balance, 0)),
    (s.driver_id is not null)
  from drivers d
  cross join bounds b
  left join lateral (
    select
      v.driver_id, v.basic_salary, v.worked_days, v.leave_days, v.earned_salary,
      v.additions_total, v.deductions_total, v.advances_total,
      v.net_salary, v.paid_amount, v.remaining_amount
    from v_salary_statements v
    where v.driver_id = d.id and v.year = p_year and v.month = p_month
  ) s on true
  -- متأخرات: ما بقي من كل شهرٍ أقدم. والسالب لا يُطرح من المتأخرات —
  -- شهرٌ دُفع زيادةً لا يُسقط دَين شهرٍ آخر
  left join lateral (
    select
      coalesce(sum(greatest(v.remaining_amount, 0)), 0) as total,
      count(*) filter (where v.remaining_amount > 0.005) as months
    from v_salary_statements v
    where v.driver_id = d.id
      and make_date(v.year, v.month, 1) < b.month_start
  ) old on true
  -- العهدة غير المصفّاة حتى نهاية الشهر: ما صرفه أو أرجعه − ما استلمه
  left join lateral (
    select
      coalesce(sum(c.amount) filter (where c.type = 'debit'), 0)
      - coalesce(sum(c.amount) filter (where c.type = 'credit'), 0) as balance
    from driver_custody_entries c
    where c.driver_id = d.id
      and c.settlement_id is null
      and c.date <= b.month_end
  ) cust on true
  -- ما دفعه على العمل ببنوده: «غسيل 80 · بنشر 150» — فالمبلغ يُعرف سببه
  -- في الكشف نفسه بدل فتح صفحة السائق للسؤال عنه.
  -- ⚠️ FILTER بعد قوس الدالة لا داخل وسائطها (درس 0056).
  left join lateral (
    select
      coalesce(sum(c.amount), 0) as total,
      nullif(
        string_agg(
          coalesce(
            nullif(btrim(c.description), ''),
            nullif(btrim(c.expense_category), ''),
            'غير محدد'
          ) || ' ' || trim(to_char(c.amount, 'FM999999990.00')),
          ' · ' order by c.amount desc
        ),
        ''
      ) as note
    from driver_custody_entries c
    where c.driver_id = d.id
      and c.reason = 'work_expense'
      and c.settlement_id is null
      and c.date <= b.month_end
  ) exp on true
  where d.employment_type = 'internal'
    and d.status = 'active'
  order by d.name;
$fn$;

-- ----------------------------------------------------------------------------
-- 2) مستحقات التربات — رحلات الشهر المختار وحده (بقرار المستخدم)
--
-- 📌 بسيطة بقرار المستخدم: السائق ورحلاته وإجمالي تربها. فالسلف
--    والخصومات كلها تُحمَّل على الراتب عملياً، ولها كشفها هناك — وتكرارها
--    هنا يوهم بخصمٍ مرّتين.
--
-- ⚠️ لكنها لا تُهمَل صمتاً: يُرجَع ما عليه من سلف أو خصومات **محمَّلة على
--    التربات** ومتبقّي تصفية سابقة في أعمدةٍ تحذيرية، فتنبّه الشاشة إن
--    وُجد شيء منها ولا يختفي مالٌ لأن العمود حُذف.
-- ----------------------------------------------------------------------------
drop function if exists fn_monthly_trab_dues(date, date);

create function fn_monthly_trab_dues(p_from date, p_to date)
returns table (
  driver_id       uuid,
  driver_name     text,
  employment_type text,
  vendor_name     text,
  trips_count     bigint,
  total_trabs     numeric,
  -- تحذيرية فقط: لا تدخل الإجمالي، وتظهر إن وُجدت
  trab_advances   numeric,
  trab_deductions numeric,
  carried_balance numeric
)
language sql stable
as $fn$
  select
    d.id,
    d.name,
    d.employment_type::text,
    ven.name,
    coalesce(t.trips_count, 0),
    coalesce(t.total_trabs, 0),
    coalesce(adv.total, 0),
    coalesce(ded.total, 0),
    coalesce(fn_driver_carried_balance(d.id), 0)
  from drivers d
  left join vendors ven on ven.id = d.vendor_id
  left join lateral (
    select
      count(*)                                 as trips_count,
      coalesce(sum(tr.driver_trip_payment), 0) as total_trabs
    from trips tr
    where tr.driver_id = d.id
      and tr.trip_date between p_from and p_to
      and (tr.status <> 'cancelled' or should_count_cancelled())
  ) t on true
  left join lateral (
    select coalesce(sum(a.amount), 0) as total
    from driver_advances a
    where a.driver_id = d.id
      and a.settle_against = 'trabs'
      and a.settlement_id is null
      and a.date between p_from and p_to
  ) adv on true
  left join lateral (
    select coalesce(sum(x.amount), 0) as total
    from driver_deductions x
    where x.driver_id = d.id
      and x.settle_against = 'trabs'
      and x.settlement_id is null
      and x.date between p_from and p_to
  ) ded on true
  where d.status = 'active'
    and coalesce(t.trips_count, 0) > 0
  order by d.name;
$fn$;

notify pgrst, 'reload schema';
