import * as XLSX from "xlsx";
import { normalizeArabic } from "@/lib/arabic";
import type { ParsedTripRow, ParseResult } from "./parseTripsFile";

/**
 * قارئ «مطابقة حركة النقليات» — الملف الذي تُعدّه المؤسسة شهرياً.
 *
 *   ورقة لكل عميل (تسع أوراق في ملف ديسمبر)
 *   فوق كل ورقة: من / التاريخ / الي: اسم العميل
 *   ثم صف الرؤوس، ثم الرحلات، ثم المجاميع والتوقيعات
 *
 * وهو يختلف عن تقرير شركة النقل في كل شيء تقريباً، ولذلك قارئٌ مستقل:
 *
 * 🔑 **الأعمدة تختلف من ورقة لأخرى**: 11 إلى 14 عموداً بترتيب مختلف،
 *    وبنود إضافية غير ثابتة (موقع آخر / مواقع متعددة / مبيت / تأخير /
 *    رجيع...). فالربط بالاسم مع مرادفاته، والبنود المتشابهة تُطوى في
 *    خانة واحدة — لا عمود ثابت الموضع في هذا الملف إطلاقاً.
 *
 * 🔑 **صف الرؤوس ليس في موضع ثابت** (الثاني أو الثالث أو الرابع حسب
 *    الورقة)، فيُبحث عنه: أول صف فيه «التاريخ» و«السائق» معاً.
 *
 * ⚠️ **التاريخ بلا سنة**: «1/12» و«28/11». والسنة من عنوان الملف
 *    («مطابقة حركة نقليات شهر ديسمبر 12/2026») ثم بالسنة **الأقرب** إلى
 *    شهره — فـ«28/12» في ملف يناير رحلةُ ديسمبر الماضي لا القادم.
 *
 * ⚠️ والفترة تُؤخذ **للملف كله بالأغلبية** لا لكل ورقة على حدة: عناوين
 *    الأوراق متضاربة في الملف الواحد («شهر ديسمبر (11/2026)» في ورقة،
 *    و«شهر اكتوبر (12/2026)» في أخرى، وسبعٌ تقول 12/2026). والأخذ بعنوان
 *    كل ورقة قذف 11 رحلة إلى ديسمبر 2025 في أول فحص.
 *
 * 💰 **المبالغ نصوص**: « 2,800.00 SAR » و« -   SAR » (الشرطة = صفر)،
 *    وفي ورقةٍ كُتبت ARS سهواً. تُنزع الحروف والفواصل ويبقى الرقم.
 *
 * 🚫 **ما لا يُستورد**: الصفوف التي فيها رقم تسلسلي بلا تاريخ أو بلا
 *    سائق — وهي الأغلبية (849 صفاً في ورقة واحدة مقابل 242 رحلة)، ومنها
 *    صفوف ليست رحلات أصلاً («ايجار 3 سيارة»، «راتب عامل شهري») وصفوف
 *    المجاميع والتوقيعات. والشرط واحد يكفيها جميعاً: لا تاريخ أو لا
 *    سائق = ليس رحلة.
 */

/** الرؤوس ومرادفاتها. البنود المتشابهة تُطوى في خانة واحدة. */
const HEADERS = {
  serial: ["العدد", "م", "#"],
  date: ["التاريخ"],
  driver: ["السائق", "اسم السائق"],
  vehicleType: ["نوع السيارة", "نوع  السيارة", "النوع"],
  plate: ["رقم السيارة", "اللوحة"],
  from: ["التحميل", "نقطة التحميل", "من"],
  to: ["التنزيل", "نقطة التنزيل", "إلى", "الي"],
  fare: ["الاجرة", "الأجرة", "الاجره"],
  // المواقع الإضافية بأسمائها كلها
  extra: [
    "موقع آخر",
    "موقع اخر",
    "موقع تحميل اخري",
    "موقع تحميل أخرى",
    "مواقع متعددة",
    "مواقع اخري",
    "مواقع أخرى",
  ],
  // المبيت والتأخير والرجيع: بندٌ واحد عندنا («المبيت/المرتجع»)
  overnight: ["مبيت", "تأخير", "مبيت - تأخير", "عمال تنزيل/ مبيت", "عمال تنزيل / مبيت"],
  returnFee: ["رجيع", "مرتجع", "أجرة المرتجع"],
  extraCount: ["عدد المواقع الاضافيه", "عدد المواقع الإضافية", "الفروع", "عدد الفروع"],
  total: ["السعر", "السعــــــــر", "الاجمالي", "الإجمالي"],
  requester: ["صاحب الطلب"],
  notes: ["ملاحظة", "ملاحظات"],
} as const;

