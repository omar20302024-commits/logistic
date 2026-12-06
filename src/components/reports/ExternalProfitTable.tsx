"use client";

import { useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { FileSpreadsheet, Printer, Route, TrendingUp, Banknote, Handshake } from "lucide-react";
import { formatCurrency, formatNumber } from "@/lib/format";
import { EmptyState } from "@/components/ui/EmptyState";

export type ExternalProfitRow = {
  trip_date: string;
  trip_number: string | null;
  company_name: string;
  driver_name: string;
  vendor_name: string | null;
  from_location: string;
  to_location: string;
  branches_count: number;
  trip_amount: number;
  vendor_cost: number;
  profit: number;
};

type Option = { id: string; name: string };

/**
 * ربح الرحلات الخارجية — سعر العميل، وما للمورّد، والفرق.
 *
 * ⚠️ تقريرٌ **داخليّ بحت**: فيه سعر العميل والربح، فلا يُسلَّم لسائق ولا
 *    لمورّد. وكشف المورّد له صفحته ومصدره دالة لا تُرجع السرّي أصلاً.
 *
 * 📌 والسائق الخارجي بلا مورّد يبقى في التقرير — يعمل لحسابه، وإسقاطه
 *    كان سيُخفي ربحاً حقيقياً.
 */
export function ExternalProfitTable({
  rows,
  vendors,
  from,
  to,
  vendorId,
  orgName,
  currencySymbol,
}: {
  rows: ExternalProfitRow[];
  vendors: Option[];
  from: string;
  to: string;
  vendorId: string;
  orgName: string;
  currencySymbol: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [exporting, setExporting] = useState(false);

  const setParam = (updates: Record<string, string>) => {
    const params = new URLSearchParams(searchParams.toString());
    Object.entries(updates).forEach(([k, v]) => (v ? params.set(k, v) : params.delete(k)));
    router.push(`${pathname}?${params.toString()}`);
  };

  const totals = rows.reduce(
    (a, r) => ({
      revenue: a.revenue + Number(r.trip_amount || 0),
      cost: a.cost + Number(r.vendor_cost || 0),
      profit: a.profit + Number(r.profit || 0),
    }),
    { revenue: 0, cost: 0, profit: 0 }
  );

  const margin = totals.revenue > 0 ? (totals.profit / totals.revenue) * 100 : 0;
  const losing = rows.filter((r) => Number(r.profit || 0) < 0).length;

  const handleExport = async () => {
    setExporting(true);
    try {
      const { exportToExcel } = await import("@/lib/excel");
      await exportToExcel({
        fileName: `ربح_الرحلات_الخارجية_${from}_${to}`,
        sheetName: "ربح الخارجيين",
        title: `${orgName} — ربح الرحلات الخارجية`,
        subtitle: `من ${from} إلى ${to} · ${formatNumber(rows.length)} رحلة · داخلي — لا يُسلَّم لمورّد`,
        columns: [
          { header: "التاريخ", key: "trip_date", width: 12, ltr: true },
          { header: "رقم الرحلة", key: "trip_number", width: 14, ltr: true },
          { header: "العميل", key: "company_name", width: 24 },
          { header: "المورّد", key: "vendor_name", width: 22 },
          { header: "السائق", key: "driver_name", width: 20 },
          { header: "تحميل من", key: "from_location", width: 20 },
          { header: "تنزيل في", key: "to_location", width: 20 },
          { header: "عدد المواقع", key: "branches_count", width: 11, ltr: true },
          { header: "سعر الرحلة", key: "trip_amount", width: 14, money: true },
          { header: "مبلغ المورّد", key: "vendor_cost", width: 14, money: true },
          { header: "الربح", key: "profit", width: 14, money: true },
        ],
        rows: rows.map((r) => ({
          trip_date: r.trip_date,
          trip_number: r.trip_number ?? "—",
          company_name: r.company_name,
          vendor_name: r.vendor_name ?? "خارجي بلا مورّد",
          driver_name: r.driver_name,
          from_location: r.from_location,
          to_location: r.to_location,
          branches_count: Number(r.branches_count || 0),
          trip_amount: Number(r.trip_amount || 0),
          vendor_cost: Number(r.vendor_cost || 0),
          profit: Number(r.profit || 0),
        })),
        totals: {
          trip_date: "الإجمالي",
          company_name: `${formatNumber(rows.length)} رحلة`,
          trip_amount: totals.revenue,
          vendor_cost: totals.cost,
          profit: totals.profit,
        },
        footer: "تقرير داخلي — يحتوي سعر العميل والربح، فلا يُسلَّم لمورّد ولا لسائق",
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm print:hidden">
        <Field label="من تاريخ">
          <input
            type="date"
            dir="ltr"
            value={from}
            onChange={(e) => setParam({ from: e.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          />
        </Field>
        <Field label="إلى تاريخ">
          <input
            type="date"
            dir="ltr"
            value={to}
            onChange={(e) => setParam({ to: e.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          />
        </Field>
        <Field label="المورّد">
          <select
            value={vendorId}
            onChange={(e) => setParam({ vendor: e.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          >
            <option value="">كل الموردين والخارجيين</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </Field>

        <div className="mr-auto flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
          >
            <FileSpreadsheet size={15} /> {exporting ? "جارٍ التصدير..." : "تصدير Excel"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            <Printer size={15} /> طباعة
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <EmptyState
            icon={Handshake}
            title="لا توجد رحلات خارجية في هذه الفترة"
            description="وسّع الفترة أو أزِل فلتر المورّد"
          />
        </div>
      ) : (
        <div className="print-statement print-landscape overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
          <div className="bg-zinc-900 px-6 py-5 text-white">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-lg font-bold">{orgName}</h1>
                <p className="text-sm text-zinc-300">ربح الرحلات الخارجية — داخلي</p>
              </div>
              <div className="text-left">
                <div className="text-xs text-zinc-400">الفترة</div>
                <div className="text-sm font-bold" dir="ltr">
                  {from} ← {to}
                </div>
              </div>
            </div>
          </div>

          <div className="print-keep grid grid-cols-2 gap-px border-b border-zinc-200 bg-zinc-200 sm:grid-cols-4 print:grid-cols-4">
            <Stat
              icon={Banknote}
              label="سعر الرحلات"
              value={formatCurrency(totals.revenue, currencySymbol)}
            />
            <Stat
              icon={Handshake}
              label="مبالغ الموردين"
              value={formatCurrency(totals.cost, currencySymbol)}
            />
            <Stat
              icon={TrendingUp}
              label="الربح"
              value={formatCurrency(totals.profit, currencySymbol)}
            />
            <Stat icon={Route} label="هامش الربح" value={`${margin.toFixed(1)}%`} />
          </div>

          {losing > 0 && (
            <div className="border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-xs text-amber-900">
              {formatNumber(losing)} رحلة ربحها سالب — سعر المورّد فيها أعلى من سعر العميل.
            </div>
          )}

          <div className="overflow-x-auto border-t border-zinc-200 print:overflow-visible">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 text-right text-xs text-zinc-500">
                  <th className="px-3 py-3 font-medium">التاريخ</th>
                  <th className="px-3 py-3 font-medium">العميل</th>
                  <th className="px-3 py-3 font-medium">المورّد</th>
                  <th className="px-3 py-3 font-medium">السائق</th>
                  <th className="px-3 py-3 font-medium">تحميل من</th>
                  <th className="px-3 py-3 font-medium">تنزيل في</th>
                  <th className="px-3 py-3 font-medium">سعر الرحلة</th>
                  <th className="px-3 py-3 font-medium">مبلغ المورّد</th>
                  <th className="px-3 py-3 font-medium">الربح</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.trip_number}-${i}`} className="border-b border-zinc-50">
                    <td className="px-3 py-2.5 whitespace-nowrap text-zinc-600" dir="ltr">
                      {r.trip_date}
                    </td>
                    <td className="px-3 py-2.5 text-zinc-700">{r.company_name}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-zinc-700">
                      {r.vendor_name ?? (
                        <span className="text-zinc-400">خارجي بلا مورّد</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-medium whitespace-nowrap text-zinc-900">
                      {r.driver_name}
                    </td>
                    <td className="px-3 py-2.5 text-zinc-600">{r.from_location}</td>
                    <td className="px-3 py-2.5 text-zinc-600">{r.to_location}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-zinc-900" dir="ltr">
                      {formatCurrency(r.trip_amount, currencySymbol)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-amber-700" dir="ltr">
                      {formatCurrency(r.vendor_cost, currencySymbol)}
                    </td>
                    <td
                      className={`px-3 py-2.5 whitespace-nowrap font-bold ${
                        Number(r.profit) < 0 ? "text-red-600" : "text-emerald-700"
                      }`}
                      dir="ltr"
                    >
                      {formatCurrency(r.profit, currencySymbol)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-zinc-50 font-bold text-zinc-900">
                  <td className="px-3 py-3" colSpan={6}>
                    الإجمالي ({formatNumber(rows.length)} رحلة)
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap" dir="ltr">
                    {formatCurrency(totals.revenue, currencySymbol)}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap" dir="ltr">
                    {formatCurrency(totals.cost, currencySymbol)}
                  </td>
                  <td
                    className={`px-3 py-3 whitespace-nowrap ${
                      totals.profit < 0 ? "text-red-600" : "text-emerald-700"
                    }`}
                    dir="ltr"
                  >
                    {formatCurrency(totals.profit, currencySymbol)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <p className="px-6 py-4 text-[11px] text-zinc-500">
            الربح = سعر الرحلة للعميل − مبلغ الرحلة للمورّد. تقرير داخلي: لا يُسلَّم
            لمورّد ولا لسائق — وكشف المورّد له صفحته ولا يحمل سعر العميل أصلاً.
          </p>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-zinc-500">{label}</label>
      {children}
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
}) {
  return (
    <div className="bg-white px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
        <Icon size={13} /> {label}
      </div>
      <div className="mt-1 text-base font-bold text-zinc-900" dir="ltr">
        {value}
      </div>
    </div>
  );
}
