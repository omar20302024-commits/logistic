"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Upload, Loader2 } from "lucide-react";
import { statusLabels } from "@/lib/validation/trip";
import {
  parseImportFile,
  confirmImport,
  type ImportRowInput,
} from "@/app/(dashboard)/trips/import/actions";
import { getOdooPreview } from "@/app/(dashboard)/trips/odoo/actions";
import type { ParsedTripRow } from "@/lib/import/parseTripsFile";
import {
  driverExtraStops,
  resolveBasePayment,
  routeUnmatched,
  type RouteRate,
} from "@/lib/trip-calc";
import { NewDriverTypePicker } from "@/components/trips/NewDriverTypePicker";
import { normalizeArabic } from "@/lib/arabic";
import { rememberDriverAliases } from "@/app/(dashboard)/drivers/alias-actions";
import { rememberCompanyAliases } from "@/app/(dashboard)/companies/alias-actions";

type Option = { id: string; name: string; odoo_partner_id?: number | null };

type DriverOption = Option & {
  default_trip_payment: number;
  extra_stop_rate: number;
  employment_type: "internal" | "external";
  /** اسم مورّده إن كان خارجياً تحت مورّد — للتمييز في القائمة */
  vendor_name?: string | null;
  route_rates: RouteRate[];
  /** رقم السائق في أودو (0071) */
  odoo_partner_id?: number | null;
};

