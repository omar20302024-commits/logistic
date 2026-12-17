import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { listDriverAliases } from "../alias-actions";
import { DriverAliasesManager } from "@/components/drivers/DriverAliasesManager";
import { ErrorBanner } from "@/components/ui/ErrorBanner";

// أسماء السائقين البديلة (0071) — مراجعة ما تعلّمه النظام وتصحيحه.
//
// ⚠️ وجود هذه الشاشة شرطُ أمانٍ لا ترفٌ: ربطٌ خاطئ يتكرّر صامتاً كل
//    مزامنة، فلا بدّ من مكانٍ يُرى فيه ويُصحَّح.

export default async function DriverAliasesPage() {
  const supabase = await createClient();

  const [{ rows, error }, { data: drivers }] = await Promise.all([
    listDriverAliases(),
    supabase.from("drivers").select("id, name").order("name"),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/drivers"
          className="mb-2 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900"
        >
          <ArrowRight size={15} />
          العودة للسائقين
        </Link>
        <h1 className="text-xl font-bold text-zinc-900">أسماء السائقين البديلة</h1>
        <p className="text-sm text-zinc-500">
          الأسماء كما تأتي من أودو أو من ملفات العملاء، ومَن تُقابل من سائقيك. يتعلّمها
          النظام حين تربطها بنفسك في شاشة الاستيراد.
        </p>
      </div>

      <ErrorBanner
        error={error ? { message: error } : null}
        hint="تأكد من تشغيل ملف SQL رقم 0071 (أسماء السائقين البديلة)."
      />

      <DriverAliasesManager
        rows={rows}
        drivers={(drivers ?? []) as { id: string; name: string }[]}
      />
    </div>
  );
}
