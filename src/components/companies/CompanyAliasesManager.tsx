"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Trash2, Search, Building2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatNumber } from "@/lib/format";
import {
  deleteCompanyAlias,
  reassignCompanyAlias,
  type CompanyAlias,
} from "@/app/(dashboard)/companies/alias-actions";

type Row = CompanyAlias & { company_name: string };

/**
 * إدارة الأسماء البديلة — المكان الذي يُصحَّح فيه ربطٌ خاطئ.
 *
 * ⚠️ وتصحيح الربط هنا يُصلح **ما يأتي** لا ما مضى: الرحلات التي حُفظت
 *    على العميل الخطأ تبقى عليه، وفاتورتها معه. والتنبيه في الشاشة لا في الذاكرة.
 */
export function CompanyAliasesManager({
  rows,
  companies,
}: {
  rows: Row[];
  companies: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);

  const visible = useMemo(() => {
    const t = search.trim();
    if (!t) return rows;
    return rows.filter((r) => r.alias.includes(t) || r.company_name.includes(t));
  }, [rows, search]);

  const handleReassign = async (aliasId: string, companyId: string) => {
    setBusy(true);
    const result = await reassignCompanyAlias(aliasId, companyId);
    setBusy(false);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success("تم تحويل الاسم للعميل الجديد");
    router.refresh();
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    const result = await deleteCompanyAlias(deleting.id);
    setBusy(false);
    setDeleting(null);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success("حُذف الربط — سيُسأل عن هذا الاسم في المرة القادمة");
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
        تغيير الربط هنا يسري على <strong>الاستيراد القادم</strong>. أما الرحلات التي
        حُفظت على عميل خاطئ فتبقى عليه، وإيرادها محسوبٌ له — تُعدَّل من صفحة الرحلات.
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
        <div className="relative min-w-64 flex-1">
          <Search
            size={15}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث باسم المصدر أو باسم العميل"
            className="w-full rounded-lg border border-zinc-300 py-2 pr-9 pl-3 text-sm outline-none focus:border-zinc-900"
          />
        </div>
        <span className="text-sm text-zinc-500">
          {formatNumber(visible.length)} من {formatNumber(rows.length)}
        </span>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <EmptyState
            icon={Building2}
            title={rows.length === 0 ? "لم يتعلّم النظام أي اسم بعد" : "لا نتائج"}
            description={
              rows.length === 0
                ? "اربط العملاء في شاشة الاستيراد مرة واحدة، وستظهر الأسماء هنا"
                : "جرّب كلمة أخرى"
            }
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-100 text-right text-xs text-zinc-500">
                <th className="px-4 py-3 font-medium">الاسم في المصدر</th>
                <th className="px-4 py-3 font-medium">العميل في النظام</th>
                <th className="px-4 py-3 font-medium">المصدر</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className="border-b border-zinc-50">
                  <td className="px-4 py-3 font-medium text-zinc-900">{r.alias}</td>
                  <td className="px-4 py-3">
                    <select
                      value={r.company_id}
                      disabled={busy}
                      onChange={(e) => handleReassign(r.id, e.target.value)}
                      className="rounded-lg border border-zinc-300 px-2 py-1.5 text-sm outline-none focus:border-zinc-900 disabled:opacity-50"
                    >
                      {companies.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3 text-xs text-zinc-500">
                    {r.source === "odoo" ? "أودو" : "ملف"}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setDeleting(r)}
                      title="حذف الربط"
                      className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        title="حذف الربط"
        description={`سيُحذف ربط «${deleting?.alias ?? ""}» بالعميل «${
          deleting?.company_name ?? ""
        }». الرحلات المحفوظة لا تتأثر، لكن النظام سيسألك عن هذا الاسم في الاستيراد القادم.`}
      />
    </div>
  );
}
