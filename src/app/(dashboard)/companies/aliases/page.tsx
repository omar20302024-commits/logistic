import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { listCompanyAliases } from "../alias-actions";
import { CompanyAliasesManager } from "@/components/companies/CompanyAliasesManager";
import { ErrorBanner } from "@/components/ui/ErrorBanner";

// أسماء العملاء البديلة (0075) — مراجعة ما تعلّمه النظام وتصحيحه.
//
// ⚠️ وجود هذه الشاشة شرطُ أمانٍ لا ترفٌ: ربطٌ خاطئ يتكرّر صامتاً كل
//    مزامنة، وهو هنا يمسّ فاتورةً وإيراداً لا ترباً.

export default async function CompanyAliasesPage() {
  const supabase = await createClient();

  const [{ rows, error }, { data: companies }] = await Promise.all([
    listCompanyAliases(),
    supabase.from("companies").select("id, name").order("name"),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/companies"
          className="mb-2 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900"
        >
          <ArrowRight size={15} />
          العودة للشركات
        </Link>
        <h1 className="text-xl font-bold text-zinc-900">أسماء العملاء البديلة</h1>
        <p className="text-sm text-zinc-500">
          الأسماء كما تأتي من أودو أو من ملفات الاستيراد، ومَن تُقابل من عملائك.
          يتعلّمها النظام حين تربطها بنفسك في شاشة الاستيراد.
        </p>
      </div>

      <ErrorBanner
        error={error ? { message: error } : null}
        hint="تأكد من تشغيل ملف SQL رقم 0075 (أسماء العملاء البديلة)."
      />

      <CompanyAliasesManager
        rows={rows}
        companies={(companies ?? []) as { id: string; name: string }[]}
      />
    </div>
  );
}
