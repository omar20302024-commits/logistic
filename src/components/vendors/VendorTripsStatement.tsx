import { formatNumber } from "@/lib/format";
import type { VendorTripListRow } from "@/lib/validation/vendor";

// ============================================================================
// كشف رحلات المورّد — بلا أسعار
// ============================================================================
//
// 🔒 تحذير معماري: هذا كشفٌ يخرج لطرفٍ خارجي، وغرضه **إثبات التشغيل** لا
//    المطالبة بالمال: ما الرحلات التي نفّذها المورّد في الفترة.
//
// ولذلك **لا رقم مالٍ واحد هنا**: لا سعر عميل، ولا سعر مورّد، ولا ربح،
// ولا مستحق، ولا إجمالي، ولا سلف، ولا رصيد. والضمان في النوع نفسه —
// `VendorTripListRow` لا يحمل حقلاً مالياً أصلاً، فلا يجد هذا الملف
// مصدراً يطبع منه رقماً حتى لو أراد.
//
// 🚫 لا تُمرّر `currencySymbol` إلى هنا ولا تستدعِ `formatCurrency`. وجود
//    أيٍّ منهما في هذا الملف علامةُ خطأ: ما من شيء يُنسَّق كعملة في كشفٍ
//    بلا أسعار.
//
// ⚠️ واسم العميل محجوبٌ افتراضاً: المورّد مقاولٌ من الباطن، وكشفُ عملائك
//    إليه يفتح له بابَ الوصول إليهم مباشرةً. فلا يظهر إلا باختيارٍ صريح.
//
// التصميم مأخوذ عن كشف المورّد — نفس العائلة، منقوصاً منه المال.

export function VendorTripsStatement({
  orgName,
  orgPhone,
  vendorName,
  vendorPhone,
  from,
  to,
  trips,
  showCompany = false,
  landscape = false,
}: {
  orgName: string;
  orgPhone: string | null;
  vendorName: string;
  vendorPhone: string | null;
  from: string;
  to: string;
  trips: VendorTripListRow[];
  /** إظهار اسم العميل — باختيار المستخدم، ومحجوبٌ ما لم يُطلب */
  showCompany?: boolean;
  /** ورقة عرضية عند الطباعة */
  landscape?: boolean;
}) {
  const totalBranches = trips.reduce((sum, t) => sum + (Number(t.branches_count) || 0), 0);
  const driversCount = new Set(trips.map((t) => t.driver_name).filter(Boolean)).size;

  return (
    <div
      className={`print-statement overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm print:rounded-none print:border-0 print:shadow-none${
        landscape ? " print-wide" : ""
      }`}
    >
      <div className="bg-zinc-900 px-6 py-5 text-white">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold">{orgName}</h1>
            {orgPhone && (
              <p dir="ltr" className="text-sm text-zinc-300">
                {orgPhone}
              </p>
            )}
          </div>
          <div className="text-left">
            <div className="text-xs text-zinc-400">كشف رحلات المورّد</div>
            <div className="text-base font-bold">{vendorName}</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 border-b border-zinc-200 px-6 py-4 sm:grid-cols-5">
        <Info label="المورّد" value={vendorName} />
        <Info label="الهاتف" value={vendorPhone ?? "—"} ltr />
        <Info label="الفترة" value={`${from} ← ${to}`} ltr />
        <Info label="عدد الرحلات" value={formatNumber(trips.length)} ltr />
        <Info label="عدد السائقين" value={formatNumber(driversCount)} ltr />
      </div>

      <div className="px-6 py-5">
        {trips.length === 0 ? (
          <p className="py-6 text-center text-xs text-zinc-400">
            لا توجد رحلات لهذا المورّد في هذه الفترة
          </p>
        ) : (
          <div className="overflow-x-auto print:overflow-visible">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500">
                  <Th>#</Th>
                  <Th>التاريخ</Th>
                  <Th>رقم الرحلة</Th>
                  <Th>السائق</Th>
                  {showCompany && <Th>العميل</Th>}
                  <Th>من</Th>
                  <Th>إلى</Th>
                  <Th>المواقع</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {trips.map((t, i) => (
                  <tr key={`${t.trip_number}-${i}`} className="print-keep">
                    <Td ltr>{formatNumber(i + 1)}</Td>
                    <Td ltr>{t.trip_date}</Td>
                    <Td ltr>{t.trip_number}</Td>
                    <Td strong>{t.driver_name}</Td>
                    {showCompany && <Td>{t.company_name || "—"}</Td>}
                    <Td>{t.from_location}</Td>
                    <Td>{t.to_location}</Td>
                    <Td ltr>{formatNumber(t.branches_count)}</Td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-zinc-300 text-sm font-bold text-zinc-900">
                  <td className="py-3 text-right" colSpan={showCompany ? 7 : 6}>
                    الإجمالي — {formatNumber(trips.length)} رحلة
                  </td>
                  <td className="py-3 text-right" dir="ltr">
                    {formatNumber(totalBranches)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        <div className="mt-6 border-t border-zinc-200 pt-4 text-center text-[11px] text-zinc-400">
          كشفُ رحلاتٍ للمراجعة التشغيلية — لا يتضمّن أي قيمة مالية، ولا يُغني عن كشف
          الحساب.
        </div>
      </div>
    </div>
  );
}

function Info({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div>
      <div className="text-xs text-zinc-400">{label}</div>
      <div className="text-sm font-medium text-zinc-900" dir={ltr ? "ltr" : undefined}>
        {value}
      </div>
    </div>
  );
}

// كل الأعمدة لليمين — القاعدة العامة في globals.css تُلغي محاذاة اليسار
function Th({ children }: { children: React.ReactNode }) {
  return <th className="py-2 text-right font-medium">{children}</th>;
}

function Td({
  children,
  ltr,
  strong,
}: {
  children: React.ReactNode;
  ltr?: boolean;
  strong?: boolean;
}) {
  return (
    <td
      className={`py-2 text-right ${strong ? "font-semibold text-zinc-900" : "text-zinc-700"}`}
      dir={ltr ? "ltr" : undefined}
    >
      {children}
    </td>
  );
}
