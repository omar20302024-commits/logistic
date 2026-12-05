-- ============================================================================
-- 0068 — سند التصفية يصفّي التربات **والراتب** معاً
-- ============================================================================
--
-- 🔒 ثلاثة أعمدة بقيم افتراضية، وأربع دوال تُستبدَل. لا سند قديم يتغيّر:
--    `salary_amount` فيه صفر، فيُقرأ ويُطبع كما كان بالحرف.
--
-- التناقض الذي يُصلحه هذا الملف كان قائماً في النظام:
--   • **كشف الحساب** يقول «إجمالي المستحق» = التربات + الراتب − العهدة −
--     السلف (انظر `total_due_to_driver` في 0056).
--   • **سند التصفية** كان يصفّي نصف ذلك الرقم: التربات وحدها، والراتب
--     يُدفع من شاشة أخرى.
-- فالسائق يقرأ رقماً والسند يصرف رقماً آخر. والسداد الجزئي كان يحمل
-- متبقّي التربات وحدها، بينما المستحق الحقيقي الاثنان.
--
-- 🔑 راتب **شهر تاريخ البداية** — نفس قاعدة إقفال الشهر (0057)، وتُخزَّن
--    سنته وشهره في السند صراحةً: لا ليُقرأ على الورق فحسب، بل ليُعرف عند
--    الحذف أي راتبٍ يُعاد فتحه.
--
-- 🔢 والمأخوذ هو **المتبقّي** (`net − paid`) لا الصافي كاملاً: مَن دُفع له
--    نصف راتبه من شاشة الرواتب لا يُدفع له مرّتين.
--
-- ⚠️ والسداد الجزئي: السند يَسِم الراتب مدفوعاً **كاملاً** ويحمل الناقص في
--    `carried_amount` وحده. فالدَّين في مكان واحد — ولو تُرك أيضاً في
--    `salaries.remaining` لصار مستحقاً مرّتين.
--
-- 🔁 والعكس عند الحذف: `fn_delete_driver_settlement` تُنقص ما دفعه السند
--    من `salaries.paid_amount`، وإلا بقي الراتب «مدفوعاً» بلا سندٍ يسنده.
--
-- يعتمد على 0048 و0057 و0066. شغّله بعدها.
-- الملف قابل لإعادة التشغيل بأمان.
-- ----------------------------------------------------------------------------

alter table driver_settlements
  add column if not exists salary_amount numeric(12,2) not null default 0,
  add column if not exists salary_year   int,
  add column if not exists salary_month  int;

comment on column driver_settlements.salary_amount is
  'ما صُرف من الراتب ضمن هذا السند (0068). السندات قبله: صفر';

-- ----------------------------------------------------------------------------
-- 1) المعاينة — تُضيف الراتب وبيانه، والصافي يشملهما
-- ----------------------------------------------------------------------------
-- التوقيعان معاً: القديم ذو الخمسة، والجديد — وإلا فشلت إعادة التشغيل بـ
-- «الدالة موجودة» لأن `create function` لا تستبدل توقيعاً قائماً
drop function if exists fn_driver_settlement_preview(uuid, date, date, uuid[], uuid[]);
drop function if exists fn_driver_settlement_preview(uuid, date, date, uuid[], uuid[], boolean);

