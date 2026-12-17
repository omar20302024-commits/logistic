"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { normalizeArabic } from "@/lib/arabic";

/**
 * أسماء السائقين البديلة (0071) — النظام يتعلّم الاسم مرّةً فلا يسأل بعدها.
 *
 * 🔑 لا يتعلّم من نفسه: لا يُسجَّل ربطٌ إلا حين **يختار المستخدم** السائق
 *    صراحةً في شاشة المعاينة. فلا تُخلق روابط من العدم، ولا يُخمَّن اسمٌ
 *    على اسم.
 *
 * ⚠️ والتصحيح أهمّ من التسجيل: اسمٌ ارتبط بسائقٍ خطأً يتكرّر خطؤه كل مرة
 *    بعدها صامتاً. فأيّ اختيارٍ لاحق **ينقل** الربط لا يُضيف ربطاً ثانياً،
 *    والشاشة تُظهر أن الصفّ رُبط باسم بديل كي يُرى الخطأ لا يختفي.
 */

export type ActionResult = { error: string | null };

export type DriverAlias = {
  id: string;
  driver_id: string;
  alias: string;
  source: string | null;
  created_at: string;
};

const MISSING = "شغّل ملف SQL رقم 0071 (أسماء السائقين البديلة) ثم أعد المحاولة";

function isMissingTable(message: string | undefined): boolean {
  return /driver_name_aliases|odoo_partner_id/.test(message ?? "");
}

/**
 * تسجيل الأسماء التي ربطها المستخدم في هذه الدفعة.
 *
 * يُستدعى عند تأكيد الاستيراد، فما وصل هنا هو ما وافق عليه المستخدم
 * ورآه في المعاينة — لا ما خمّنه النظام.
 */
export async function rememberDriverAliases(
  pairs: { name: string; driverId: string; odooPartnerId?: number | null; source?: string }[]
): Promise<ActionResult & { learned?: number }> {
  const cleaned = pairs
    .map((p) => ({
      alias: p.name.trim(),
      normalized: normalizeArabic(p.name),
      driverId: p.driverId,
      odooPartnerId: p.odooPartnerId ?? null,
      source: p.source ?? "file",
    }))
    .filter((p) => p.alias && p.normalized && p.driverId);

  if (cleaned.length === 0) return { error: null, learned: 0 };

  const supabase = await createClient();

  // اسمٌ واحد لكل سائق في الدفعة الواحدة — والأخير يغلب
  const byNormalized = new Map<string, (typeof cleaned)[number]>();
  for (const p of cleaned) byNormalized.set(p.normalized, p);
  const rows = Array.from(byNormalized.values());

  const { error } = await supabase.from("driver_name_aliases").upsert(
    rows.map((p) => ({
      driver_id: p.driverId,
      alias: p.alias,
      normalized: p.normalized,
      source: p.source,
    })),
    // ⚠️ على `normalized` وحده: الاسم نفسه لا يقود إلى سائقَين، والتصحيح
    //    اللاحق ينقل الربط بدل أن يضيف ثانياً يناقضه
    { onConflict: "normalized" }
  );

  if (error) {
    return { error: isMissingTable(error.message) ? MISSING : "تعذّر حفظ الأسماء البديلة" };
  }

  // ورقم أودو على السائق نفسه — الرابط الذي لا يكسره تغيير الاسم
  for (const p of rows) {
    if (!p.odooPartnerId) continue;
    await supabase
      .from("drivers")
      .update({ odoo_partner_id: p.odooPartnerId })
      .eq("id", p.driverId)
      .is("odoo_partner_id", null);
  }

  revalidatePath("/drivers");
  return { error: null, learned: rows.length };
}

/** كل الأسماء البديلة — لشاشة الإدارة */
export async function listDriverAliases(): Promise<{
  rows: (DriverAlias & { driver_name: string })[];
  error: string | null;
}> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("driver_name_aliases")
    .select("id, driver_id, alias, source, created_at, drivers(name)")
    .order("alias");

  if (error) {
    return { rows: [], error: isMissingTable(error.message) ? MISSING : "تعذّر قراءة الأسماء البديلة" };
  }

  const rows = (data ?? []).map((r) => {
    const rel = r.drivers as unknown as { name?: string } | { name?: string }[] | null;
    const driverName = Array.isArray(rel) ? rel[0]?.name : rel?.name;
    return {
      id: r.id as string,
      driver_id: r.driver_id as string,
      alias: r.alias as string,
      source: (r.source as string | null) ?? null,
      created_at: r.created_at as string,
      driver_name: driverName ?? "—",
    };
  });

  return { rows, error: null };
}

/** تحويل اسمٍ بديل إلى سائق آخر — تصحيح ربطٍ خاطئ */
export async function reassignDriverAlias(
  aliasId: string,
  driverId: string
): Promise<ActionResult> {
  if (!driverId) return { error: "اختر السائق الصحيح" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("driver_name_aliases")
    .update({ driver_id: driverId })
    .eq("id", aliasId);

  if (error) return { error: "تعذّر تغيير الربط" };

  revalidatePath("/drivers/aliases");
  revalidatePath("/drivers");
  return { error: null };
}

/** حذف ربط — فيعود النظام يسأل عن هذا الاسم في المرة القادمة */
export async function deleteDriverAlias(aliasId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.from("driver_name_aliases").delete().eq("id", aliasId);

  if (error) return { error: "تعذّر حذف الربط" };

  revalidatePath("/drivers/aliases");
  revalidatePath("/drivers");
  return { error: null };
}
