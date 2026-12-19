-- ============================================================================
-- 0074 — تسجيل دفع الرواتب لمجموعة سائقين دفعةً واحدة
-- ============================================================================
--
-- 🔒 تُعدَّل `paid_amount` و`payment_date` في صفوف الرواتب المحدَّدة وحدها.
--    لا جدول يُمَس، ولا رحلة، ولا تصفية، ولا يُنشأ صفٌّ جديد.
--
-- الحاجة: شهرٌ صُرف فعلاً ولم يُسجَّل دفعه يظهر **متأخراً** في كشف
-- المستحقات (§77)، وتسجيله سائقاً سائقاً من نافذة التعديل عملٌ لا ينتهي.
--
-- 🔑 والمدفوع يُسنَد إلى **صافي الراتب** لا يُجمع عليه: إعادة التشغيل لا
--    تضاعف شيئاً، ومن دُفع له نصفه سابقاً يكتمل هنا ولا يُحتسب مرّتين.
--    (وهذا يخالف `fn_create_driver_settlement` التي **تجمع** عمداً، لأن
--    السند يدفع المتبقّي وحده لا الصافي كلّه.)
--
-- ⚠️ والصافي السالب يصير صفراً: صافٍ سالب يعني أن المستحق **على** السائق
--    لا له، فلا يُدفع شيء — والقيد يمنع `paid_amount` سالباً أصلاً.
--
-- 📌 ولا تُمسّ الصفوف المدفوعة بالكامل: إعادة الضغط لا تغيّر تاريخ دفعٍ
--    سُجّل من قبل، فالتاريخ شهادةٌ على ما جرى.
--
-- الملف قابل لإعادة التشغيل بأمان.
-- ----------------------------------------------------------------------------

drop function if exists fn_pay_salaries(uuid[], int, int, date);

create function fn_pay_salaries(
  p_salary_ids uuid[],
  p_paid_on    date default current_date
)
returns table (
  paid_count   bigint,
  paid_total   numeric,
  skipped_count bigint
)
language plpgsql
as $fn$
declare
  v_paid_count  bigint := 0;
  v_paid_total  numeric := 0;
  v_skipped     bigint := 0;
begin
  if coalesce(array_length(p_salary_ids, 1), 0) = 0 then
    raise exception 'لم يُحدَّد أي راتب';
  end if;

  with target as (
    select
      v.id,
      greatest(coalesce(v.net_salary, 0), 0) as net,
      coalesce(v.remaining_amount, 0)        as remaining
    from v_salary_statements v
    where v.id = any(p_salary_ids)
  ),
  payable as (
    -- المتبقّي الموجب وحده: المدفوع بالكامل لا يُمَس
    select id, net from target where remaining > 0.005
  ),
  done as (
    update salaries s
       set paid_amount  = p.net,
           payment_date = p_paid_on,
           updated_at   = now()
      from payable p
     where s.id = p.id
    returning s.id, p.net
  )
  select
    (select count(*) from done),
    (select coalesce(sum(net), 0) from done),
    (select count(*) from target) - (select count(*) from payable)
  into v_paid_count, v_paid_total, v_skipped;

  paid_count    := v_paid_count;
  paid_total    := v_paid_total;
  skipped_count := v_skipped;
  return next;
end
$fn$;

notify pgrst, 'reload schema';