create function fn_driver_settlement_preview(
  p_driver_id     uuid,
  p_from          date,
  p_to            date,
  p_advance_ids   uuid[] default '{}'::uuid[],
  p_deduction_ids uuid[] default '{}'::uuid[],
  p_include_salary boolean default true
)
returns table (
  trips_count       bigint,
  total_trabs       numeric,
  custody_credits   numeric,
  custody_debits    numeric,
  driver_expenses   numeric,
  total_advances    numeric,
  total_deductions  numeric,
  salary_amount     numeric,
  salary_year       int,
  salary_month      int,
  salary_note       text,
  net_amount        numeric
)
language sql stable
as $fn$
  with t as (
    select
      count(*)                                     as trips_count,
      coalesce(sum(driver_trip_payment), 0)        as total_trabs
    from trips
    where driver_id = p_driver_id
      and trip_date between p_from and p_to
      and settlement_id is null
      and (status <> 'cancelled' or should_count_cancelled())
  ),
  c as (
    select
      coalesce(sum(amount) filter (where type = 'credit'), 0)          as custody_credits,
      coalesce(sum(amount) filter (where type = 'debit'), 0)           as custody_debits,
      coalesce(sum(amount) filter (where reason = 'work_expense'), 0)  as driver_expenses
    from driver_custody_entries
    where driver_id = p_driver_id
      and date between p_from and p_to
      and settlement_id is null
  ),
  a as (
    select coalesce(sum(amount), 0) as total_advances
    from driver_advances
    where driver_id = p_driver_id
      and settlement_id is null
      and id = any(p_advance_ids)
  ),
  d as (
    select coalesce(sum(amount), 0) as total_deductions
    from driver_deductions
    where driver_id = p_driver_id
      and settlement_id is null
      and id = any(p_deduction_ids)
  ),
  -- راتب شهر البداية: المتبقّي منه لا صافيه، فلا يُدفع ما دُفع
  s as (
    select
      extract(year  from p_from)::int as y,
      extract(month from p_from)::int as m
  ),
  sal as (
    select
      s.y, s.m,
      v.net_salary,
      v.remaining_amount,
      (v.driver_id is not null) as has_row
    from s
    left join v_salary_statements v
      on v.driver_id = p_driver_id and v.year = s.y and v.month = s.m
  )
  select
    t.trips_count,
    t.total_trabs,
    c.custody_credits,
    c.custody_debits,
    c.driver_expenses,
    a.total_advances,
    d.total_deductions,
    case
      when not p_include_salary then 0
      else greatest(coalesce(sal.remaining_amount, 0), 0)
    end as salary_amount,
    case when p_include_salary then sal.y end,
    case when p_include_salary then sal.m end,
    case
      when not p_include_salary                   then 'الراتب خارج هذا السند بطلبك'
      when not sal.has_row                        then 'لا يوجد مسير راتب لهذا الشهر'
      when coalesce(sal.remaining_amount, 0) <= 0
       and coalesce(sal.net_salary, 0) < 0        then 'صافي الراتب سالب — لا يُدفع منه شيء'
      when coalesce(sal.remaining_amount, 0) <= 0 then 'الراتب مدفوع سابقاً'
      else null
    end as salary_note,
    -- المستحق = التربات + اللي صرفه/أرجعه − اللي استلمه − السلف − الخصومات
    --           + متبقّي الراتب
    (t.total_trabs + c.custody_debits - c.custody_credits
      - a.total_advances - d.total_deductions
      + case
          when not p_include_salary then 0
          else greatest(coalesce(sal.remaining_amount, 0), 0)
        end) as net_amount
  from t, c, a, d, sal;
$fn$;

-- ----------------------------------------------------------------------------
-- 2) التنفيذ — نفس المنطق، والراتب بندٌ فيه
--
-- ⚠️ إضافة بارامتر تُنشئ **حِملاً زائداً** لا بديلاً، فالتوقيعات القديمة
--    تُسقَط أولاً وإلا بقيت نسخة تصفّي بلا راتب تُنادى من حيث لا ندري.
-- ----------------------------------------------------------------------------
drop function if exists fn_create_driver_settlement(uuid, date, date, date, uuid[], uuid[], text);
drop function if exists fn_create_driver_settlement(uuid, date, date, date, uuid[], uuid[], text, numeric);
drop function if exists fn_create_driver_settlement(uuid, date, date, date, uuid[], uuid[], text, numeric, boolean);

create function fn_create_driver_settlement(
  p_driver_id      uuid,
  p_from           date,
  p_to             date,
  p_settled_on     date default current_date,
  p_advance_ids    uuid[] default '{}'::uuid[],
  p_deduction_ids  uuid[] default '{}'::uuid[],
  p_notes          text default null,
  p_paid_amount    numeric default null,
  p_include_salary boolean default true
)
returns uuid
language plpgsql
as $fn$
declare
  v_preview    record;
  v_id         uuid;
  v_carried_in numeric;
  v_total_due  numeric;
  v_paid       numeric;
  v_carry_out  numeric;
