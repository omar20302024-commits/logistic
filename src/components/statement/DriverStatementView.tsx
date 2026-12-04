import { formatCurrency, formatNumber } from "@/lib/format";

// تحذير معماري مهم: هذا المكوّن مخصص حصرياً لكشف حساب السائق القابل للمشاركة.
// أنواع الـ props هنا لا تحتوي إطلاقاً على سعر الرحلة أو الديزل أو الربح —
// حتى لو حاول أحد لاحقاً تمرير هذه البيانات، فلن تتوافق مع الأنواع المعرَّفة هنا.
// لا تُضف أي حقل مالي سري لهذا الملف مهما كان السبب.
//
// التصميم مأخوذ عن سند التصفية (SettlementVoucher): رأس داكن، ثم شبكة بيانات،
// ثم أقسام معنونة، ثم صندوق ملخص، ثم توقيعات. أي تعديل على شكل أحدهما يُستحسن
// أن يُنقل للآخر حتى يبقى المستندان من عائلة واحدة.

type PublicTripRow = {
  trip_date: string;
  trip_number: string;
  company_name: string;
  from_location: string;
  to_location: string;
  branches_count: number;
  /** null حين يكون الرابط مضبوطاً على إخفاء مبالغ التربات (0067) */
  driver_base_payment: number | null;
  driver_trip_payment: number | null; // الإجمالي = الأساسي + المواقع الإضافية
};

type PublicSummary = {
  trips_count: number;
  /**
   * 0067: الرابط قد يُضبط على إخفاء مبالغ التربات، فتأتي من SQL فارغةً
   * (null) لا صفراً — والصفر كان سيُقرأ «لا ترب لي».
   */
  show_trabs?: boolean;
  total_driver_payment: number | null;
  total_advances: number;
  total_deductions: number;
  salary_basic: number;
  salary_earned: number;
  /** إضافات على الراتب (0053) — أيام شهر سابق مثلاً */
  salary_additions?: number;
  /** أسباب الإضافات مجموعة في نصّ واحد (0054) — تُطبع بين قوسين */
  salary_additions_note?: string | null;
  /** ما يُخصم من التربات ولم يُصفَّ بعد (0055) — سطران في الإجمالي */
  trab_advances_open?: number | null;
  trab_deductions_open?: number | null;
  /** بيان الخصومات والسلف مجموعاً (0056) — يُطبع بين قوسين */
  total_deductions_note?: string | null;
  total_advances_note?: string | null;
  pre_hire_days: number;
  leave_days: number;
  worked_days: number;
  net_salary: number;
  custody_balance: number;
  driver_paid_expenses: number;
  total_due_to_driver: number | null;
};

/** «الخصومات» → «الخصومات (تأخير، مخالفة)». بلا بيان يبقى العنوان وحده. */
function withNote(label: string, note?: string | null): string {
  const t = (note ?? "").trim();
  return t ? `${label} (${t})` : label;
}

// بنود ما صرفه السائق على العمل خلال الفترة (غسيل، إطارات، ...)
export type ExpenseCategoryRow = {
  expense_category: string;
  total: number;
};

