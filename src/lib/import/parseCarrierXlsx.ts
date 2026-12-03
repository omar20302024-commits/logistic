import * as XLSX from "xlsx";
import { normalizeArabic } from "@/lib/arabic";
import type { ParsedTripRow, ParseResult } from "./parseTripsFile";

/**
 * قارئ تقرير شركة النقل — التنسيق الذي يرسله العميل من نظامه.
 *
 *   الصف 1 : رؤوس الأعمدة
 *   الصف 2 : مجموع اليوم          («02 ديسمبر 2026 … 33650»)
 *   صفوف مزاحة: مجموع كل عميل     («    شركة بيتوتي (1) … 800»)
 *   وبينها  : الرحلات
 *
 * 🔑 الفاصل بين الرحلة والمجموع هو **رقم التتبّع**: صفّ المجموع لا يحمله.
 *    ولا نعتمد على الإزاحة ولا على ترتيب الصفوف — كلاهما يتغيّر بلا إشعار.
 *
 * 🔢 ومجاميع الملف لا تُقرأ أصلاً، وهذا مقصود مرّتين: القاعدة أن يُحسب كل
 *    شيء من الصفوف لا من إجماليٍّ مكتوب، ثم إن مجاميع هذا الملف **تخالف
 *    صفوفه**: صفّ «عنوان القهوة» يقول 27 رحلة و57 نقطة، والصفوف 30 رحلة
 *    و66 نقطة (والمبالغ وحدها مطابقة). فلو قرأناها لورّثنا خطأ العميل.
 *
 * 📌 العميل عمودٌ في كل صف لا سطرٌ فوق الجدول: الملف الواحد يحمل عدّة
 *    عملاء (خمسة في ملف 2 ديسمبر)، فيُربط كلٌّ بشركته في المعاينة.
 *
 * 🚚 «المركبة» ثلاثة حقول في خلية: الماركة/النوع/اللوحة. فُحصت الصفوف
 *    كلّها فانقسمت ثلاثة أجزاء بلا استثناء. و«Unspecified» تُهمَل فلا
 *    تُنشأ أنواع سيارات بهذا الاسم.
 *
 * ⚠️ وقت البدء الفعلي لا يُقرأ — التاريخ من **المخطط** بقرار المستخدم:
 *    هو الممتلئ في كل الصفوف، والفعلي يفرغ أحياناً أو يتأخّر يوماً.
 */

const HEADERS = {
  plannedStart: ["وقت البدء المخطط", "وقت البدء"],
  tracking: ["رقم التتبع", "رقم التتبّع"],
  driver: ["السائق", "اسم السائق"],
  vehicle: ["المركبة", "السيارة"],
  from: ["منطقة المنشأ", "المنشأ"],
  to: ["منطقة الوجهة", "الوجهة"],
  stops: ["عدد نقاط التسليم", "نقاط التسليم"],
  status: ["الحالة"],
  company: ["فوترة أجرة النقل إلى", "فوترة أجرة النقل الى"],
  fare: ["أجرة النقل الأساسية", "اجرة النقل الاساسية", "أجرة النقل"],
} as const;