const MONTH_NAMES_AR = ["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];

type EditableRow = ParsedTripRow & {
  driverId: string; // "" يعني سيتم إنشاء سائق جديد باسم driverName
  include: boolean;
  /** نوع السائق الذي سيُنشأ حين لا يُربط الصف بسائق موجود */
  employmentType: "internal" | "external";
  /** مورّد السائق الجديد — "" = خارجي مستقل */
  vendorId: string;
  // الترب الأساسي بعد أن يلمسه المستخدم — فارغ يعني "احسبه من خط السير"
  basePaymentOverride: number | null;
  /** كيف عُرف السائق: برقم أودو، أو باسمٍ بديل، أو بالاسم نفسه */
  matchedVia?: "odoo" | "alias" | "name" | "none";
};

export function ImportWorkflow({
  drivers,
  companies,
  vendors = [],
  globalRouteRates = [],
  source = "file",
  odooReady = false,
  odooMissing = [],
  odooDeployEnv = "",
  driverAliases = {},
  companyAliases = {},
}: {
  drivers: DriverOption[];
  companies: Option[];
  vendors?: Option[];
  /** خطوط السير العامة (0035) — لسائقي الشركة فقط */
  globalRouteRates?: RouteRate[];
  /**
   * مصدر الرحلات: ملف يرفعه المستخدم، أو أودو مباشرةً.
   * والمعاينة بعد الجلب واحدة في الحالتين — فلا شاشتان تفترقان.
   */
  source?: "file" | "odoo";
  /** أودو: هل ضُبطت بيانات الدخول على الاستضافة؟ */
  odooReady?: boolean;
  odooMissing?: string[];
  /** بيئة النشر التي تقرأ الآن (production / preview) */
  odooDeployEnv?: string;
  /**
   * أسماء السائقين البديلة (0071): الاسم الموحَّد ← معرّف السائق.
   * يتعلّمها النظام من اختيارك، فلا تُصحَّح الأسماء كل مرة.
   */
  driverAliases?: Record<string, string>;
  companyAliases?: Record<string, string>;
}) {
  const router = useRouter();

  const [step, setStep] = useState<"upload" | "preview">("upload");
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [newCompanyName, setNewCompanyName] = useState("");

  // نطاق التاريخ (اختياري): الملف قد يحمل شهرين، والمطلوب شهرٌ منهما
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");

  // فترة الجلب من أودو — الشهر الحالي حتى اليوم
  const [odooFrom, setOdooFrom] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
  });
  const [odooTo, setOdooTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [odooNote, setOdooNote] = useState("");
  const [odooMapping, setOdooMapping] = useState<
    { key: string; field: string; label: string }[]
  >([]);
  const [odooNumeric, setOdooNumeric] = useState<
    { field: string; label: string; type: string }[]
  >([]);

  /**
   * ربط عملاء الملف بعملاء النظام — تقرير شركة النقل يحمل العميل في كل صف،
   * فالملف الواحد فيه خمسة عملاء. المفتاح اسم العميل كما كُتب في الملف،
   * والقيمة معرّف عميل موجود أو "" أي «أنشئه بهذا الاسم».
   */
  const [fileCompanies, setFileCompanies] = useState<string[]>([]);
  const [companyMap, setCompanyMap] = useState<Record<string, string>>({});

  /** اسم العميل في المصدر ← رقمه في أودو، يُبنى من الصفوف عند الجلب */
  const [companyOdooIds, setCompanyOdooIds] = useState<Record<string, number>>({});

  /**
   * عميل الصف — بثلاث طبقات، من الأوثق إلى الأضعف:
   *   1) رقم العميل في أودو  (لا يكسره تغيير الاسم)
   *   2) اسمٌ بديل تعلّمه النظام من اختيارك سابقاً
   *   3) الاسم نفسه بعد توحيد الهمزات والتاء والمسافات
   *
   * ⚠️ ولا مطابقة تقريبية هنا عمداً — وهي هنا أخطر منها عند السائقين:
   *    «مطاعم فهد» و«مطاعم فهد بندر» قد يكونان عميلَين، والتخمين بينهما
   *    يُرسل فاتورةً إلى غير صاحبها ولا يظهر الخطأ إلا في تقرير الشركات.
   *    فما لم يُطابَق يبقى فارغاً ويُسأل عنه.
   */
  const matchCompany = (name: string, odooId?: number | null) => {
    if (odooId) {
      const byOdoo = companies.find((c) => c.odoo_partner_id === odooId);
      if (byOdoo) return byOdoo.id;
    }

    const key = normalizeArabic(name);
    const aliasId = companyAliases[key];
    if (aliasId && companies.some((c) => c.id === aliasId)) return aliasId;

    const byName = companies.find((c) => normalizeArabic(c.name) === key);
    return byName?.id ?? "";
  };

  /**
   * سائق الصف — بثلاث طبقات، من الأوثق إلى الأضعف:
   *   1) رقم السائق في أودو  (لا يكسره تغيير الاسم)
   *   2) اسمٌ بديل تعلّمه النظام من اختيارك سابقاً
   *   3) الاسم نفسه بعد توحيد الهمزات والتاء والمسافات
   *
   * ⚠️ ولا مطابقة تقريبية هنا عمداً: «محمد علي» و«محمد علي حسن» سائقان
   *    مختلفان، والتخمين بينهما يحوّل تربات رجلٍ إلى آخر ولا يظهر الخطأ
   *    إلا في كشف حساب. فما لم يُطابَق يبقى فارغاً ويُسأل عنه.
   */
  const matchDriver = (name: string, odooId?: number | null) => {
    if (odooId) {
      const byOdoo = drivers.find((d) => d.odoo_partner_id === odooId);
      if (byOdoo) return { id: byOdoo.id, via: "odoo" as const };
    }

    const key = normalizeArabic(name);
    const aliasId = driverAliases[key];
    if (aliasId && drivers.some((d) => d.id === aliasId)) {
      return { id: aliasId, via: "alias" as const };
    }

    const byName = drivers.find((d) => normalizeArabic(d.name) === key);
    if (byName) return { id: byName.id, via: "name" as const };

    return { id: "", via: "none" as const };
  };

  const newDriversCount = useMemo(
    () => new Set(rows.filter((r) => r.include && !r.driverId).map((r) => r.driverName)).size,
    [rows]
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setParsing(true);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const result = await parseImportFile(formData);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if (result.rows.length === 0) {
        toast.error("لم يتم العثور على أي رحلات في الملف");
        return;
      }

      const editable: EditableRow[] = result.rows.map((r) => {
        const matched = matchDriver(r.driverName, r.driverOdooId);
        return {
          ...r,
          driverId: matched.id,
          matchedVia: matched.via,
          include: true,
          employmentType: "internal",
          vendorId: "",
          // الملف إن حمل ترباً فعلياً فهو يغلب خط السير — احترام الملف أولاً
          basePaymentOverride: r.vendorCost > 0 ? r.vendorCost : null,
        };
      });
      setRows(editable);

      // أسماء العملاء من الملف — تُربط بالطبقات الثلاث (0075)
      const names = result.companyNames ?? [];
      setFileCompanies(names);
      setCompanyOdooIds({});
      setCompanyMap(Object.fromEntries(names.map((n) => [n, matchCompany(n)])));

      if (result.companyNameGuess) {
        const existingCompany = companies.find(
          (c) => c.name.trim().toLowerCase() === result.companyNameGuess!.trim().toLowerCase()
        );
        if (existingCompany) setCompanyId(existingCompany.id);
        else setNewCompanyName(result.companyNameGuess);
      }

      setStep("preview");
    } finally {
      setParsing(false);
      e.target.value = "";
    }
  };

  /**
   * جلب من أودو — ثم **نفس** شاشة المعاينة بالحرف.
   *
   * 🔑 الرحلات التي استُوردت من قبل تأتي مُعلَّمة فتُستبعَد افتراضياً ولا
   *    تُحذف من القائمة: تراها وتعرف لِمَ لم تُستورد، وتستطيع تحديدها
   *    عمداً إن أردت. والإخفاء كان سيجعل العدد المفقود لغزاً.
   */
  const handleOdooFetch = async () => {
    setParsing(true);
    try {
      const result = await getOdooPreview(odooFrom, odooTo);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }

      const editable: EditableRow[] = result.rows.map((r) => {
        const matched = matchDriver(r.driverName, r.driverOdooId);
        return {
          ...r,
          driverId: matched.id,
          matchedVia: matched.via,
          include: !r.alreadyImported,
          employmentType: "internal",
          vendorId: "",
          basePaymentOverride: r.vendorCost > 0 ? r.vendorCost : null,
        };
      });
      setRows(editable);

      const names = result.companyNames;
      setFileCompanies(names);

      // اسم العميل ← رقمه في أودو، من الصفوف نفسها
      const odooIds: Record<string, number> = {};
      for (const r of result.rows) {
        if (r.companyName && r.companyOdooId) odooIds[r.companyName] = r.companyOdooId;
      }
      setCompanyOdooIds(odooIds);
      setCompanyMap(
        Object.fromEntries(names.map((n) => [n, matchCompany(n, odooIds[n] ?? null)]))
      );

      const notes: string[] = [`${result.newCount} رحلة جديدة`];
      if (result.alreadyCount > 0) notes.push(`${result.alreadyCount} مستوردة من قبل`);
      if (result.missingFields.length > 0) {
        notes.push(`حقول لم تُعرف في أودو: ${result.missingFields.join("، ")}`);
      }
      setOdooNote(notes.join(" · "));
      setOdooMapping(result.mapping);
      setOdooNumeric(result.numericFields);

      setStep("preview");
    } finally {
      setParsing(false);
    }
  };

  const updateRow = (index: number, patch: Partial<EditableRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  /**
   * ترب الصف كما سيُحفظ بالضبط — نفس أولوية نموذج الرحلة ونفس معادلة المشغّل:
   *   الأساسي = ما كتبه المستخدم أو الملف، وإلا ترب خط السير، وإلا الافتراضي العام
   *   الإجمالي = الأساسي + (المواقع الإضافية × معدَّل السائق)
   * والمواقع الإضافية تخصم موقعاً عن كل مدينة تنزيل — من driverExtraStops.
   */
  const calcRow = (r: EditableRow) => {
    const driver = drivers.find((d) => d.id === r.driverId);
    const rates = driver?.route_rates ?? [];

    // الموردون لا يرثون خطوط السير العامة (0035)
    const applicableGlobal = driver?.employment_type === "external" ? [] : globalRouteRates;

    const base =
      r.basePaymentOverride ??
      (driver
        ? resolveBasePayment(
            rates,
            applicableGlobal,
            driver.default_trip_payment,
            r.fromLocation,
            r.toLocation,
            driver.employment_type
          )
        : 0);

    const stops = driverExtraStops(r.branchesCount ?? 0, r.fromLocation, r.toLocation);
    const extra = stops * (driver?.extra_stop_rate ?? 0);

    return {
      base,
      stops,
      extra,
      total: base + extra,
      // خطوط سير محفوظة لكن لا شيء طابق — الصمت هنا يخفي اختلاف إملاء
      unmatched: driver
        ? routeUnmatched(rates, applicableGlobal, r.fromLocation, r.toLocation)
        : false,
      isNewDriver: !driver,
    };
  };

  const unmatchedCount = rows.filter((r) => r.include && calcRow(r).unmatched).length;

  /** مدى تواريخ الملف وشهوره — تُعرض كما هي ليختار منها بلا كتابة */
  const fileDates = rows.map((r) => r.date).filter(Boolean).sort();
  const fileFrom = fileDates[0] ?? "";
  const fileTo = fileDates[fileDates.length - 1] ?? "";
  const fileMonths = Array.from(new Set(fileDates.map((d) => d.slice(0, 7)))).sort();

  const inRange = (date: string) =>
    (!rangeFrom || date >= rangeFrom) && (!rangeTo || date <= rangeTo);

  const outOfRange = rows.filter((r) => r.date && !inRange(r.date)).length;

  /**
   * النطاق يعمل بتعليم الصفوف لا بإخفائها: فالعدّادات والحفظ ولوحة
   * العملاء كلها تقرأ `include` أصلاً، فلا يفترق المعروض عمّا يُحفظ.
   * وبعد تطبيقه يبقى بإمكانك إلغاء تحديد صفٍّ بعينه كالمعتاد.
   */
  const applyRange = (from: string, to: string) => {
    setRangeFrom(from);
    setRangeTo(to);
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        include: !r.date
          ? r.include
          : (!from || r.date >= from) && (!to || r.date <= to),
      }))
    );
  };

  const handleConfirm = async () => {
    const included = rows.filter((r) => r.include);
    if (included.length === 0) {
      toast.error("اختر صفاً واحداً على الأقل للاستيراد");
      return;
    }
    // عميل الملف مطلوب فقط حين لا تحمل الصفوف عميلها بنفسها
    const perRowCompanies = fileCompanies.length > 0;
    if (!perRowCompanies && !companyId && !newCompanyName.trim()) {
      toast.error("اختر شركة موجودة أو أدخل اسم شركة جديدة");
      return;
    }

    setSubmitting(true);
    const payload: ImportRowInput[] = included.map((r) => ({
      date: r.date,
      fromLocation: r.fromLocation,
      toLocation: r.toLocation,
      driverId: r.driverId,
      newDriverName: r.driverId ? "" : r.driverName,
      employmentType: r.employmentType,
      vendorId: r.vendorId || null,
      baseFare: r.baseFare,
      totalPrice: r.totalPrice,
      extraAmount: r.extraFee,
      overnightFare: r.returnFee,
      // الأساسي فقط؛ صفر يعني "حلّه من خط السير على الخادم". المواقع الإضافية
      // يضيفها المشغّل في قاعدة البيانات فلا تُرسل من هنا.
      driverTripPayment: r.basePaymentOverride ?? 0,
      branchesCount: r.branchesCount ?? 0,
      vehicleTypeName: r.vehicleTypeName ?? "",
      requester: r.requester ?? "",
      status: r.statusMapped,
      notes: r.statusRaw,
      // عميل الصف: المربوط من قائمة الملف، وإلّا يُنشأ باسمه كما في الملف
      companyId: r.companyName ? companyMap[r.companyName] || undefined : undefined,
      newCompanyName:
        r.companyName && !companyMap[r.companyName] ? r.companyName : undefined,
      plateNo: r.plateNo,
      // مزامنة أودو: يُحفظ مع الرحلة فلا تتكرّر في المزامنة التالية
      sourceKey: r.sourceKey ?? null,
    }));

    const result = await confirmImport(companyId, newCompanyName, payload);

    if (!result.ok) {
      setSubmitting(false);
      toast.error(result.error);
      return;
    }

    // 🔑 يتعلّم النظام الأسماء التي ربطتها **أنت**: الصفوف التي لها سائق
    //    قائم واسمها في المصدر يخالف اسمه عندنا. فلا يُسأل عنها ثانيةً.
    //    ولا يُسجَّل شيء عن سائق أُنشئ الآن — اسمه عندنا هو اسم المصدر نفسه.
    const toLearn = included
      .filter((r) => r.driverId && r.driverName.trim())
      .filter((r) => {
        const d = drivers.find((x) => x.id === r.driverId);
        return d && normalizeArabic(d.name) !== normalizeArabic(r.driverName);
      })
      .map((r) => ({
        name: r.driverName,
        driverId: r.driverId,
        odooPartnerId: r.driverOdooId ?? null,
        source: source === "odoo" ? "odoo" : "file",
      }));

    if (toLearn.length > 0) {
      const learned = await rememberDriverAliases(toLearn);
      // فشل التعلُّم لا يُبطل استيراداً تمّ — يُقال ويُمضى
      if (learned.error) toast.error(learned.error);
    }

    // 🔑 وكذلك العملاء: الأسماء التي ربطتها **أنت** بعميلٍ قائم واسمها في
    //    المصدر يخالف اسمه عندنا. ولا يُسجَّل شيء عن عميلٍ أُنشئ الآن —
    //    اسمه عندنا هو اسم المصدر نفسه.
    const companiesToLearn = fileCompanies
      .filter((name) => {
        const id = companyMap[name];
        if (!id || !name.trim()) return false;
        const c = companies.find((x) => x.id === id);
        return c && normalizeArabic(c.name) !== normalizeArabic(name);
      })
      .map((name) => ({
        name,
        companyId: companyMap[name],
        odooPartnerId: companyOdooIds[name] ?? null,
        source: source === "odoo" ? "odoo" : "file",
      }));

    if (companiesToLearn.length > 0) {
      const learnedCompanies = await rememberCompanyAliases(companiesToLearn);
      if (learnedCompanies.error) toast.error(learnedCompanies.error);
    }

    setSubmitting(false);

    toast.success(
      [
        `تم استيراد ${result.createdTrips} رحلة`,
        result.createdDrivers ? `${result.createdDrivers} سائق جديد` : "",
        result.createdCompanies ? `${result.createdCompanies} عميل جديد` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    );
    router.push("/trips");
  };

  if (step === "upload" && source === "odoo") {
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
        {!odooReady ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-medium">إعدادات أودو ناقصة على الاستضافة</p>
            <p className="mt-1 text-xs">
              أضِف المتغيّرات التالية ثم أعد النشر:{" "}
              <span dir="ltr" className="font-mono">
                {odooMissing.join(" · ")}
              </span>
            </p>
            <p className="mt-1 text-xs">
              كلمة المرور تُكتب في إعدادات الاستضافة وحدها — لا في النظام ولا في أي رسالة.
            </p>
            {odooDeployEnv && (
              <p className="mt-2 border-t border-amber-200 pt-2 text-xs">
                هذه الصفحة تعمل الآن على نشر:{" "}
                <span dir="ltr" className="font-mono font-bold">
                  {odooDeployEnv}
                </span>
                {odooDeployEnv === "preview" &&
                  " — والمتغيّرات المضبوطة على Production لا تصل إليه. افتح رابط الإنتاج، أو اضبط المتغيّرات على البيئات الثلاث."}
              </p>
            )}
          </div>
        ) : (
          <>
            <h3 className="mb-1 text-sm font-bold text-zinc-900">جلب الرحلات من أودو</h3>
            <p className="mb-4 text-xs text-zinc-500">
              تُقرأ قراءةً فقط. والرحلات التي استُوردت من قبل تُستبعَد تلقائياً — رقم
              السجلّ في أودو ثابت لا يتحرّك.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-zinc-500">من تاريخ</label>
                <input
                  type="date"
                  dir="ltr"
                  value={odooFrom}
                  onChange={(e) => setOdooFrom(e.target.value)}
                  className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-zinc-500">إلى تاريخ</label>
                <input
                  type="date"
                  dir="ltr"
                  value={odooTo}
                  onChange={(e) => setOdooTo(e.target.value)}
                  className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
                />
              </div>
              <button
                type="button"
                onClick={handleOdooFetch}
                disabled={parsing}
                className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
              >
                {parsing ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                {parsing ? "جارٍ الجلب..." : "جلب الرحلات"}
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  if (step === "upload") {
    return (
      <div className="rounded-2xl border-2 border-dashed border-zinc-300 bg-white p-12 text-center">
        <Upload className="mx-auto mb-3 text-zinc-400" size={32} />
        <p className="mb-4 text-sm text-zinc-500">
          اختر ملف الرحلات — Excel (.xlsx) أو تقرير (.xls / .htm)
        </p>
        <label className="mx-auto inline-flex cursor-pointer items-center gap-2 rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-zinc-800">
          {parsing ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
          {parsing ? "جارٍ التحليل..." : "اختيار ملف"}
          <input type="file" accept=".xls,.xlsx,.htm,.html" onChange={handleFileChange} disabled={parsing} className="hidden" />
        </label>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {odooNote && (
        <div className="rounded-2xl border border-zinc-200 bg-white px-4 py-3 shadow-sm">
          <p className="text-sm text-zinc-700">
            <span className="font-medium text-zinc-900">نتيجة الجلب من أودو:</span> {odooNote}
          </p>
          {odooMapping.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-800">
                الحقول التي قُرئت من أودو ({odooMapping.length})
              </summary>
              {/* الربط معروضٌ عمداً: خطأٌ صامت في عمود مبلغٍ أسوأ من عمود فارغ */}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {odooMapping.map((m) => (
                  <span
                    key={m.key}
                    className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] text-zinc-600"
                  >
                    {m.key} ← <span dir="ltr">{m.field}</span>
                    {m.label ? ` (${m.label})` : ""}
                  </span>
                ))}
              </div>
            </details>
          )}
          {odooNumeric.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-800">
                كل حقول المبالغ والأرقام في أودو ({odooNumeric.length}) — للتشخيص
              </summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {odooNumeric.map((f) => (
                  <span
                    key={f.field}
                    className="rounded-lg border border-zinc-200 px-2 py-1 text-[11px] text-zinc-500"
                  >
                    <span dir="ltr">{f.field}</span>
                    {f.label ? ` — ${f.label}` : ""} <span dir="ltr">({f.type})</span>
                  </span>
                ))}
              </div>
            </details>
          )}
        </div>
      )}

      {/* نطاق التاريخ: الملف قد يحمل شهرين والمطلوب شهرٌ منهما */}
      {fileDates.length > 0 && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
          <div className="mb-3">
            <h3 className="text-sm font-bold text-zinc-900">فترة الاستيراد</h3>
            <p className="text-xs text-zinc-500">
              الملف يغطّي <span dir="ltr">{fileFrom}</span> ← <span dir="ltr">{fileTo}</span>
              {" "}
              — اتركها فارغة لاستيراد كل الأيام، أو حدّد نطاقاً.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-zinc-500">من تاريخ</label>
              <input
                type="date"
                dir="ltr"
                value={rangeFrom}
                min={fileFrom}
                max={fileTo}
                onChange={(e) => applyRange(e.target.value, rangeTo)}
                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-zinc-500">إلى تاريخ</label>
              <input
                type="date"
                dir="ltr"
                value={rangeTo}
                min={fileFrom}
                max={fileTo}
                onChange={(e) => applyRange(rangeFrom, e.target.value)}
                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
              />
            </div>

            {fileMonths.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-zinc-500">شهور الملف:</span>
                {fileMonths.map((m) => {
                  const [y, mo] = m.split("-").map(Number);
                  const last = new Date(y, mo, 0).getDate();
                  const first = `${m}-01`;
                  const end = `${m}-${String(last).padStart(2, "0")}`;
                  const active = rangeFrom === first && rangeTo === end;
                  const count = rows.filter((r) => r.date.startsWith(m)).length;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => applyRange(active ? "" : first, active ? "" : end)}
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        active
                          ? "bg-zinc-900 text-white"
                          : "border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
                      }`}
                    >
                      {MONTH_NAMES_AR[mo - 1]} {y} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            {(rangeFrom || rangeTo) && (
              <button
                type="button"
                onClick={() => applyRange("", "")}
                className="rounded-lg border border-zinc-300 px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
              >
                كل الأيام
              </button>
            )}

            {outOfRange > 0 && (
              <span className="mr-auto rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {outOfRange} رحلة خارج النطاق — لن تُستورد
              </span>
            )}
          </div>
        </div>
      )}

      {fileCompanies.length > 0 ? (
        /* تقرير شركة النقل: العميل عمودٌ في كل صف، فيُربط كلُّ اسمٍ مرة واحدة */
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
          <div className="mb-3">
            <h3 className="text-sm font-bold text-zinc-900">
              عملاء الملف ({fileCompanies.length})
            </h3>
            <p className="text-xs text-zinc-500">
              الملف يحمل العميل في كل رحلة. اربط كل اسم بعميل موجود، أو اتركه ليُنشأ
              بالاسم نفسه.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            {fileCompanies.map((name) => {
              const count = rows.filter((r) => r.include && r.companyName === name).length;
              return (
                <div key={name} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm text-zinc-800" title={name}>
                    {name}
                  </span>
                  <span className="shrink-0 text-xs text-zinc-400">{count} رحلة</span>
                  <select
                    value={companyMap[name] ?? ""}
                    onChange={(e) =>
                      setCompanyMap((p) => ({ ...p, [name]: e.target.value }))
                    }
                    className={`min-w-[220px] rounded-lg border px-3 py-1.5 text-xs outline-none focus:border-zinc-900 ${
                      companyMap[name] ? "border-zinc-300" : "border-amber-300 bg-amber-50"
                    }`}
                  >
                    <option value="">-- عميل جديد بهذا الاسم --</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
          <div className="mt-3 border-t border-zinc-100 pt-3 text-sm text-zinc-500">
            {rows.filter((r) => r.include).length} رحلة محددة
            {newDriversCount > 0 && ` — ${newDriversCount} سائق جديد سيُنشأ`}
          </div>
        </div>
      ) : (
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-zinc-500">الشركة (العميل)</label>
            <select
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              className="min-w-[200px] rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
            >
              <option value="">-- شركة جديدة (اكتب اسمها) --</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          {!companyId && (
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-zinc-500">اسم الشركة الجديدة</label>
              <input
                value={newCompanyName}
                onChange={(e) => setNewCompanyName(e.target.value)}
                className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
              />
            </div>
          )}
          <div className="mr-auto text-sm text-zinc-500">
            {rows.filter((r) => r.include).length} رحلة محددة
            {newDriversCount > 0 && ` — ${newDriversCount} سائق جديد سيُنشأ`}
          </div>
        </div>
      </div>
      )}

      <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-100 text-right text-xs text-zinc-500">
                <th className="px-3 py-3 font-medium"></th>
                <th className="px-3 py-3 font-medium">التاريخ</th>
                {fileCompanies.length > 0 && (
                  <th className="px-3 py-3 font-medium">العميل</th>
                )}
                <th className="px-3 py-3 font-medium">من</th>
                <th className="px-3 py-3 font-medium">إلى</th>
                <th className="px-3 py-3 font-medium">الفروع</th>
                <th className="px-3 py-3 font-medium">السائق</th>
                <th className="px-3 py-3 font-medium">ترب الرحلة</th>
                <th className="px-3 py-3 font-medium">إجمالي الترب</th>
                <th className="px-3 py-3 font-medium">السعر الكلي</th>
                <th className="px-3 py-3 font-medium">الحالة</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const calc = calcRow(r);
                return (
                  <tr
                    key={i}
                    className={`border-b border-zinc-50 ${!r.include ? "opacity-40" : ""} ${
                      r.needsReview ? "bg-amber-50" : ""
                    }`}
                  >
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={r.include}
                        onChange={(e) => updateRow(i, { include: e.target.checked })}
                        className="h-4 w-4 rounded border-zinc-300"
                      />
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap" dir="ltr">
                      <input
                        type="date"
                        value={r.date}
                        onChange={(e) => updateRow(i, { date: e.target.value })}
                        className="w-32 rounded border border-zinc-200 px-1.5 py-1 text-xs"
                      />
                    </td>
                    {fileCompanies.length > 0 && (
                      <td className="max-w-40 px-3 py-2 text-xs text-zinc-600">
                        <div className="truncate" title={r.companyName ?? ""}>
                          {r.companyName ?? "—"}
                        </div>
                        {r.plateNo && (
                          <div className="text-[10px] text-zinc-400" dir="ltr">
                            {r.plateNo}
                          </div>
                        )}
                      </td>
                    )}
                    <td className="px-3 py-2">
                      <input
                        value={r.fromLocation}
                        onChange={(e) => updateRow(i, { fromLocation: e.target.value })}
                        className="w-28 rounded border border-zinc-200 px-1.5 py-1 text-xs"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        value={r.toLocation}
                        onChange={(e) => updateRow(i, { toLocation: e.target.value })}
                        className="w-28 rounded border border-zinc-200 px-1.5 py-1 text-xs"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        min={0}
                        dir="ltr"
                        value={r.branchesCount ?? 0}
                        onChange={(e) =>
                          updateRow(i, { branchesCount: Number(e.target.value) || 0 })
                        }
                        className="w-14 rounded border border-zinc-200 px-1.5 py-1 text-right text-xs"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col gap-1">
                        <select
                          value={r.driverId}
                          onChange={(e) =>
                            // التصحيح اليدوي يُلغي وسم «رُبط تلقائياً»، ثم
                            // يُسجَّل الاختيار الجديد عند الحفظ فينتقل الربط
                            updateRow(i, { driverId: e.target.value, matchedVia: "none" })
                          }
                          className="rounded border border-zinc-200 px-1.5 py-1 text-xs"
                        >
                          <option value="">جديد: {r.driverName}</option>
                          {drivers.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                              {d.vendor_name ? ` — ${d.vendor_name}` : ""}
                            </option>
                          ))}
                        </select>

                        {/* ⚠️ الربط التلقائي يُعلَن ولا يُخفى: ربطٌ خاطئ
                            يتكرّر صامتاً كل مرة، فإظهاره هو ما يجعله
                            قابلاً للاكتشاف والتصحيح */}
                        {r.driverId && (r.matchedVia === "alias" || r.matchedVia === "odoo") && (
                          <span className="text-[10px] text-amber-700">
                            {r.matchedVia === "odoo"
                              ? `رُبط برقم أودو — في المصدر: ${r.driverName}`
                              : `اسم بديل محفوظ — في المصدر: ${r.driverName}`}
                          </span>
                        )}

                        {/* النوع والمورّد يُسألان عند الإنشاء وحده */}
                        {!r.driverId && (
                          <NewDriverTypePicker
                            employmentType={r.employmentType}
                            vendorId={r.vendorId}
                            vendors={vendors}
                            onChange={(patch) => updateRow(i, patch)}
                          />
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        step="0.01"
                        dir="ltr"
                        value={calc.base}
                        onChange={(e) =>
                          updateRow(i, { basePaymentOverride: Number(e.target.value) || 0 })
                        }
                        className={`w-20 rounded border px-1.5 py-1 text-xs text-right ${
                          calc.unmatched ? "border-amber-400 bg-amber-50" : "border-zinc-200"
                        }`}
                        title={
                          calc.unmatched
                            ? "لم يتطابق أي خط سير محفوظ — هذا هو الترب الافتراضي العام"
                            : undefined
                        }
                      />
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap" dir="ltr">
                      <span className="font-semibold text-zinc-900">{calc.total.toFixed(2)}</span>
                      {calc.stops > 0 && (
                        <span className="mr-1 text-[10px] text-zinc-400">
                          (+{calc.stops} موقع)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        step="0.01"
                        dir="ltr"
                        value={r.totalPrice}
                        onChange={(e) => updateRow(i, { totalPrice: Number(e.target.value) || 0 })}
                        className="w-24 rounded border border-zinc-200 px-1.5 py-1 text-right text-xs"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={r.statusMapped}
                        onChange={(e) =>
                          updateRow(i, { statusMapped: e.target.value as EditableRow["statusMapped"] })
                        }
                        className="rounded border border-zinc-200 px-1.5 py-1 text-xs"
                      >
                        {Object.entries(statusLabels).map(([v, l]) => (
                          <option key={v} value={v}>{l}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {unmatchedCount > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <strong>{unmatchedCount}</strong> صفاً للسائق فيه خطوط سير محفوظة لكن لم يتطابق أي
          منها مع «من/إلى» المكتوبتين، فأُخذ الترب الافتراضي العام (الخانة بإطار برتقالي).
          راجع إملاء المدن أو اكتب الترب يدوياً.
        </div>
      )}

      <p className="text-xs text-zinc-400">
        ترب الرحلة يُملأ من خط سير السائق المحفوظ، وإن لم يتطابق فمن تربه الافتراضي العام —
        ولو كان الملف يحمل ترباً فهو يغلبهما. وإجمالي الترب يضيف المواقع الإضافية بمعدَّل
        السائق، بعد خصم موقع عن كل مدينة تنزيل لأنه محسوب ضمن الرحلة الأساسية.
      </p>

      <p className="text-xs text-zinc-400">
        السعر الكلي يُستورد كما هو في الملف ولا يُعاد حسابه من المواقع — فالعملاء الذين
        يسعّرون بالمسافة لا بعدد الفروع تبقى أسعارهم كما اتُّفق عليها. الصفوف الملوّنة
        تحتاج مراجعة (تاريخ غير مقروء أو اسم سائق فارغ).
      </p>

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => setStep("upload")}
          className="rounded-lg border border-zinc-300 px-5 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
        >
          رفع ملف آخر
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={submitting}
          className="rounded-lg bg-zinc-900 px-6 py-2.5 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
        >
          {submitting ? "جارٍ الاستيراد..." : "تأكيد الاستيراد"}
        </button>
      </div>
    </div>
  );
}