const MONTH_NAMES: Record<string, number> = {
  يناير: 1, فبراير: 2, مارس: 3, ابريل: 4, أبريل: 4, مايو: 5, يونيو: 6,
  يوليو: 7, اغسطس: 8, أغسطس: 8, سبتمبر: 9, اكتوبر: 10, أكتوبر: 10,
  نوفمبر: 11, ديسمبر: 12,
};

/** « 2,800.00 SAR » → 2800 · « -   SAR » → 0 */
function parseMoney(raw: unknown): number {
  const cleaned = String(raw ?? "")
    .replace(/[^\d.,-]/g, "")
    .replace(/,/g, "");
  // الشرطة وحدها تعني صفراً في هذا الملف، لا رقماً سالباً
  if (!/\d/.test(cleaned)) return 0;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseCount(raw: unknown): number {
  const n = Number.parseInt(String(raw ?? "").replace(/[^\d]/g, ""), 10);
  return Number.isFinite(n) ? n : 0;
}

/** نصّ الخلية بعد توحيد المسافات وكسور الأسطر (الرؤوس فيها \r\n) */
function cellText(raw: unknown): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim();
}

/**
 * سنة الملف وشهره من عنوانه: «مطابقة حركة نقليات شهر ديسمبر 12/2026».
 * وإن لم يُعثر عليه فمن أول تاريخ كامل في الصفوف العليا.
 */
function readPeriod(rows: unknown[][]): { year: number; month: number } | null {
  const head = rows.slice(0, 8);
  const cells = head.flatMap((r) => r.map(cellText)).filter(Boolean);

  // ⚠️ العنوان أولاً وفي مرور مستقل، لا بالترتيب داخل الصف: ورقة «مخابز
  //    عماد» تضع تاريخ «من» (12/1/26) **قبل** العنوان في الصف نفسه، فلو
  //    فاز السابق لصار شهر الملف يناير، ولانقلبت رحلة «4/12» إلى ديسمبر
  //    2025 — سنةً كاملةً إلى الوراء. وقد وقع هذا فعلاً في أول فحص.
  for (const s of cells) {
    if (!s.includes("شهر")) continue;
    const my = s.match(/(\d{1,2})\s*\/\s*(\d{4})/);
    if (my) return { year: Number(my[2]), month: Number(my[1]) };
  }

  // «شهر ديسمبر ... 2026» بالاسم حين لا يُكتب الشهر رقماً
  for (const s of cells) {
    if (!s.includes("شهر")) continue;
    const yr = s.match(/(\d{4})/);
    if (!yr) continue;
    for (const [name, m] of Object.entries(MONTH_NAMES)) {
      if (s.includes(name)) return { year: Number(yr[1]), month: m };
    }
  }

  // وأخيراً تاريخ كامل في ترويسة «من:» — يوم/شهر/سنة
  for (const s of cells) {
    const full = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (full) {
      let y = Number(full[3]);
      if (y < 100) y += 2000;
      return { year: y, month: Number(full[2]) };
    }
  }

  return null;
}

/**
 * «28/11» + فترة الملف → 2026-11-28.
 *
 * ⚠️ السنة تُختار **بالأقرب** إلى شهر الملف لا بمقارنةٍ بسيطة. والسبب
 *    تجربة: عناوين الأوراق متضاربة في الملف نفسه، فقاعدة «شهر أكبر =
 *    السنة السابقة» قذفت 11 رحلة من ديسمبر 2026 إلى ديسمبر 2025.
 *    والأقرب يصيب في الحالتين: «1/12» في ملف ديسمبر 2026 ديسمبرُه،
 *    و«28/12» في ملف يناير 2027 ديسمبرُ 2026.
 */