begin
  if p_to < p_from then
    raise exception 'تاريخ نهاية الفترة لا يمكن أن يسبق تاريخ بدايتها';
  end if;

  select * into v_preview
  from fn_driver_settlement_preview(
    p_driver_id, p_from, p_to, p_advance_ids, p_deduction_ids, p_include_salary
  );

  v_carried_in := fn_driver_carried_balance(p_driver_id);

  if v_preview.trips_count = 0
     and v_preview.custody_credits = 0
     and v_preview.custody_debits = 0
     and v_preview.total_advances = 0
     and v_preview.total_deductions = 0
     and v_preview.salary_amount = 0
     and v_carried_in = 0 then
    raise exception 'لا يوجد ما يُصفّى في هذه الفترة — كل العناصر متصفّية بالفعل أو لا توجد حركات';
  end if;

  v_total_due := v_preview.net_amount + v_carried_in;
  v_paid      := coalesce(p_paid_amount, v_total_due);

  if v_paid < 0 then
    raise exception 'المبلغ المدفوع لا يكون سالباً';
  end if;

  if v_paid > v_total_due then
    raise exception 'المبلغ المدفوع (%) أكبر من المستحق (%) — سجّل الزيادة كسلفة',
      v_paid, v_total_due;
  end if;

  v_carry_out := v_total_due - v_paid;

  insert into driver_settlements (
    driver_id, from_date, to_date, settled_on,
    trips_count, total_trabs, custody_credits, custody_debits, driver_expenses,
    total_advances, total_deductions,
    salary_amount, salary_year, salary_month,
    carried_in, net_amount, paid_amount, carried_amount, notes
  ) values (
    p_driver_id, p_from, p_to, p_settled_on,
    v_preview.trips_count, v_preview.total_trabs,
    v_preview.custody_credits, v_preview.custody_debits, v_preview.driver_expenses,
    v_preview.total_advances, v_preview.total_deductions,
    v_preview.salary_amount, v_preview.salary_year, v_preview.salary_month,
    v_carried_in, v_total_due, v_paid, v_carry_out, p_notes
  )
  returning id into v_id;

  update trips
     set settlement_id = v_id
   where driver_id = p_driver_id
     and trip_date between p_from and p_to
     and settlement_id is null
     and (status <> 'cancelled' or should_count_cancelled());

  update driver_custody_entries
     set settlement_id = v_id
   where driver_id = p_driver_id
     and date between p_from and p_to
     and settlement_id is null;

  update driver_advances
     set settle_against = 'trabs', settlement_id = v_id
   where driver_id = p_driver_id
     and settlement_id is null
     and id = any(p_advance_ids);

  update driver_deductions
     set settle_against = 'trabs', settlement_id = v_id
   where driver_id = p_driver_id
     and settlement_id is null
     and id = any(p_deduction_ids);

  -- الراتب يصير مدفوعاً بهذا السند. والجمع لا الإسناد: المأخوذ هو المتبقّي
  -- وحده، فمن دُفع له نصفه سابقاً يكتمل هنا ولا يُحتسب مرّتين.
  if v_preview.salary_amount > 0 then
    update salaries
       set paid_amount  = paid_amount + v_preview.salary_amount,
           payment_date = p_settled_on,
           updated_at   = now()
     where driver_id = p_driver_id
       and year  = v_preview.salary_year
       and month = v_preview.salary_month;
  end if;

  if v_carried_in > 0 then
    update driver_settlements
       set carry_settlement_id = v_id
     where driver_id = p_driver_id
       and carried_amount > 0
       and carry_settlement_id is null
       and id <> v_id;
  end if;

  return v_id;
end
$fn$;

-- ----------------------------------------------------------------------------
-- 3) الحذف — يُعيد الراتب غير مدفوع (امتداد لحارس 0066)
-- ----------------------------------------------------------------------------
create or replace function fn_delete_driver_settlement(p_settlement_id uuid)
returns void
language plpgsql
as $fn$
declare
  v_st           record;
  v_carried_into text;
