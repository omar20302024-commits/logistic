"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Lock, Search, TriangleAlert, X } from "lucide-react";
import { formatCurrency, formatNumber } from "@/lib/format";
import {
  setTripBasePayments,
  type TripPaymentRow,
  type PricingScope,
} from "@/app/(dashboard)/drivers/pricing-actions";

/**
 * تحرير سعر المورّد/السائق لكل رحلة بعد تسجيلها.
 *
 * يُستعمل في صفحة السائق وصفحة المورّد معاً — نفس العمود المحرَّر
 * (driver_base_payment)، ونفس الحارس: الرحلة المصفّاة أرقامها مجمَّدة في سند
 * مصروف فتُعرض مقفلة ولا تُحفظ.
 *
 * «الإجمالي» المعروض = الأساسي + المواقع الإضافية + المبيت، يحسبه المشغّل في
 * قاعدة البيانات. نحن نحرّر الأساسي وحده.
 *
 * 🧭 عرضان لنفس البيانات ولنفس المسوَّدة:
 *   «حسب المسار» — سطر لكل خط سير، يُكتب فيه سعر واحد فيسري على رحلاته كلها.
 *     وهو المقصود حين تكون الرحلات بالعشرات: السعر في هذا العمل تابعٌ للمسار
 *     لا للرحلة، فتحريره مرة واحدة هو الشكل الطبيعي للعمل لا اختصارٌ له.
 *   «رحلة رحلة» — الجدول التفصيلي، لما يشذّ عن مساره.
 * لا أحدهما يحفظ: كلاهما يملأ نفس المسوَّدة، والحفظ زرٌّ واحد في الأسفل،
 * فيراجع المستخدم قبل أن يلمس شيئاً في قاعدة البيانات.
 */