export function DriverStatementView({
  orgName,
  orgPhone,
  driverName,
  driverPhone,
  from,
  to,
  trips,
  summary,
  expenses,
  currencySymbol,
  unsettledOnly = false,
}: {
  orgName: string;
  orgPhone: string | null;
  driverName: string;
  driverPhone: string | null;
  from: string;
  to: string;
  trips: PublicTripRow[];
  summary: PublicSummary;
  expenses: ExpenseCategoryRow[];
  currencySymbol: string;
  /** رابط السائق يعرض غير المصفّى وحده (0049) — فيُسمّى الجدول باسمه */
  unsettledOnly?: boolean;
}) {
  // رصيد العهدة رقم صافي يجمع أربع حركات، فلا توضع عليه أسماء البنود.
  // المصروف يُفرد بمبلغه الحقيقي وبنوده، والباقي يبقى سطراً مستقلاً.
  // الإجمالي هنا يأتي جاهزاً من SQL (total_due_to_driver) فلا يتأثر بالعرض إطلاقاً.
  const workExpenses = summary.driver_paid_expenses;
  const otherCustody = summary.custody_balance + workExpenses;
  const trabAdvancesOpen = Number(summary.trab_advances_open ?? 0);
  const trabDeductionsOpen = Number(summary.trab_deductions_open ?? 0);

  /**
   * 0067: الرابط قد يُضبط على إخفاء مبالغ التربات. والمصدر هو الحَكَم —
   * SQL لا تُرجع الأرقام أصلاً — فالشرط هنا عرضٌ لِما وصل لا إخفاءٌ له.
   * وإن لم يصل العمود (دالة قديمة) فالافتراض الإظهار كما كان.
   */
  const showTrabs = summary.show_trabs !== false && summary.total_driver_payment !== null;

  return (
    <div className="print-statement overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm print:rounded-none print:border-0 print:shadow-none">
      {/* رأس الكشف */}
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
            <div className="text-xs text-zinc-400">كشف حساب السائق</div>
            <div className="text-base font-bold">{driverName}</div>
          </div>
        </div>
      </div>

      {/* شبكة البيانات */}
      <div className="grid grid-cols-2 gap-4 border-b border-zinc-200 px-6 py-4 sm:grid-cols-4">
        <Info label="السائق" value={driverName} />
        <Info label="الهاتف" value={driverPhone ?? "—"} ltr />
        <Info label="الفترة" value={`${from} ← ${to}`} ltr />
        <Info label="عدد الرحلات" value={formatNumber(summary.trips_count)} ltr />
      </div>

      <div className="px-6 py-5">
        <Section
          title={`${unsettledOnly ? "الرحلات غير المصروفة" : "الرحلات"} (${formatNumber(
            summary.trips_count
          )})`}
        >
          {trips.length === 0 ? (
            <Empty>
              {unsettledOnly
                ? "لا توجد رحلات غير مصروفة في هذه الفترة"
                : "لا توجد رحلات في هذه الفترة"}
            </Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 text-xs text-zinc-500">
                    <Th>التاريخ</Th>
                    <Th>رقم الرحلة</Th>
                    <Th>الشركة</Th>
                    <Th>خط السير</Th>
                    <Th>المواقع</Th>
                    {showTrabs && (
                      <>
                        <Th>ترب الرحلة</Th>
                        <Th>مواقع إضافية</Th>
                        <Th>الإجمالي</Th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {trips.map((t, i) => {
                    const extra =
                      Number(t.driver_trip_payment ?? 0) - Number(t.driver_base_payment ?? 0);
                    return (
                      <tr key={i}>
                        <Td ltr>{t.trip_date}</Td>
                        <Td ltr>{t.trip_number}</Td>
                        <Td>{t.company_name}</Td>
                        <Td>
                          {t.from_location} ← {t.to_location}
                        </Td>
                        <Td>{formatNumber(t.branches_count)}</Td>
                        {showTrabs && (
                          <>
                            <Td ltr>
                              {formatCurrency(Number(t.driver_base_payment ?? 0), currencySymbol)}
                            </Td>
                            <Td ltr>
                              {extra > 0 ? formatCurrency(extra, currencySymbol) : "—"}
                            </Td>
                            <Td ltr strong>
                              {formatCurrency(Number(t.driver_trip_payment ?? 0), currencySymbol)}
                            </Td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {/* بنود ما صرفه على العمل — قسم مستقل مثل جدول العهدة في السند */}
        {workExpenses > 0 && expenses.length > 0 && (
          <Section title="ما صرفه على العمل">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500">
                  <Th>البند</Th>
                  <Th>المبلغ</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {expenses.map((e) => (
                  <tr key={e.expense_category}>
                    <Td>{e.expense_category}</Td>
                    <Td ltr>
                      {formatCurrency(e.total, currencySymbol)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}

        {/* الملخص — print-keep يمنع انقسامه بين صفحتين */}
        <div className="print-keep mt-5 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
          {showTrabs && (
            <SummaryRow
              label="إجمالي الترب"
              value={Number(summary.total_driver_payment ?? 0)}
              currencySymbol={currencySymbol}
            />
          )}
          <SummaryRow
            label="الراتب الأساسي"
            value={summary.salary_basic}
            currencySymbol={currencySymbol}
          />
          {summary.worked_days < 30 && (
            <>
              <div className="flex items-center justify-between py-1">
                <span className="text-xs text-zinc-600">أيام العمل</span>
                <span className="text-sm text-zinc-900">
                  {formatNumber(summary.worked_days)} من 30
                  {summary.leave_days > 0 && ` (إجازة ${formatNumber(summary.leave_days)} يوماً)`}
                </span>
              </div>
              <SummaryRow
                label="الراتب المستحق"
                value={summary.salary_earned}
                currencySymbol={currencySymbol}
              />
            </>
          )}
          {Number(summary.salary_additions ?? 0) > 0 && (
            <SummaryRow
              label={withNote("إضافات على الراتب", summary.salary_additions_note)}
              value={Number(summary.salary_additions)}
              currencySymbol={currencySymbol}
              sign="plus"
            />
          )}
          {summary.total_deductions > 0 && (
            <SummaryRow
              label={withNote("الخصومات", summary.total_deductions_note)}
              value={summary.total_deductions}
              currencySymbol={currencySymbol}
              sign="minus"
            />
          )}
          {summary.total_advances > 0 && (
            <SummaryRow
              label={withNote("السلف", summary.total_advances_note)}
              value={summary.total_advances}
              currencySymbol={currencySymbol}
              sign="minus"
            />
          )}
          {/* يقفل بنود الراتب وحدها: الأساسي + الإضافات − الخصومات − السلف.
              والعهدة وما صُرف على العمل بندان مستقلان يدخلان الإجمالي النهائي
              لا الراتب — فيأتيان بعده، وإلا بدا الصافي خاطئاً.

              «المتبقي من الراتب» لا «صافي الراتب»: السائق كان يقرأ الثاني
              على أنه راتبه — «راتبي ٨٠٠؟» — بينما هو ما بقي بعد ما أُخذ.
              والمستند الداخلي يبقى على «صافي الراتب»، فقارئه محاسب. */}
          <div className="mt-1 flex items-center justify-between border-t border-zinc-200 pt-2">
            <span className="text-sm font-semibold text-zinc-900">المتبقي من الراتب</span>
            <span className="text-sm font-semibold text-zinc-900" dir="ltr">
              {formatCurrency(summary.net_salary, currencySymbol)}
            </span>
          </div>

          {workExpenses > 0 && (
            <SummaryRow
              label="ما صرفه على العمل"
              value={workExpenses}
              currencySymbol={currencySymbol}
              sign="plus"
            />
          )}
          {otherCustody !== 0 && (
            <SummaryRow
              label={otherCustody > 0 ? "عهدة مستحقة عليك" : "عهدة مستحقة لك"}
              value={Math.abs(otherCustody)}
              currencySymbol={currencySymbol}
              sign={otherCustody > 0 ? "minus" : "plus"}
            />
          )}
          {showTrabs && trabAdvancesOpen > 0 && (
            <SummaryRow
              label="سلف على التربات"
              value={trabAdvancesOpen}
              currencySymbol={currencySymbol}
              sign="minus"
            />
          )}
          {showTrabs && trabDeductionsOpen > 0 && (
            <SummaryRow
              label="خصومات على التربات"
              value={trabDeductionsOpen}
              currencySymbol={currencySymbol}
              sign="minus"
            />
          )}

          {/* المستحق مبنيٌّ على التربات، فلا يُعرض حين تُخفى — وإلا استُخرجت
              بالطرح، وإخفاءٌ يُستنتَج منه المخفي ليس إخفاءً. */}
          {showTrabs && (
            <div className="mt-2 flex items-center justify-between border-t border-zinc-300 pt-3">
              <span className="text-sm font-bold text-zinc-900">إجمالي المستحق للسائق</span>
              <span className="text-lg font-bold text-zinc-900" dir="ltr">
                {formatCurrency(Number(summary.total_due_to_driver ?? 0), currencySymbol)}
              </span>
            </div>
          )}
        </div>

        <p className="mt-3 text-[11px] text-zinc-400">
          {showTrabs
            ? "هذا الكشف يوضح مستحقات السائق فقط خلال الفترة المذكورة."
            : "هذا الكشف يوضح رحلات السائق وراتبه خلال الفترة المذكورة. مبالغ التربات غير معروضة في هذه النسخة — راجع الإدارة لمعرفتها."}
        </p>

        <div className="print-keep mt-8 grid grid-cols-2 gap-8 text-center text-xs text-zinc-500">
          <div>
            <div className="mb-8">توقيع السائق</div>
            <div className="border-t border-zinc-300 pt-1">{driverName}</div>
          </div>
          <div>
            <div className="mb-8">توقيع المسؤول</div>
            <div className="border-t border-zinc-300 pt-1">{orgName}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-5">
      <h3 className="mb-2 text-sm font-bold text-zinc-900">{title}</h3>
      {children}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-3 text-center text-xs text-zinc-400">{children}</p>;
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

// كل الأعمدة لليمين: القاعدة العامة في globals.css تجعل [dir="ltr"] محاذى لليمين
// حتى تتطابق خلايا الأرقام مع رؤوسها العربية. فمحاولة محاذاة عمود لليسار لا
// تنفّذ أصلاً — تُلغى بتلك القاعدة فينفصل الرأس عن قيمته بصرياً.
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

function SummaryRow({
  label,
  value,
  currencySymbol,
  sign,
}: {
  label: string;
  value: number;
  currencySymbol: string;
  sign?: "plus" | "minus";
}) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className="text-xs text-zinc-600">
        {sign === "minus" ? "− " : sign === "plus" ? "+ " : ""}
        {label}
      </span>
      <span className="text-sm text-zinc-900" dir="ltr">
        {formatCurrency(value, currencySymbol)}
      </span>
    </div>
  );
}