function parseDayMonth(
  raw: unknown,
  period: { year: number; month: number } | null
): string | null {
  const s = cellText(raw);
  if (!s) return null;

  const full = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (full) {
    let y = Number(full[3]);
    if (y < 100) y += 2000;
    const d = Number(full[1]);
    const mo = Number(full[2]);
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }

  const dm = s.match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (!dm || !period) return null;

  const day = Number(dm[1]);
  const month = Number(dm[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;

  // السنة الأقرب إلى شهر الملف
  const target = period.year * 12 + period.month;
  let year = period.year;
  let best = Infinity;
  for (const y of [period.year - 1, period.year, period.year + 1]) {
    const distance = Math.abs(y * 12 + month - target);
    if (distance < best) {
      best = distance;
      year = y;
    }
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * فترة الملف كله بالأغلبية — لا بعنوان كل ورقة.
 *
 * 🔑 الأوراق تتناقض وهي تصف الملف نفسه، فالأغلبية أقرب للحقيقة من أي
 *    ورقةٍ بعينها. وعند التعادل تُقدَّم الأحدث، فالملف يُسمّى بآخر شهر فيه.
 */
function readWorkbookPeriod(
  workbook: XLSX.WorkBook
): { year: number; month: number } | null {
  const votes = new Map<string, number>();

  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: true,
    });
    const p = readPeriod(rows.slice(0, 8));
    if (!p) continue;
    const key = `${p.year}-${p.month}`;
    votes.set(key, (votes.get(key) ?? 0) + 1);
  }

  if (votes.size === 0) return null;

  const [best] = Array.from(votes.entries()).sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    // تعادل: الأحدث
    const [ay, am] = a[0].split("-").map(Number);
    const [by, bm] = b[0].split("-").map(Number);
    return by * 12 + bm - (ay * 12 + am);
  });

  const [year, month] = best[0].split("-").map(Number);
  return { year, month };
}

/** اسم العميل: سطر «الي:» إن وُجد، وإلا اسم الورقة */
function readCompany(rows: unknown[][], sheetName: string): string {
  for (const r of rows.slice(0, 8)) {
    const labelIndex = r.findIndex((c) => /^ال[يى]\s*:?\s*$/.test(cellText(c)));
    if (labelIndex === -1) continue;
    // الاسم في أول خلية غير فارغة بعد الوسم
    for (let i = labelIndex + 1; i < r.length; i++) {
      const v = cellText(r[i]);
      if (v) return v;
    }
  }
  return sheetName.trim();
}

/** هل هذا ملف مطابقة الحركة؟ (ورقة فيها العنوان، أو رؤوسه المميِّزة) */
export function isReconciliationLayout(workbook: XLSX.WorkBook): boolean {
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: true,
    });

    if (
      rows
        .slice(0, 8)
        .some((r) => r.some((c) => cellText(c).includes("مطابقة حركة")))
    ) {
      return true;
    }

    // أو صفّ رؤوس يحمل التوقيع المميِّز: عدد + تاريخ + سائق + أجرة
    const headerRow = rows.find(
      (r) =>
        r.some((c) => matches(c, HEADERS.date)) &&
        r.some((c) => matches(c, HEADERS.driver)) &&
        r.some((c) => matches(c, HEADERS.fare)) &&
        r.some((c) => matches(c, HEADERS.serial))
    );
    if (headerRow) return true;
  }
  return false;
}

function matches(cell: unknown, names: readonly string[]): boolean {
  const c = normalizeArabic(cellText(cell));
  return names.some((n) => c === normalizeArabic(n));
}