begin
  select * into v_st from driver_settlements where id = p_settlement_id;

  if v_st.id is null then
    raise exception 'التصفية غير موجودة — ربما حُذفت من قبل';
  end if;

  select later.settlement_number into v_carried_into
  from driver_settlements later
  where later.id = v_st.carry_settlement_id;

  if v_carried_into is not null then
    raise exception 'لا يمكن إلغاء هذه التصفية: متبقّيها دخل في التصفية % — ألغِ الأحدث أولاً', v_carried_into;
  end if;

  -- السلوك الأصلي (0013): السلف والخصومات ترجع لدلو الراتب
  update driver_advances
     set settle_against = 'salary', settlement_id = null
   where settlement_id = p_settlement_id;

  update driver_deductions
     set settle_against = 'salary', settlement_id = null
   where settlement_id = p_settlement_id;

  update trips
     set settlement_id = null
   where settlement_id = p_settlement_id;

  update driver_custody_entries
     set settlement_id = null
   where settlement_id = p_settlement_id;

  -- 0068: ما دفعه السند من الراتب يعود غير مدفوع
  if coalesce(v_st.salary_amount, 0) > 0
     and v_st.salary_year is not null
     and v_st.salary_month is not null then
    update salaries
       set paid_amount = greatest(paid_amount - v_st.salary_amount, 0),
           updated_at  = now()
     where driver_id = v_st.driver_id
       and year  = v_st.salary_year
       and month = v_st.salary_month;
  end if;

  update driver_settlements
     set carry_settlement_id = null
   where carry_settlement_id = p_settlement_id;

  delete from driver_settlements where id = p_settlement_id;
end
$fn$;

-- ----------------------------------------------------------------------------
-- 4) إقفال الشهر — لا يدفع الراتب مرّتين
--
-- 🔑 صار السند نفسه يدفع الراتب، فالمسار المستقل لم يبقَ له موضع إلا حين
--    يُطلب الراتب **بلا** تصفية تربات. ولولا ذلك لدُفع مرّتين: مرّة في
--    السند ومرّة بالإسناد المباشر.
-- ----------------------------------------------------------------------------
create or replace function fn_month_close_apply(
  p_driver_ids   uuid[],
  p_from         date,
  p_to           date,
  p_settled_on   date default current_date,
  p_settle_trabs boolean default true,
  p_pay_salary   boolean default true,
  p_notes        text default null
)
returns table (
  driver_id      uuid,
  driver_name    text,
  settlement_id  uuid,
  trab_amount    numeric,
  salary_amount  numeric,
  trab_note      text,
  salary_note    text
)
language plpgsql
as $fn$
declare
  v_driver   record;
  v_id       uuid;
  v_trab     numeric;
  v_salary   numeric;
  v_tnote    text;
  v_snote    text;
  v_year     int := extract(year  from p_from)::int;
  v_month    int := extract(month from p_from)::int;
  v_net      numeric;
  v_adv_ids  uuid[];
  v_ded_ids  uuid[];
  v_row      record;
begin
  if p_to < p_from then
    raise exception 'تاريخ نهاية الفترة لا يمكن أن يسبق تاريخ بدايتها';
  end if;

  if coalesce(array_length(p_driver_ids, 1), 0) = 0 then
    raise exception 'لم يُحدَّد أي سائق';
  end if;

  for v_driver in
    select d.id, d.name from drivers d where d.id = any(p_driver_ids) order by d.name
  loop
    v_id     := null;
    v_trab   := 0;
    v_salary := 0;
    v_tnote  := null;
    v_snote  := null;

    -- --- التربات والعهدة (والراتب معها حين يُطلب)
    if p_settle_trabs then
      begin
        select coalesce(array_agg(a.id), '{}'::uuid[]) into v_adv_ids
        from driver_advances a
        where a.driver_id = v_driver.id
          and a.date between p_from and p_to
          and a.settlement_id is null;

        select coalesce(array_agg(x.id), '{}'::uuid[]) into v_ded_ids
        from driver_deductions x
        where x.driver_id = v_driver.id
          and x.date between p_from and p_to
          and x.settlement_id is null;

        v_id := fn_create_driver_settlement(
          v_driver.id, p_from, p_to, p_settled_on,
          v_adv_ids, v_ded_ids,
          coalesce(p_notes, 'إقفال شهر ' || to_char(p_from, 'YYYY-MM')),
          null,
          p_pay_salary
        );

        select * into v_row from driver_settlements where id = v_id;
        -- التربات وحدها في عمودها، والراتب في عموده — فلا يُجمع مرّتين
        v_trab   := coalesce(v_row.net_amount, 0) - coalesce(v_row.salary_amount, 0);
        v_salary := coalesce(v_row.salary_amount, 0);

        v_tnote := 'تمت التصفية';
        if p_pay_salary then
          v_snote := case
            when v_salary > 0 then 'دُفع ضمن سند التصفية'
            else 'لا متبقّي من الراتب لهذا الشهر'
          end;
        else
          v_snote := 'لم يُطلب';
        end if;
      exception
        when others then
          -- «لا يوجد ما يُصفّى» وغيرها: يُذكر ولا يُسقط بقية السائقين
          v_tnote := sqlerrm;
      end;
    else
      v_tnote := 'لم تُطلب';
    end if;

    -- --- الراتب وحده: المسار المستقل حين لا تُطلب تصفية تربات
    if p_pay_salary and not p_settle_trabs then
      begin
        select v.net_salary into v_net
        from v_salary_statements v
        where v.driver_id = v_driver.id and v.year = v_year and v.month = v_month;

        if v_net is null then
          v_snote := 'لا يوجد راتب مسجَّل لهذا الشهر — ولّد الرواتب أولاً';
        else
          v_salary := greatest(coalesce(v_net, 0), 0);

          update salaries
             set paid_amount  = v_salary,
                 payment_date = p_settled_on,
                 updated_at   = now()
           where driver_id = v_driver.id and year = v_year and month = v_month;

          v_snote := case
            when v_net < 0 then 'الصافي سالب — لم يُدفع شيء'
            else 'سُجّل الراتب مدفوعاً'
          end;
        end if;
      exception
        when others then
          v_snote := sqlerrm;
      end;
    end if;

    driver_id     := v_driver.id;
    driver_name   := v_driver.name;
    settlement_id := v_id;
    trab_amount   := v_trab;
    salary_amount := v_salary;
    trab_note     := v_tnote;
    salary_note   := v_snote;
    return next;
  end loop;
