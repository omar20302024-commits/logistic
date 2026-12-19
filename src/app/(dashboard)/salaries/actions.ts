"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { salarySchema } from "@/lib/validation/salary";

export type ActionResult = { error: string | null };

export async function createSalary(input: unknown): Promise<ActionResult> {
  const parsed = salarySchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "بيانات غير صحيحة" };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("salaries").insert({
    driver_id: parsed.data.driver_id,
    month: parsed.data.month,
    year: parsed.data.year,
    basic_salary: parsed.data.basic_salary,
    paid_amount: parsed.data.paid_amount,
    payment_date: parsed.data.payment_date || null,
    notes: parsed.data.notes || null,
  });

  if (error) {
    if (error.code === "23505") {
      return { error: "يوجد بالفعل راتب مسجَّل لهذا السائق في هذا الشهر والسنة" };
    }
    return { error: "حدث خطأ أثناء إضافة الراتب" };
  }

  revalidatePath("/salaries");
  revalidatePath("/dashboard");
  return { error: null };
}

export async function updateSalary(id: string, input: unknown): Promise<ActionResult> {
  const parsed = salarySchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "بيانات غير صحيحة" };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("salaries")
    .update({
      driver_id: parsed.data.driver_id,
      month: parsed.data.month,
      year: parsed.data.year,
      basic_salary: parsed.data.basic_salary,
      paid_amount: parsed.data.paid_amount,
      payment_date: parsed.data.payment_date || null,
      notes: parsed.data.notes || null,
    })
    .eq("id", id);

  if (error) {
    if (error.code === "23505") {
      return { error: "يوجد بالفعل راتب مسجَّل لهذا السائق في هذا الشهر والسنة" };
    }
    return { error: "حدث خطأ أثناء تعديل الراتب" };
  }

  revalidatePath("/salaries");
  revalidatePath("/dashboard");
  return { error: null };
}

export async function deleteSalary(id: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.from("salaries").delete().eq("id", id);

  if (error) return { error: "حدث خطأ أثناء حذف الراتب" };

  revalidatePath("/salaries");
  revalidatePath("/dashboard");
  return { error: null };
}

/**
 * ينشئ سجل راتب لكل سائق داخلي نشط معيَّن قبل نهاية الشهر — حتى لو لم تكن له
 * أي رحلة، لأن الراتب مصروف شهري مستقل عن الرحلات (قاعدة #4).
 *
 * آمن للتكرار: الموجود يُترك كما هو والناقص يُضاف، فالضغط مرتين لا يضاعف شيئاً.
 */
export async function generateMonthSalaries(
  year: number,
  month: number
): Promise<ActionResult & { created?: number }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_generate_month_salaries", {
    p_year: year,
    p_month: month,
  });

  if (error) {
    return { error: "تعذّر توليد الرواتب — تأكد من تشغيل ملف SQL رقم 0016" };
  }

  revalidatePath("/salaries");
  revalidatePath("/dashboard");
  return { error: null, created: (data as number) ?? 0 };
}

/**
 * تسجيل دفع الرواتب لمجموعة دفعةً واحدة (0074).
 *
 * 🔑 المنطق في قاعدة البيانات: `fn_pay_salaries` تُسنِد المدفوع إلى
 *    الصافي ولا تجمع عليه، فإعادة الضغط لا تضاعف شيئاً. والمدفوع
 *    بالكامل لا يُمَس فلا يُستبدل تاريخ دفعٍ سُجّل من قبل.
 *
 * ⚠️ وهذا **تسجيلٌ لما صُرف** لا صرفٌ جديد: النظام لا يحرّك مالاً.
 */
export async function paySalariesBulk(
  salaryIds: string[],
  paidOn: string
): Promise<ActionResult & { paid?: number; total?: number; skipped?: number }> {
  const ids = salaryIds.filter(Boolean);
  if (ids.length === 0) return { error: "لم تحدّد أي راتب" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("fn_pay_salaries", {
      p_salary_ids: ids,
      p_paid_on: paidOn || new Date().toISOString().slice(0, 10),
    })
    .single();

  if (error) {
    if (error.code === "PGRST202") {
      return { error: "شغّل ملف SQL رقم 0074 (تسجيل دفع الرواتب) ثم أعد المحاولة" };
    }
    return { error: error.message || "تعذّر تسجيل الدفع" };
  }

  const row = data as { paid_count: number; paid_total: number; skipped_count: number };

  revalidatePath("/salaries");
  revalidatePath("/reports/monthly-dues");
  revalidatePath("/statement");
  return {
    error: null,
    paid: Number(row?.paid_count ?? 0),
    total: Number(row?.paid_total ?? 0),
    skipped: Number(row?.skipped_count ?? 0),
  };
}