export function TripPaymentsEditor({
  scope,
  rows,
  currencySymbol,
  showDriver = false,
}: {
  scope: PricingScope;
  rows: TripPaymentRow[];
  currencySymbol: string;
  showDriver?: boolean;
}) {
  const router = useRouter();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [bulkAmount, setBulkAmount] = useState("");
  const [routeAmounts, setRouteAmounts] = useState<Record<string, string>>({});
  const [view, setView] = useState<"routes" | "trips">("routes");
  // تضييقٌ بمسار بعينه — البحث النصّي لا يميّز «السلي» مُحمَّلاً من «السلي» مُنزَّلاً
  const [routeOnly, setRouteOnly] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);

  const editable = rows.filter((r) => !r.settled);
  const unpricedCount = editable.filter((r) => Number(r.driver_base_payment) === 0).length;

  const valueOf = (r: TripPaymentRow) => amounts[r.id] ?? String(r.driver_base_payment ?? 0);

  const isChanged = (r: TripPaymentRow) =>
    amounts[r.id] !== undefined &&
    amounts[r.id] !== "" &&
    Number(amounts[r.id]) !== Number(r.driver_base_payment);

  // نحفظ ما تغيّر فعلاً فقط — فلا نكتب صفوفاً لم يلمسها المستخدم
  const changed = editable.filter(isChanged);

  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const routeKeyOf = (r: TripPaymentRow) =>
    clean(r.from_location) + " \u25C2 " + clean(r.to_location);

  // ── البحث ──────────────────────────────────────────────────────────────
  // فلترةُ عرضٍ فقط: لا تُسقِط تعديلاً كُتب ثم خرج الصفُّ من البحث، لأن
  // «changed» محسوبة من الصفوف كلها لا من المعروض.
  const needle = query.trim().toLowerCase();
  const matches = (r: TripPaymentRow) =>
    needle === "" ||
    [r.from_location, r.to_location, r.company_name, r.driver_name, r.trip_number].some((f) =>
      (f ?? "").toLowerCase().includes(needle)
    );

  const visible = rows.filter(matches);

  // عرض «رحلة رحلة» يقبل تضييقاً إضافياً بمسار بعينه؛ عرض المسارات لا يقبله
  // وإلّا اختفى الجدول الذي نُقِر منه.
  const visibleTrips = routeOnly
    ? visible.filter((r) => routeKeyOf(r) === routeOnly)
    : visible;

  // ── التجميع بالمسار ────────────────────────────────────────────────────
  const groups = (() => {
    const m = new Map<string, TripPaymentRow[]>();
    for (const r of visible) {
      const k = routeKeyOf(r);
      const a = m.get(k);
      if (a) a.push(r);
      else m.set(k, [r]);
    }
    return [...m.entries()]
      .map(([key, list]) => {
        const open = list.filter((r) => !r.settled);
        // التوزيع محسوبٌ من المسوَّدة لا من قاعدة البيانات، فيُرى أثر «طبّق» فوراً
        const dist = new Map<number, number>();
        for (const r of list) {
          const v = Number(r.settled ? r.driver_base_payment : valueOf(r)) || 0;
          dist.set(v, (dist.get(v) ?? 0) + 1);
        }
        const prices = [...dist.entries()].sort((a, b) => a[0] - b[0]);
        return {
          key,
          from: clean(list[0].from_location),
          to: clean(list[0].to_location),
          list,
          open,
          prices,
          // سعران مختلفان لنفس خط السير = إمّا خطأ إدخال وإمّا اتفاق خاص،
          // وفي الحالتين يستحق نظرة. نؤشّر ولا نصحّح.
          mixed: prices.length > 1,
          clients: [...new Set(list.map((r) => r.company_name).filter(Boolean))],
          touched: open.some(isChanged),
        };
      })
      .sort((a, b) => b.list.length - a.list.length || a.key.localeCompare(b.key, "ar"));
  })();

  const mixedCount = groups.filter((g) => g.mixed).length;

  const applyRoute = (key: string) => {
    const g = groups.find((x) => x.key === key);
    const raw = routeAmounts[key];
    if (!g) return;
    if (raw === undefined || raw === "" || !Number.isFinite(Number(raw)) || Number(raw) < 0) {
      toast.error("اكتب مبلغاً صحيحاً لهذا المسار");
      return;
    }
    if (g.open.length === 0) {
      toast.error("كل رحلات هذا المسار مصفّاة ومقفلة");
      return;
    }
    setAmounts((prev) => {
      const next = { ...prev };
      for (const r of g.open) next[r.id] = raw;
      return next;
    });
    toast.success(`${formatNumber(g.open.length)} رحلة على ${g.from} ◂ ${g.to}`);
  };

  // ── التحديد اليدوي (عرض «رحلة رحلة») ──────────────────────────────────
  const visibleEditable = visibleTrips.filter((r) => !r.settled);
  const selectedIds = editable.filter((r) => selected[r.id]).map((r) => r.id);
  const allVisibleSelected =
    visibleEditable.length > 0 && visibleEditable.every((r) => selected[r.id]);

  const toggleAll = () =>
    setSelected((prev) => {
      const next = { ...prev };
      for (const r of visibleEditable) {
        if (allVisibleSelected) delete next[r.id];
        else next[r.id] = true;
      }
      return next;
    });

  // ينسخ المبلغ في الخانات ولا يحفظ — ليراجعه المستخدم ويعدّل ما يشاء
  const applyBulk = () => {
    if (selectedIds.length === 0) {
      toast.error("حدّد رحلة واحدة على الأقل");
      return;
    }
    if (bulkAmount === "" || Number(bulkAmount) < 0) {
      toast.error("اكتب مبلغاً صحيحاً");
      return;
    }
    setAmounts((prev) => {
      const next = { ...prev };
      for (const id of selectedIds) next[id] = bulkAmount;
      return next;
    });
  };

  const resetDraft = () => {
    setAmounts({});
    setSelected({});
    setBulkAmount("");
    setRouteAmounts({});
    setRouteOnly(null);
  };

  const handleSave = async () => {
    if (changed.length === 0) {
      toast.error("لم تغيّر أي مبلغ");
      return;
    }

    setSaving(true);
    const result = await setTripBasePayments(
      scope,
      changed.map((r) => ({ tripId: r.id, amount: Number(amounts[r.id]) }))
    );
    setSaving(false);

    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success(`تم تحديث ${formatNumber(changed.length)} رحلة`);
    resetDraft();
    router.refresh();
  };

  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-zinc-200 bg-white px-4 py-6 text-center text-sm text-zinc-500">
        لا توجد رحلات في هذه الفترة.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {unpricedCount > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          <span className="font-medium">{formatNumber(unpricedCount)} رحلة بسعر صفر.</span> لا
          تدخل المستحق ولا يمكن تصفيتها حتى تُسعَّر.
        </div>
      )}

      {/* شريط التحكم: العرض + البحث */}
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="flex gap-1 rounded-xl border border-zinc-200 bg-white p-1">
          <button
            type="button"
            onClick={() => {
              setRouteOnly(null);
              setView("routes");
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              view === "routes" ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-50"
            }`}
          >
            حسب المسار
          </button>
          <button
            type="button"
            onClick={() => setView("trips")}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              view === "trips" ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-50"
            }`}
          >
            رحلة رحلة
          </button>
        </div>

        <div className="relative">
          <Search
            size={14}
            className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-400"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث: مسار، سائق، عميل، رقم رحلة…"
            className="w-60 rounded-lg border border-zinc-300 py-1.5 pr-8 pl-2.5 text-xs outline-none focus:border-zinc-900"
          />
          {query !== "" && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="مسح البحث"
              className="absolute top-1/2 left-1.5 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {routeOnly && view === "trips" && (
          <button
            type="button"
            onClick={() => setRouteOnly(null)}
            className="flex items-center gap-1 rounded-lg bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-white"
          >
            {routeOnly}
            <X size={12} />
          </button>
        )}

        {(needle !== "" || routeOnly) && (
          <span className="text-[11px] text-zinc-500">
            {formatNumber(view === "trips" ? visibleTrips.length : visible.length)} من{" "}
            {formatNumber(rows.length)} رحلة
          </span>
        )}

        {mixedCount > 0 && view === "routes" && (
          <span className="flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800">
            <TriangleAlert size={12} />
            {formatNumber(mixedCount)} مسار بأكثر من سعر
          </span>
        )}

        {changed.length > 0 && (
          <button
            type="button"
            onClick={resetDraft}
            className="mr-auto rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
          >
            تراجع عن الكل
          </button>
        )}
      </div>

      {view === "routes" ? (
        <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-200 text-right text-xs text-zinc-500">
                <th className="px-3 py-2 font-medium">خط السير</th>
                <th className="px-3 py-2 font-medium">الرحلات</th>
                <th className="px-3 py-2 font-medium">السعر الحالي</th>
                <th className="px-3 py-2 font-medium">سعر موحَّد</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {groups.map((g) => {
                const locked = g.list.length - g.open.length;
                return (
                  <tr key={g.key} className={g.touched ? "bg-amber-50/60" : undefined}>
                    <td className="px-3 py-2">
                      <div className="font-medium text-zinc-800">
                        {g.from || "—"} ◂ {g.to || "—"}
                      </div>
                      {g.clients.length > 0 && (
                        <div className="text-[11px] text-zinc-500">
                          {g.clients.slice(0, 3).join(" · ")}
                          {g.clients.length > 3 && ` +${g.clients.length - 3}`}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-zinc-600">
                      <button
                        type="button"
                        onClick={() => {
                          setRouteOnly(g.key);
                          setView("trips");
                        }}
                        className="underline decoration-dotted underline-offset-2 hover:text-zinc-900"
                        title="افتحها رحلة رحلة"
                      >
                        {formatNumber(g.list.length)}
                      </button>
                      {locked > 0 && (
                        <span className="mr-1.5 inline-flex items-center gap-0.5 text-[10px] text-zinc-400">
                          <Lock size={10} />
                          {formatNumber(locked)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap" dir="ltr">
                      <span
                        className={`text-xs ${g.mixed ? "font-medium text-amber-700" : "text-zinc-600"}`}
                      >
                        {g.prices
                          .map(([v, n]) => (n > 1 ? `${formatNumber(v)} ×${n}` : formatNumber(v)))
                          .join("  ·  ")}
                      </span>
                      {g.mixed && (
                        <TriangleAlert
                          size={12}
                          className="mr-1.5 inline text-amber-600"
                          aria-label="أكثر من سعر لنفس المسار"
                        />
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        dir="ltr"
                        value={routeAmounts[g.key] ?? ""}
                        onChange={(e) =>
                          setRouteAmounts((p) => ({ ...p, [g.key]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            applyRoute(g.key);
                          }
                        }}
                        disabled={g.open.length === 0}
                        placeholder="—"
                        className="w-24 rounded border border-zinc-300 px-2 py-1 text-right text-xs outline-none focus:border-zinc-900 disabled:bg-zinc-50"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => applyRoute(g.key)}
                        disabled={g.open.length === 0}
                        className="rounded-lg border border-zinc-300 bg-white px-3 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                      >
                        طبّق على {formatNumber(g.open.length)}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {groups.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-sm text-zinc-500">
                    لا يوافق البحث أي رحلة.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2 rounded-xl border border-zinc-200 bg-white p-3 print:hidden">
            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-zinc-500">
                مبلغ موحَّد للمحدَّد ({formatNumber(selectedIds.length)})
              </label>
              <input
                type="number"
                step="0.01"
                dir="ltr"
                value={bulkAmount}
                onChange={(e) => setBulkAmount(e.target.value)}
                placeholder="1400"
                className="w-32 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-right text-xs outline-none focus:border-zinc-900"
              />
            </div>
            <button
              type="button"
              onClick={applyBulk}
              className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              انسخه للمحدَّد
            </button>
            <span className="pb-2 text-[11px] text-zinc-500">
              ثم راجع الخانات واضغط «حفظ التعديلات»
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-right text-xs text-zinc-500">
                  <th className="px-3 py-2 print:hidden">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAll}
                      aria-label="حدّد المعروض"
                      className="size-3.5 align-middle accent-zinc-900"
                    />
                  </th>
                  <th className="px-3 py-2 font-medium">التاريخ</th>
                  <th className="px-3 py-2 font-medium">رقم الرحلة</th>
                  {showDriver && <th className="px-3 py-2 font-medium">السائق</th>}
                  <th className="px-3 py-2 font-medium">العميل</th>
                  <th className="px-3 py-2 font-medium">خط السير</th>
                  <th className="px-3 py-2 font-medium">على العميل</th>
                  <th className="px-3 py-2 font-medium">السعر الأساسي</th>
                  <th className="px-3 py-2 font-medium">الإجمالي الحالي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {visibleTrips.map((r) => (
                  <tr
                    key={r.id}
                    className={
                      r.settled
                        ? "bg-zinc-50/70"
                        : selected[r.id]
                          ? "bg-amber-50/60"
                          : undefined
                    }
                  >
                    <td className="px-3 py-2 print:hidden">
                      {r.settled ? (
                        <Lock size={13} className="text-zinc-400" />
                      ) : (
                        <input
                          type="checkbox"
                          checked={!!selected[r.id]}
                          onChange={(e) =>
                            setSelected((p) => ({ ...p, [r.id]: e.target.checked }))
                          }
                          className="size-3.5 align-middle accent-zinc-900"
                        />
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-zinc-600" dir="ltr">
                      {r.trip_date}
                    </td>
                    <td className="px-3 py-2 text-zinc-600" dir="ltr">
                      {r.trip_number}
                    </td>
                    {showDriver && (
                      <td className="px-3 py-2 text-zinc-700">{r.driver_name ?? "—"}</td>
                    )}
                    <td className="px-3 py-2 text-zinc-700">{r.company_name}</td>
                    <td className="px-3 py-2 text-zinc-700">
                      {r.from_location} ← {r.to_location}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-zinc-500" dir="ltr">
                      {formatCurrency(r.trip_amount, currencySymbol)}
                    </td>
                    <td className="px-3 py-2">
                      {r.settled ? (
                        <span className="whitespace-nowrap text-zinc-500" dir="ltr">
                          {formatCurrency(r.driver_base_payment, currencySymbol)}
                        </span>
                      ) : (
                        <input
                          type="number"
                          step="0.01"
                          dir="ltr"
                          value={valueOf(r)}
                          onChange={(e) => setAmounts((p) => ({ ...p, [r.id]: e.target.value }))}
                          className={`w-24 rounded border px-2 py-1 text-right text-xs outline-none focus:border-zinc-900 ${
                            isChanged(r) ? "border-amber-400 bg-amber-50" : "border-zinc-300"
                          }`}
                        />
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-zinc-700" dir="ltr">
                      {formatCurrency(r.driver_trip_payment, currencySymbol)}
                      {r.settled && (
                        <span className="mr-1.5 rounded-full bg-zinc-200 px-2 py-0.5 text-[10px] text-zinc-600">
                          مصفّاة
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {visibleTrips.length === 0 && (
                  <tr>
                    <td
                      colSpan={showDriver ? 9 : 8}
                      className="px-3 py-6 text-center text-sm text-zinc-500"
                    >
                      لا يوافق البحث أي رحلة.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="flex items-center justify-between gap-3 print:hidden">
        <p className="text-[11px] text-zinc-500">
          {view === "routes"
            ? "اكتب السعر أمام المسار واضغط «طبّق» — يملأ رحلاته كلها ولا يحفظ، ثم راجِع واحفظ."
            : "«الإجمالي الحالي» يشمل المواقع الإضافية والمبيت ويُحدَّث بعد الحفظ."}{" "}
          والرحلة المصفّاة مقفلة — أرقامها مجمَّدة في سند مصروف.
        </p>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || changed.length === 0}
          className="shrink-0 rounded-lg bg-zinc-900 px-5 py-2 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
        >
          {saving
            ? "جارٍ الحفظ..."
            : `حفظ التعديلات${changed.length > 0 ? ` (${formatNumber(changed.length)})` : ""}`}
        </button>
      </div>
    </div>
  );
}
