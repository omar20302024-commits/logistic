-- ============================================================================
-- 0073 — المتأخرات: تفصيلها بالشهور، وبدايةُ احتسابها بيد المستخدم
-- ============================================================================
--
-- 🔒 دالة واحدة تُستبدَل. لا جدول يُمَس، ولا بيانات.
--
-- بلاغ المستخدم: «سائقون طالع لهم متأخر وهم ما لهم متأخرات»، و«الراتب
-- محسوب مستحقاً ومتأخراً معاً».
--
-- والفحص نفى التكرار: `salaries` عليها `unique (driver_id, month, year)`،
-- والمتأخرات تُحسب بـ `<` شهرِ الكشف فلا يدخلها شهره. فالخلل ليس في
-- الجمع بل في **المعنى**:
--
-- 🔑 المتأخرة عند النظام = شهرٌ `paid_amount` فيه أقلّ من صافيه. وشهرٌ
--    صُرف نقداً أو صُرف قبل 0068 (يوم كانت التصفية لا تمسّ الراتب) يبقى
--    مسجَّلاً «غير مدفوع»، فيظهر متأخراً وهو مدفوع. والنظام لا يعرف إلا
--    ما سُجّل فيه.
--
-- فالعلاج معرفةٌ لا حَزْر:
--   1) **بيان بالشهور** (`arrears_note`): «نوفمبر 2026: 800 · أكتوبر:
--      500». فالرقم يصير قابلاً للمراجعة بدل أن يُصدَّق أو يُرفض جملةً.
--   2) **بداية احتساب** (`p_arrears_from`): تُستبعَد الشهور الأقدم من
--      تاريخٍ يختاره المستخدم — فما قبل دخول النظام لا يُحسب دَيناً.
--
-- 📌 والافتراضي يبقى «كل الشهور»: الإخفاء بلا طلبٍ يُسقط دَيناً حقيقياً،
--    والإظهار مع البيان يُري الخطأ فيُصحَّح.
--
-- يعتمد على 0072. شغّله بعده.
-- الملف قابل لإعادة التشغيل بأمان.
-- ----------------------------------------------------------------------------

drop function if exists fn_monthly_salary_dues(int, int);
drop function if exists fn_monthly_salary_dues(int, int, date);

create function fn_monthly_salary_dues(
  p_year int,
  p_month int,
  p_arrears_from date default null
)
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
  arrears_note     text,
  other_dues       numeric,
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
        as month_end,
      -- بداية الاحتساب: ما اختاره المستخدم، وإلا فمن أول الزمان
      coalesce(date_trunc('month', p_arrears_from)::date, '1900-01-01'::date)
        as arrears_start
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
    old.note,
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
  -- متأخرات: ما بقي من كل شهرٍ أقدم من شهر الكشف وأحدث من بداية الاحتساب.
  -- والسالب لا يُطرح — شهرٌ دُفع زيادةً لا يُسقط دَين شهرٍ آخر.
  -- ⚠️ FILTER بعد قوس الدالة لا داخل وسائطها (درس 0056).
  left join lateral (
    select
      coalesce(sum(greatest(v.remaining_amount, 0)), 0) as total,
      count(*) filter (where v.remaining_amount > 0.005) as months,
      nullif(
        string_agg(
          to_char(make_date(v.year, v.month, 1), 'YYYY-MM')
            || ': ' || trim(to_char(v.remaining_amount, 'FM999999990.00')),
          ' · ' order by make_date(v.year, v.month, 1) desc
        ) filter (where v.remaining_amount > 0.005),
        ''
      ) as note
    from v_salary_statements v
    where v.driver_id = d.id
      and make_date(v.year, v.month, 1) < b.month_start
      and make_date(v.year, v.month, 1) >= b.arrears_start
  ) old on true
  left join lateral (
    select
      coalesce(sum(c.amount) filter (where c.type = 'debit'), 0)
      - coalesce(sum(c.amount) filter (where c.type = 'credit'), 0) as balance
    from driver_custody_entries c
    where c.driver_id = d.id
      and c.settlement_id is null
      and c.date <= b.month_end
  ) cust on true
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

notify pgrst, 'reload schema';
