"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { settingsSchema } from "@/lib/validation/settings";

export type ActionResult = { error: string | null };

export async function updateSettings(input: unknown): Promise<ActionResult> {
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "بيانات غير صحيحة" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("settings")
    .update({
      org_name: parsed.data.org_name,
      org_phone: parsed.data.org_phone || null,
      org_address: parsed.data.org_address || null,
      reviewed_by: parsed.data.reviewed_by || "",
      currency_code: parsed.data.currency_code,
      currency_symbol: parsed.data.currency_symbol,
      count_cancelled_trips_in_profit: parsed.data.count_cancelled_trips_in_profit,
    })
    .eq("id", true);

  if (error) return { error: "حدث خطأ أثناء حفظ الإعدادات" };

  revalidatePath("/", "layout");
  return { error: null };
}

/**
 * تغيير كلمة مرور الحساب الحالي.
 *
 * 🔒 بجلسة المستخدم نفسه لا بمفتاح خدمة: الدالة تعمل على **الحساب
 *    الداخل الآن** وحده، فلا يلزم مفتاحٌ إداري ولا يوجد في النظام أصلاً.
 *
 * 🔒 ولا تُسجَّل كلمة المرور في أي مكان: لا تُكتب في قاعدة البيانات ولا
 *    في سجلّ ولا تُعاد في رسالة. تُمرَّر إلى Supabase وتنتهي.
 */
export async function changePassword(
  newPassword: string,
  confirmPassword: string
): Promise<ActionResult> {
  const pw = String(newPassword ?? "");

  if (pw.length < 8) {
    return { error: "كلمة المرور لا تقل عن 8 أحرف" };
  }
  if (pw !== String(confirmPassword ?? "")) {
    return { error: "كلمتا المرور غير متطابقتين" };
  }

  const supabase = await createClient();

  // لا يُغيَّر شيء لمن لا جلسة له — وبدون هذا الفحص تأتي رسالة Supabase
  // غامضة بدل سببٍ مفهوم
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "انتهت الجلسة — سجّل الدخول ثم أعد المحاولة" };

  const { error } = await supabase.auth.updateUser({ password: pw });

  if (error) {
    // رسالة Supabase قد تذكر سياسة كلمات المرور، وهي مفيدة للمستخدم
    return { error: error.message || "تعذّر تغيير كلمة المرور" };
  }

  return { error: null };
}
