"use server";

import { createClient } from "@/lib/supabase/server";
import { fetchOdooTrips } from "@/lib/odoo/trips";
import { OdooError, readOdooConfig } from "@/lib/odoo/client";
import type { ParsedTripRow } from "@/lib/import/parseTripsFile";

/**
 * مزامنة الرحلات من أودو.
 *
 * 🔒 بيانات الدخول لا تغادر الخادم: هذا الملف `use server`، وما يصل
 *    المتصفح هو الرحلات وحدها — لا رابط ولا بريد ولا كلمة مرور.
 *
 * 🔑 منع التكرار برقم سجلّ أودو (`odoo:<db>:<id>`) لا بترقيم متحرّك.
 *    وهذا الفرق هو الدرس المكلف من مزامنة جوجل شيت (§45): هناك كان
 *    الرقم موضعياً فيتغيّر بحذف صف، فتُظنّ الرحلات القديمة جديدة.
 *
 * ⚠️ والفحص **يفشل بالرفض لا بالصمت**: لو تعذّر سؤال قاعدة البيانات عمّا
 *    استُورد، لا نُكمل بافتراض «كلها جديدة» — فذاك يضاعف الرحلات.
 */

export type OdooPreviewResult =
  | {
      ok: true;
      rows: ParsedTripRow[];
      model: string;
      missingFields: string[];
      mapping: { key: string; field: string; label: string }[];
      numericFields: { field: string; label: string; type: string }[];
      newCount: number;
      alreadyCount: number;
      companyNames: string[];
      driverNames: string[];
    }
  | { ok: false; error: string };

export async function getOdooPreview(
  from: string,
  to: string
): Promise<OdooPreviewResult> {
  if (!from || !to) return { ok: false, error: "حدّد الفترة أولاً" };
  if (to < from) return { ok: false, error: "تاريخ النهاية قبل البداية" };

  let fetched;
  try {
    fetched = await fetchOdooTrips(from, to);
  } catch (e) {
    if (e instanceof OdooError) return { ok: false, error: e.message };
    return { ok: false, error: "تعذّر الاتصال بأودو — راجع الرابط وبيانات الدخول" };
  }

  const { rows, sourceKeys, model, missingFields, mapping, numericFields } = fetched;
  if (rows.length === 0) {
    return { ok: false, error: "لا توجد رحلات في هذه الفترة داخل أودو" };
  }

  // ما استُورد سابقاً — على دفعات، فالرابط لا يحتمل آلاف المفاتيح دفعةً
  const supabase = await createClient();
  const CHUNK = 150;
  const existing = new Set<string>();

  for (let i = 0; i < sourceKeys.length; i += CHUNK) {
    const slice = sourceKeys.slice(i, i + CHUNK);
    const { data, error } = await supabase
      .from("trips")
      .select("source_key")
      .in("source_key", slice);

    if (error) {
      return {
        ok: false,
        error:
          "تعذّر فحص ما استُورد سابقاً — لا تستورد وأعد المحاولة (الاستيراد الآن قد يكرّر الرحلات)",
      };
    }
    for (const t of data ?? []) existing.add(t.source_key as string);
  }

  const marked = rows.map((r, i) => ({
    ...r,
    sourceKey: sourceKeys[i],
    alreadyImported: existing.has(sourceKeys[i]),
  }));

  const fresh = marked.filter((r) => !r.alreadyImported);

  return {
    ok: true,
    rows: marked,
    model,
    missingFields,
    mapping,
    numericFields,
    newCount: fresh.length,
    alreadyCount: marked.length - fresh.length,
    companyNames: [...new Set(fresh.map((r) => r.companyName).filter((c): c is string => !!c))],
    driverNames: [...new Set(fresh.map((r) => r.driverName).filter(Boolean))],
  };
}

/**
 * هل ضُبطت إعدادات أودو على الاستضافة؟ — للشاشة، بلا كشف أي قيمة.
 *
 * ويُرجع معها **بيئة النشر** التي تقرأ الآن: متغيّرٌ مضبوط على Production
 * لا يصل نشراً تجريبياً (Preview)، فتبدو الإعدادات «ناقصة» وهي مضبوطة.
 * وقول البيئة يحسم هذا الالتباس بدل تخمينه.
 */
export async function getOdooStatus(): Promise<{
  ready: boolean;
  missing: string[];
  deployEnv: string;
}> {
  const { config, missing } = readOdooConfig();
  return {
    ready: !!config,
    missing,
    deployEnv: (process.env.VERCEL_ENV ?? "").trim() || "محلّي",
  };
}
