"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { normalizeArabic } from "@/lib/arabic";

/**
 * أسماء العملاء البديلة (0075) — النظام يتعلّم الاسم مرّةً فلا يسأل بعدها.
 *
 * 🔑 لا يتعلّم من نفسه: لا يُسجَّل ربطٌ إلا حين **يختار المستخدم** العميل
 *    صراحةً في شاشة المعاينة. فلا تُخلق روابط من العدم، ولا يُخمَّن اسمٌ
 *    على اسم.
 *
 * ⚠️ وخطأ العميل أثقل من خطأ السائق: هذا يمسّ فاتورةً وإيراداً لا ترباً.
 *    فأيّ اختيارٍ لاحق **ينقل** الربط لا يُضيف ربطاً ثانياً، وشاشة
 *    `/companies/aliases` تُظهر كل ربطٍ كي يُرى الخطأ لا يختفي.
 */

export type ActionResult = { error: string | null };

export type CompanyAlias = {
  id: string;
  company_id: string;
  alias: string;
  source: string | null;
  created_at: string;
};

const MISSING = "شغّل ملف SQL رقم 0075 (أسماء العملاء البديلة) ثم أعد المحاولة";

function isMissingTable(message: string | undefined): boolean {
  return /company_name_aliases|odoo_partner_id/.test(message ?? "");
}

/**
 * تسجيل الأسماء التي ربطها المستخدم في هذه الدفعة.
 *
 * يُستدعى عند تأكيد الاستيراد، فما وصل هنا هو ما وافق عليه المستخدم
 * ورآه في المعاينة — لا ما خمّنه النظام.
 */
export async function rememberCompanyAliases(
  pairs: { name: string; companyId: string; odooPartnerId?: number | null; source?: string }[]
): Promise<ActionResult & { learned?: number }> {
  const cleaned = pairs
    .map((p) => ({
      alias: p.name.trim(),
      normalized: normalizeArabic(p.name),
      companyId: p.companyId,
      odooPartnerId: p.odooPartnerId ?? null,
      source: p.source ?? "file",
    }))
    .filter((p) => p.alias && p.normalized && p.companyId);

  if (cleaned.length === 0) return { error: null, learned: 0 };

  const supabase = await createClient();

  // اسمٌ واحد لكل عميل في الدفعة الواحدة — والأخير يغلب
  const byNormalized = new Map<string, (typeof cleaned)[number]>();
  for (const p of cleaned) byNormalized.set(p.normalized, p);
  const rows = Array.from(byNormalized.values());

  const { error } = await supabase.from("company_name_aliases").upsert(
    rows.map((p) => ({
      company_id: p.companyId,
      alias: p.alias,
      normalized: p.normalized,
      source: p.source,
    })),
    // ⚠️ على `normalized` وحده: الاسم نفسه لا يقود إلى عميلَين، والتصحيح
    //    اللاحق ينقل الربط بدل أن يضيف ثانياً يناقضه
    { onConflict: "normalized" }
  );

  if (error) {
    return { error: isMissingTable(error.message) ? MISSING : "تعذّر حفظ أسماء العملاء البديلة" };
  }

  // ورقم أودو على العميل نفسه — الرابط الذي لا يكسره تغيير الاسم
  for (const p of rows) {
    if (!p.odooPartnerId) continue;
    await supabase
      .from("companies")
      .update({ odoo_partner_id: p.odooPartnerId })
      .eq("id", p.companyId)
      .is("odoo_partner_id", null);
  }

  revalidatePath("/companies");
  return { error: null, learned: rows.length };
}

/** كل الأسماء البديلة — لشاشة الإدارة */
export async function listCompanyAliases(): Promise<{
  rows: (CompanyAlias & { company_name: string })[];
  error: string | null;
}> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("company_name_aliases")
    .select("id, company_id, alias, source, created_at, companies(name)")
    .order("alias");

  if (error) {
    return { rows: [], error: isMissingTable(error.message) ? MISSING : "تعذّر قراءة أسماء العملاء البديلة" };
  }

  const rows = (data ?? []).map((r) => {
    const rel = r.companies as unknown as { name?: string } | { name?: string }[] | null;
    const companyName = Array.isArray(rel) ? rel[0]?.name : rel?.name;
    return {
      id: r.id as string,
      company_id: r.company_id as string,
      alias: r.alias as string,
      source: (r.source as string | null) ?? null,
      created_at: r.created_at as string,
      company_name: companyName ?? "—",
    };
  });

  return { rows, error: null };
}

/** تحويل اسمٍ بديل إلى عميل آخر — تصحيح ربطٍ خاطئ */
export async function reassignCompanyAlias(
  aliasId: string,
  companyId: string
): Promise<ActionResult> {
  if (!companyId) return { error: "اختر العميل الصحيح" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("company_name_aliases")
    .update({ company_id: companyId })
    .eq("id", aliasId);

  if (error) return { error: "تعذّر تغيير الربط" };

  revalidatePath("/companies/aliases");
  revalidatePath("/companies");
  return { error: null };
}

/** حذف ربط — فيعود النظام يسأل عن هذا الاسم في المرة القادمة */
export async function deleteCompanyAlias(aliasId: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.from("company_name_aliases").delete().eq("id", aliasId);

  if (error) return { error: "تعذّر حذف الربط" };

  revalidatePath("/companies/aliases");
  revalidatePath("/companies");
  return { error: null };
}