export function parseReconciliationXlsx(workbook: XLSX.WorkBook): ParseResult {
  // فترة الملف مرّة واحدة قبل المرور على الأوراق
  const period = readWorkbookPeriod(workbook);

  const parsed: ParsedTripRow[] = [];
  const skippedSheets: string[] = [];
  let rowCounter = 0;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: true,
    });

    const headerIndex = rows.findIndex(
      (r) =>
        r.some((c) => matches(c, HEADERS.date)) &&
        r.some((c) => matches(c, HEADERS.driver))
    );
    if (headerIndex === -1) {
      skippedSheets.push(sheetName);
      continue;
    }

    const header = rows[headerIndex];
    const findCol = (names: readonly string[]) =>
      header.findIndex((c) => matches(c, names));
    /** البنود المتشابهة قد تتكرّر في الورقة الواحدة — تُجمع كلها */
    const findAll = (names: readonly string[]) =>
      header
        .map((c, i) => (matches(c, names) ? i : -1))
        .filter((i) => i !== -1);

    const col = {
      date: findCol(HEADERS.date),
      driver: findCol(HEADERS.driver),
      vehicleType: findCol(HEADERS.vehicleType),
      plate: findCol(HEADERS.plate),
      from: findCol(HEADERS.from),
      to: findCol(HEADERS.to),
      fare: findCol(HEADERS.fare),
      extra: findAll(HEADERS.extra),
      overnight: findAll(HEADERS.overnight),
      returnFee: findAll(HEADERS.returnFee),
      extraCount: findCol(HEADERS.extraCount),
      total: findCol(HEADERS.total),
      requester: findCol(HEADERS.requester),
    };

    const companyName = readCompany(rows.slice(0, headerIndex), sheetName);

    const cell = (r: unknown[], i: number) => (i === -1 ? "" : cellText(r[i]));
    const sumOf = (r: unknown[], idx: number[]) =>
      idx.reduce((a, i) => a + parseMoney(r[i]), 0);

    for (let i = headerIndex + 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r) continue;

      const date = parseDayMonth(r[col.date], period);
      const driverName = cell(r, col.driver);

      // 🚫 لا تاريخ أو لا سائق = ليس رحلة: صفٌّ فارغ، أو مجموع، أو
      //    توقيع، أو بندٌ ليس رحلةً أصلاً (إيجار سيارة، راتب عامل)
      if (!date || !driverName) continue;

      const baseFare = parseMoney(r[col.fare]);
      const extraFee = sumOf(r, col.extra);
      const returnFee = sumOf(r, [...col.overnight, ...col.returnFee]);
      const totalRaw = parseMoney(r[col.total]);
      // الإجمالي المكتوب هو المرجع. وإن غاب جُمعت البنود — ولا يُكتب فوق
      // المكتوب أبداً، فالمكتوب هو ما اتُّفق عليه مع العميل
      const totalPrice = totalRaw > 0 ? totalRaw : baseFare + extraFee + returnFee;

      const reasons: string[] = [];
      if (totalPrice <= 0) reasons.push("السعر صفر");
      if (!cell(r, col.from) || !cell(r, col.to)) reasons.push("التحميل أو التنزيل فارغ");
      // الفرق بين المكتوب ومجموع بنوده يُعرض ولا يُصحَّح
      if (totalRaw > 0 && Math.abs(totalRaw - (baseFare + extraFee + returnFee)) > 0.5) {
        reasons.push("السعر لا يساوي مجموع بنوده");
      }

      rowCounter += 1;
      parsed.push({
        rowIndex: rowCounter,
        date,
        fromLocation: cell(r, col.from),
        toLocation: cell(r, col.to),
        driverName,
        baseFare,
        extraFee,
        returnFee,
        totalPrice,
        // الملف لا يحمل ترب السائق — يُحلّ من تسعيرة السائق ثم خط السير
        vendorCost: 0,
        statusRaw: "",
        statusMapped: "completed",
        branchesCount: col.extraCount !== -1 ? parseCount(r[col.extraCount]) : 0,
        vehicleTypeName: cell(r, col.vehicleType),
        requester: cell(r, col.requester),
        companyName,
        plateNo: cell(r, col.plate),
        needsReview: reasons.length > 0,
        reviewReason: reasons.join("، "),
      });
    }
  }

  if (parsed.length === 0) {
    return {
      ok: false,
      error:
        "لم يُعثر على أي رحلة في أوراق الملف — تأكد أن الأوراق فيها عمودا «التاريخ» و«السائق»",
    };
  }

  const driverNames = [...new Set(parsed.map((p) => p.driverName).filter(Boolean))];
  const companyNames = [
    ...new Set(parsed.map((p) => p.companyName).filter((c): c is string => !!c)),
  ];

  return {
    ok: true,
    // ورقة لكل عميل، فلا تخمين واحد للملف كله
    companyNameGuess: null,
    rows: parsed,
    driverNames,
    companyNames,
  };
}