/** "1,500.00 ريال" → 1500 */
function parseMoney(raw: string): number {
  const cleaned = String(raw ?? "")
    .replace(/[^\d.,-]/g, "")
    .replace(/,/g, "");
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseCount(raw: string): number {
  const n = Number.parseInt(String(raw ?? "").replace(/[^\d]/g, ""), 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * يقبل ما يصدّره هذا التقرير وما قد يصدّره غداً:
 * `2026-12-02` · `2/12/2026` (يوم أولاً) · الرقم التسلسلي لـ Excel.
 */
function parseDate(raw: string): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;

  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const y = Number(iso[1]);
    const mo = Number(iso[2]);
    const d = Number(iso[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
    return null;
  }

  if (/^\d{5}$/.test(s)) {
    const parsed = XLSX.SSF.parse_date_code(Number(s));
    if (parsed) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
    return null;
  }

  const m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  if (year < 100) year += 2000;
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** "Isuzu/Refrigerated Truck/أ ص س 5489" → نوع ولوحة */
function splitVehicle(raw: string): { typeName: string; plateNo: string } {
  const parts = String(raw ?? "")
    .split("/")
    .map((p) => p.trim());
  if (parts.length < 2) return { typeName: "", plateNo: parts[0] ?? "" };

  const plateNo = parts[parts.length - 1] ?? "";
  const typeRaw = parts[parts.length - 2] ?? "";
  // النوع غير المعروف في نظام العميل لا يصير نوعاً عندنا
  const typeName = /^unspecified$/i.test(typeRaw) ? "" : typeRaw;
  return { typeName, plateNo };
}

/** هل هذا الملف بتنسيق تقرير شركة النقل؟ (رقم التتبّع + جهة الفوترة) */
export function isCarrierLayout(rows: string[][]): boolean {
  return rows.some((r) => {
    const cells = r.map((c) => normalizeArabic(String(c ?? "")));
    return (
      cells.some((c) => HEADERS.tracking.some((h) => c === normalizeArabic(h))) &&
      cells.some((c) => HEADERS.company.some((h) => c === normalizeArabic(h)))
    );
  });
}

export function parseCarrierXlsx(rows: string[][]): ParseResult {
  const headerRowIndex = rows.findIndex((r) => {
    const cells = r.map((c) => normalizeArabic(String(c ?? "")));
    return cells.some((c) => HEADERS.tracking.some((h) => c === normalizeArabic(h)));
  });

  if (headerRowIndex === -1) {
    return { ok: false, error: "لم يُعثر على صف الرؤوس — المتوقع عمود «رقم التتبع»" };
  }

  const headerCells = rows[headerRowIndex].map((c) => normalizeArabic(String(c ?? "")));
  const findCol = (names: readonly string[]) =>
    headerCells.findIndex((cell) => names.some((n) => cell === normalizeArabic(n)));

  const col = {
    date: findCol(HEADERS.plannedStart),
    tracking: findCol(HEADERS.tracking),
    driver: findCol(HEADERS.driver),
    vehicle: findCol(HEADERS.vehicle),
    from: findCol(HEADERS.from),
    to: findCol(HEADERS.to),
    stops: findCol(HEADERS.stops),
    status: findCol(HEADERS.status),
    company: findCol(HEADERS.company),
    fare: findCol(HEADERS.fare),
  };

  const missing = (["date", "tracking", "driver", "from", "to", "company", "fare"] as const)
    .filter((k) => col[k] === -1);
  if (missing.length > 0) {
    const label: Record<string, string> = {
      date: "وقت البدء المخطط",
      tracking: "رقم التتبع",
      driver: "السائق",
      from: "منطقة المنشأ",
      to: "منطقة الوجهة",
      company: "فوترة أجرة النقل إلى",
      fare: "أجرة النقل الأساسية",
    };
    return {
      ok: false,
      error: `أعمدة مفقودة في الملف: ${missing.map((k) => label[k]).join("، ")}`,
    };
  }

  const cell = (r: string[], i: number) => (i === -1 ? "" : String(r[i] ?? "").trim());

  const parsed: ParsedTripRow[] = [];
  const seenTracking = new Set<string>();

  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;

    // 🔑 صفّ بلا رقم تتبّع = مجموع يومٍ أو مجموع عميل، لا رحلة
    const tracking = cell(r, col.tracking);
    if (!tracking) continue;

    const date = parseDate(cell(r, col.date));
    const driverName = cell(r, col.driver);
    const companyName = cell(r, col.company);
    const { typeName, plateNo } = splitVehicle(cell(r, col.vehicle));
    const fare = parseMoney(cell(r, col.fare));

    const reasons: string[] = [];
    if (!date) reasons.push("تاريخ غير مقروء");
    if (!driverName) reasons.push("اسم السائق فارغ");
    if (!companyName) reasons.push("جهة الفوترة فارغة");
    if (fare <= 0) reasons.push("أجرة النقل صفر");
    // الملف نفسه قد يُصدَّر مرّتين في نطاق متداخل
    if (seenTracking.has(tracking)) reasons.push(`رقم التتبّع ${tracking} مكرّر في الملف`);
    seenTracking.add(tracking);

    parsed.push({
      rowIndex: i + 1,
      date: date ?? "",
      fromLocation: cell(r, col.from),
      toLocation: cell(r, col.to),
      driverName,
      // 💰 عمود واحد للسعر: لا مواقع إضافية ولا مرتجع في هذا التقرير،
      //    فالأجرة هي سعر الرحلة كاملاً والبنود الأخرى أصفار.
      baseFare: fare,
      extraFee: 0,
      returnFee: 0,
      totalPrice: fare,
      // الملف لا يحمل ترب السائق — يُحلّ من تسعيرة السائق ثم خط السير
      vendorCost: 0,
      statusRaw: cell(r, col.status),
      // الحالة «مكتملة» بقرار المستخدم كبقيّة مسارات الاستيراد، ونص الحالة
      // الأصلي يبقى ظاهراً في المعاينة ليغيّرها بنفسه عند الحاجة
      statusMapped: "completed",
      branchesCount: parseCount(cell(r, col.stops)),
      vehicleTypeName: typeName,
      requester: "",
      companyName,
      plateNo,
      trackingNo: tracking,
      needsReview: reasons.length > 0,
      reviewReason: reasons.join("، "),
    });
  }

  if (parsed.length === 0) {
    return {
      ok: false,
      error: "لم يُعثر على أي رحلة — كل الصفوف بلا رقم تتبّع (مجاميع فقط)",
    };
  }

  const driverNames = [...new Set(parsed.map((p) => p.driverName).filter(Boolean))];
  const companyNames = [
    ...new Set(parsed.map((p) => p.companyName).filter((c): c is string => !!c)),
  ];

  return {
    ok: true,
    // العميل لكل صف، فلا تخمين واحد للملف كله
    companyNameGuess: null,
    rows: parsed,
    driverNames,
    companyNames,
  };
}