end
$fn$;

-- ----------------------------------------------------------------------------
-- 5) معاينة الإقفال — الصافي بلا راتب، فالراتب عمودٌ مستقل في الشاشة
--
-- بغير هذا الطرح كان الراتب يُحسب مرّتين أمام المستخدم: مرّة داخل
-- `trab_net` بعدما صار السند يضمّه، ومرّة في عمود الراتب.
-- ----------------------------------------------------------------------------
drop function if exists fn_month_close_preview(uuid[], date, date);

create function fn_month_close_preview(
  p_driver_ids uuid[],
  p_from date,
  p_to   date
)
returns table (
  driver_id        uuid,
  driver_name      text,
  employment_type  text,
  trips_count      bigint,
  total_trabs      numeric,
  custody_balance  numeric,
  open_advances    numeric,
  open_deductions  numeric,
  trab_net         numeric,
  salary_net       numeric,
  salary_paid      numeric,
  has_salary_row   boolean
)
language sql stable
as $fn$
  select
    d.id,
    d.name,
    d.employment_type::text,
    coalesce(pv.trips_count, 0),
    coalesce(pv.total_trabs, 0),
    coalesce(pv.custody_credits, 0) - coalesce(pv.custody_debits, 0),
    adv.total,
    ded.total,
    coalesce(pv.net_amount, 0) - coalesce(pv.salary_amount, 0),
    coalesce(sal.net_salary, 0),
    coalesce(sal.paid_amount, 0),
    (sal.driver_id is not null)
  from drivers d
  left join lateral (
    select
      coalesce(array_agg(a.id), '{}'::uuid[]) as ids,
      coalesce(sum(a.amount), 0)              as total
    from driver_advances a
    where a.driver_id = d.id
      and a.date between p_from and p_to
      and a.settlement_id is null
  ) adv on true
  left join lateral (
    select
      coalesce(array_agg(x.id), '{}'::uuid[]) as ids,
      coalesce(sum(x.amount), 0)              as total
    from driver_deductions x
    where x.driver_id = d.id
      and x.date between p_from and p_to
      and x.settlement_id is null
  ) ded on true
  left join lateral fn_driver_settlement_preview(
    d.id, p_from, p_to, adv.ids, ded.ids, true
  ) pv on true
  left join lateral (
    select v.driver_id, v.net_salary, v.paid_amount
    from v_salary_statements v
    where v.driver_id = d.id
      and v.year  = extract(year  from p_from)::int
      and v.month = extract(month from p_from)::int
  ) sal on true
  where d.id = any(p_driver_ids)
  order by d.name;
$fn$;

notify pgrst, 'reload schema';
