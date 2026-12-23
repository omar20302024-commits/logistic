import { normalizeArabic } from "@/lib/arabic";
import { authenticate, callKw, readOdooConfig, OdooError, type OdooSession } from "./client";
import type { ParsedTripRow } from "@/lib/import/parseTripsFile";

/**
 * جلب الرحلات من أودو — نفس حقول تقرير شركة النقل الذي نقرأه من Excel.
 *
 * 🔑 **لا اسم موديل مكتوب في الكود**: الرابط يحمل رقم الإجراء
 *    (`action-925`)، فيُقرأ منه `res_model` وقت التشغيل. فلو تغيّر الرابط
 *    أو رقم الإجراء كفى تغيير متغيّر بيئة، ولو تغيّر اسم الجدول في أودو
 *    لم يتغيّر عندنا شيء.
 *
 * 🔑 **ولا أسماء حقول مكتوبة**: `fields_get` تُرجع الحقول بتسمياتها
 *    المعروضة، فنربط بالتسمية (عربيةً أو إنجليزية) لا بالاسم التقني.
 *    والسبب عمليّ: قوالب التصدير تختلف وتسمياتها تختلف معها، أما
 *    التسمية المعروضة في الشاشة فهي ما يراه المستخدم ويصفه.
 *
 * ⚠️ **التوقيت**: أودو يُخزّن التواريخ بتوقيت UTC، والرحلة المسجَّلة
 *    الساعة 1 صباحاً بالرياض تاريخها في UTC اليومُ السابق. فتُحوَّل إلى
 *    +03:00 قبل أخذ التاريخ — وبغير ذلك تنزلق رحلات الليل يوماً كاملاً.
 */

/** أسماء الأعمدة بالعربية — تُعرض للمستخدم بدل مفاتيح الكود */
const ARABIC_KEYS: Record<string, string> = {
  plannedStart: "التاريخ (المخطط)",
  actualStart: "التاريخ (الفعلي)",
  tracking: "رقم التتبع",
  trip: "رقم الرحلة",
  driver: "السائق",
  vehicle: "المركبة",
  from: "تحميل من",
  to: "تنزيل في",
  stops: "عدد الفروع",
  state: "الحالة",
  company: "العميل",
  amount: "السعر",
  customerRef: "مرجع العميل",
};

/** الرياض +3 ثابتة بلا توقيت صيفي */
const TZ_OFFSET_HOURS = 3;

/** التسميات التي نبحث عنها — عربيةً وإنجليزية، ثم أسماء تقنية شائعة */
const FIELD_LABELS = {
  plannedStart: [
    "وقت البدء المخطط", "وقت البدء", "Planned Start Datetime", "Planned Start",
    "Scheduled Date",
  ],
  actualStart: ["وقت البدء الفعلي", "Actual Start Datetime", "Actual Start"],
  tracking: ["رقم التتبع", "رقم التتبّع", "Tracking Number", "Tracking number"],
  trip: ["الرحلة", "Trip", "Reference", "Name"],
  driver: ["السائق", "Driver"],
  vehicle: ["المركبة", "السيارة", "Vehicle"],
  from: ["منطقة المنشأ", "المنشأ", "Origin Zone", "Origin"],
  to: ["منطقة الوجهة", "الوجهة", "Destination Zone", "Destination"],
  stops: [
    "عدد نقاط التسليم", "نقاط التسليم", "عدد نقاط",
    "Delivery Points Number", "Points Number", "Number of Delivery Points",
  ],
  state: ["الحالة", "State", "Status"],
  company: [
    "جهة الفوترة", "فوترة أجرة النقل إلى", "فوترة أجرة النقل الى",
    "Transport Charge Billed To", "Billed To", "Customer", "Partner",
  ],
  amount: [
    "الإيرادات", "الايرادات", "أجرة النقل الأساسية", "اجرة النقل الاساسية",
    "Revenues", "Revenue", "Transport Base Fare", "Amount",
  ],
  customerRef: ["مرجع العميل", "Customer Reference", "Client Reference"],
  // بنود الإيراد في أودو تطابق بنود سعر الرحلة عندنا بنداً ببند
  baseRevenue: ["الأجرة", "الاجرة", "Base Freight"],
  multiStopRevenue: ["مواقع متعددة", "Multiple Stops"],
  overnightRevenue: ["مبيت", "Overnight"],
  returnRevenue: ["رجيع", "Return"],
  loadingRevenue: ["تحميل", "Loading"],
  unloadingRevenue: ["تنزيل", "Unloading"],
  otherRevenue: ["إيراد آخر", "ايراد اخر", "Other Revenue"],
} as const;

const TECHNICAL_FALLBACK: Record<keyof typeof FIELD_LABELS, string[]> = {
  plannedStart: ["planned_start_datetime", "scheduled_date", "date_planned"],
  actualStart: ["actual_start_datetime", "date_start"],
  tracking: ["tracking_number", "tracking_no"],
  trip: ["name", "trip_number"],
  driver: ["driver_id", "driver"],
  vehicle: ["vehicle_id", "vehicle"],
  from: ["origin_zone_id", "origin_zone", "origin_id"],
  to: ["destination_zone_id", "destination_zone", "destination_id"],
  stops: ["dropoff_stop_count", "ltl_stop_count", "delivery_points_number", "points_number"],
  state: ["state", "status"],
  company: ["partner_id", "customer_id", "billed_to_id"],
  amount: ["tms_revenue_freight", "freight_amount_untaxed", "freight_invoiced_amount", "amount_total"],
  customerRef: ["customer_reference", "client_order_ref"],
  baseRevenue: ["revenue_base_freight"],
  multiStopRevenue: ["revenue_multi_stop"],
  overnightRevenue: ["revenue_overnight"],
  returnRevenue: ["revenue_return"],
  loadingRevenue: ["revenue_loading"],
  unloadingRevenue: ["revenue_unloading"],
  otherRevenue: ["revenue_other"],
};

type FieldInfo = { string?: string; type?: string; relation?: string };
type FieldsGet = Record<string, FieldInfo>;

function labelMatches(info: FieldInfo, names: readonly string[]): boolean {
  const label = normalizeArabic(String(info.string ?? "").replace(/\s+/g, " ").trim());
  if (!label) return false;
  return names.some((n) => normalizeArabic(n.replace(/\s+/g, " ").trim()) === label);
}

/** كلماتٌ دالّة ونوعُ الحقل — الملاذ الأخير حين تختلف التسمية كلّها */
const TYPE_HINTS: Partial<
  Record<keyof typeof FIELD_LABELS, { types: string[]; words: string[] }>
> = {
  amount: {
    types: ["monetary", "float"],
    words: ["إيراد", "ايراد", "أجرة", "اجرة", "سعر", "مبلغ", "إجمالي", "اجمالي",
            "revenue", "amount", "price", "fare", "total", "charge"],
  },
  stops: {
    types: ["integer"],
    words: ["نقاط", "نقطة", "مواقع", "فروع", "عدد",
            "points", "stops", "number", "count", "delivery"],
  },
};

/**
 * الحقل بأربع مراحل، من الأوثق إلى الأوسع:
 *   1) الاسم التقني
 *   2) تطابق التسمية حرفاً بحرف
 *   3) احتواء التسمية
 *   4) نوع الحقل + كلمة دالّة فيه
 *
 * ⚠️ والترتيب هذا تعلّمناه بالثمن: البداية كانت بالتسمية أولاً «لتصمد
 *    أمام اختلاف القوالب»، فأعطت عمودَي السعر والفروع حقلين خطأ —
 *    «إيراد آخر» (صفرٌ دائماً) و«عدد الإجراءات» (عدّاد إشعارات). والسبب
 *    أن التسمية تتغيّر بالترجمة وبذوق من يُسمّي، أما الاسم التقني فثابت.
 */
function pickField(
  fields: FieldsGet,
  key: keyof typeof FIELD_LABELS
): string | null {
  const entries = Object.entries(fields).filter(
    // حقول المحادثة والأنشطة ليست بيانات رحلة: `message_needaction_counter`
    // («عدد الإجراءات») فاز بعمود «الفروع» لمجرّد أن تسميته فيها «Number».
    ([name]) => !/^(message_|activity_|website_message)/.test(name)
  );
  const labelOf = (info: FieldInfo) =>
    normalizeArabic(String(info.string ?? "").replace(/\s+/g, " ").trim());

  // 1) الاسم التقني أولاً — وهذا انقلابٌ مقصود عن التصميم الأول.
  //    التسمية تتغيّر بالترجمة وبذوق من يُسمّي، والاسم التقني لا يتغيّر
  //    بإعادة التسمية. والتجربة حسمت: مطابقة التسمية أعطت «إيراد آخر»
  //    (صفرٌ دائماً) بدل الإيراد الحقيقي، و«عدد الإجراءات» بدل الفروع.
  for (const candidate of TECHNICAL_FALLBACK[key]) {
    if (fields[candidate]) return candidate;
  }

  // ⚠️ ثم المرشَّحات في الحلقة الخارجية — والترتيب بينها **أولوية**.
  //    وكانت الحقول هي الخارجية، فيفوز أوّلُ حقلٍ يطابق أيَّ مرشَّح مهما
  //    كان ضعيفاً. الأدقّ أولاً، لا الأسبق في ترتيب الموديل.
  for (const candidate of FIELD_LABELS[key]) {
    const c = normalizeArabic(candidate.replace(/\s+/g, " ").trim());
    for (const [name, info] of entries) {
      if (labelOf(info) === c) return name;
    }
  }

  for (const candidate of FIELD_LABELS[key]) {
    const c = normalizeArabic(candidate.replace(/\s+/g, " ").trim());
    if (c.length < 4) continue;
    for (const [name, info] of entries) {
      const label = labelOf(info);
      if (label && (label.includes(c) || c.includes(label))) return name;
    }
  }

  const hint = TYPE_HINTS[key];
  if (hint) {
    for (const [name, info] of entries) {
      if (!hint.types.includes(String(info.type ?? ""))) continue;
      const label = normalizeArabic(String(info.string ?? ""));
      if (hint.words.some((w) => label.includes(normalizeArabic(w)))) return name;
    }
  }

  return null;
}

/** «2026-12-13 22:30:00» بتوقيت UTC → «2026-12-14» بتوقيت الرياض */
function utcToLocalDate(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (m) {
    const utc = Date.UTC(
      Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])
    );
    const local = new Date(utc + TZ_OFFSET_HOURS * 3600 * 1000);
    return local.toISOString().slice(0, 10);
  }
  // تاريخ بلا وقت يُؤخذ كما هو — لا إزاحة على ما ليس فيه ساعة
  const d = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return d ? d[0] : null;
}

/** رقم السجلّ في حقلٍ علائقي: [id, "الاسم"] */
function relationId(raw: unknown): number | null {
  if (Array.isArray(raw) && typeof raw[0] === "number") return raw[0];
  return null;
}

/** حقول أودو العلائقية تأتي [id, "الاسم"] */
function relationName(raw: unknown): string {
  if (Array.isArray(raw) && raw.length >= 2) return String(raw[1] ?? "").trim();
  if (raw === false || raw === null || raw === undefined) return "";
  return String(raw).trim();
}

function toNumber(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

/** حالات أودو → حالات النظام. وغير المعروف يبقى «جديد» ولا يُخمَّن مكتملاً */
function mapState(raw: unknown): ParsedTripRow["statusMapped"] {
  const s = String(relationName(raw)).toLowerCase();
  if (/cancel|ملغ/.test(s)) return "cancelled";
  if (/done|complete|delivered|مكتمل|منجز|تم/.test(s)) return "completed";
  if (/transit|progress|dispatch|قيد|مرسل|مُرسل/.test(s)) return "in_progress";
  return "new";
}

export type OdooTripsResult = {
  rows: ParsedTripRow[];
  model: string;
  /** ما لم يُعثر له على حقل — يُقال صراحةً بدل أن يأتي العمود فارغاً بصمت */
  missingFields: string[];
  /** رقم سجلّ أودو لكل صف، بترتيب الصفوف — مفتاح منع التكرار */
  sourceKeys: string[];
  /**
   * ما رُبط به كل عمود: «السعر ← revenues (الإيرادات)».
   * يُعرض للمستخدم ليرى بعينه أن الربط صحيح — فالخطأ الصامت في عمود
   * مبلغٍ أسوأ من عمودٍ فارغ.
   */
  mapping: { key: string; field: string; label: string }[];
  /**
   * كل حقول المبالغ والأرقام في الموديل — تشخيصٌ يُعرض عند الطلب.
   * أُضيف بعد أن بقي عمودا «السعر» و«الفروع» صفرَين رغم ثلاث محاولات
   * تخمين: رؤية الأسماء الحقيقية مرّةً أقصر من التخمين ثلاثاً.
   */
  numericFields: { field: string; label: string; type: string }[];
};

/**
 * الرحلات بين تاريخين (شاملين)، بتوقيت الرياض.
 *
 * 🔒 يُستدعى من الخادم وحده: بيانات الدخول لا تغادره.
 */
export async function fetchOdooTrips(
  from: string,
  to: string
): Promise<OdooTripsResult> {
  const { config, missing } = readOdooConfig();
  if (!config) {
    throw new OdooError(
      `إعدادات أودو ناقصة على الاستضافة: ${missing.join("، ")} — أضِفها ثم أعد المحاولة`
    );
  }

  const session: OdooSession = await authenticate(config);

  // 1) الموديل من رقم الإجراء الذي في الرابط
  const actions = await callKw<{ res_model?: string; name?: string }[]>(
    session,
    "ir.actions.act_window",
    "read",
    [[config.actionId], ["res_model", "name"]]
  );
  const model = actions?.[0]?.res_model;
  if (!model) {
    throw new OdooError(
      `لم يُعثر على الشاشة رقم ${config.actionId} في أودو — تأكد من ODOO_ACTION_ID`
    );
  }

  // 2) حقول الموديل بتسمياتها
  const fields = await callKw<FieldsGet>(session, model, "fields_get", [], {
    attributes: ["string", "type", "relation"],
  });

  const col = {
    plannedStart: pickField(fields, "plannedStart"),
    actualStart: pickField(fields, "actualStart"),
    tracking: pickField(fields, "tracking"),
    trip: pickField(fields, "trip"),
    driver: pickField(fields, "driver"),
    vehicle: pickField(fields, "vehicle"),
    from: pickField(fields, "from"),
    to: pickField(fields, "to"),
    stops: pickField(fields, "stops"),
    state: pickField(fields, "state"),
    company: pickField(fields, "company"),
    amount: pickField(fields, "amount"),
    customerRef: pickField(fields, "customerRef"),
    // بنود الإيراد: تُقرأ مفصّلةً لا مجموعةً، فتدخل خانات السعر عندنا
    // كما هي في أودو بدل أن تُحشر كلها في رقمٍ واحد
    baseRevenue: pickField(fields, "baseRevenue"),
    multiStopRevenue: pickField(fields, "multiStopRevenue"),
    overnightRevenue: pickField(fields, "overnightRevenue"),
    returnRevenue: pickField(fields, "returnRevenue"),
    loadingRevenue: pickField(fields, "loadingRevenue"),
    unloadingRevenue: pickField(fields, "unloadingRevenue"),
    otherRevenue: pickField(fields, "otherRevenue"),
  };

  const dateField = col.plannedStart ?? col.actualStart;
  if (!dateField || !col.driver) {
    throw new OdooError(
      `تعذّر التعرّف على حقول الرحلة في الموديل ${model} (التاريخ أو السائق) — أرسل لي تصديراً من الشاشة لأضبط الربط`
    );
  }

  const missingFields = Object.entries(col)
    .filter(([, v]) => v === null)
    .map(([k]) => ARABIC_KEYS[k] ?? k);

  const mapping = Object.entries(col)
    .filter((e): e is [string, string] => typeof e[1] === "string")
    .map(([key, field]) => ({
      key: ARABIC_KEYS[key] ?? key,
      field,
      label: String(fields[field]?.string ?? ""),
    }));

  // 3) الرحلات في الفترة. الحدّان بتوقيت الرياض، فيُزاحان إلى UTC
  const fromUtc = `${from} 00:00:00`;
  const toUtc = `${to} 23:59:59`;
  const domain = [
    [dateField, ">=", shiftToUtc(fromUtc)],
    [dateField, "<=", shiftToUtc(toUtc)],
  ];

  const selected = Array.from(
    new Set(Object.values(col).filter((v): v is string => !!v))
  );

  const records = await callKw<Record<string, unknown>[]>(
    session,
    model,
    "search_read",
    [domain, ["id", ...selected]],
    {
      limit: 5000,
      // 🔑 ترتيب شاشة أودو نفسها: الأحدث إنشاءً أولاً. والمراجعة تتم
      //    بالعين سطراً بسطر مقابل تلك الشاشة، فاختلاف الترتيب وحده
      //    يجعلها مستحيلة مهما صحّت الأرقام.
      order: fields.create_date ? "create_date desc, id desc" : "id desc",
    }
  );

  const rows: ParsedTripRow[] = [];
  const sourceKeys: string[] = [];

  records.forEach((rec, i) => {
    const date = utcToLocalDate(col.plannedStart ? rec[col.plannedStart] : null)
      ?? utcToLocalDate(col.actualStart ? rec[col.actualStart] : null);
    if (!date) return;

    const num = (field: string | null) => (field ? toNumber(rec[field]) : 0);

    // بنود الإيراد كما يفصّلها أودو — وهي بنود سعر الرحلة عندنا نفسها
    const baseFare = num(col.baseRevenue);
    const extraFee = num(col.multiStopRevenue);
    // المبيت والرجيع والتحميل والتنزيل وغيرها بندٌ واحد عندنا
    const returnFee =
      num(col.overnightRevenue) +
      num(col.returnRevenue) +
      num(col.loadingRevenue) +
      num(col.unloadingRevenue) +
      num(col.otherRevenue);

    const partsTotal = baseFare + extraFee + returnFee;
    const headline = num(col.amount);
    // إجمالي أودو هو المرجع إن وُجد، وإلا فمجموع بنوده
    const amount = headline > 0 ? headline : partsTotal;
    const driverName = col.driver ? relationName(rec[col.driver]) : "";
    const driverOdooId = col.driver ? relationId(rec[col.driver]) : null;
    const companyName = col.company ? relationName(rec[col.company]) : "";
    // 🔑 ورقمه كذلك: أودو يُرسل العميل علاقةً تحمل رقماً ثابتاً، وكنّا
    //    نأخذ الاسم ونرمي الرقم — وهو الرابط الذي لا يكسره تغيير الاسم (0075)
    const companyOdooId = col.company ? relationId(rec[col.company]) : null;
    const statusRaw = col.state ? relationName(rec[col.state]) : "";
    const statusMapped = mapState(statusRaw);

    const reasons: string[] = [];
    if (!driverName) reasons.push("السائق فارغ في أودو");
    if (!companyName) reasons.push("جهة الفوترة فارغة");
    if (amount <= 0) reasons.push("الإيراد صفر");
    // الفرق يُعرض ولا يُصحَّح: رقم أودو أمانة، واختلافه عن بنوده خبرٌ يُقال
    if (headline > 0 && partsTotal > 0 && Math.abs(headline - partsTotal) > 0.5) {
      reasons.push("الإيراد لا يساوي مجموع بنوده");
    }
    if (statusMapped === "cancelled") reasons.push("الرحلة ملغاة في أودو");

    rows.push({
      rowIndex: i + 1,
      date,
      fromLocation: col.from ? relationName(rec[col.from]) : "",
      toLocation: col.to ? relationName(rec[col.to]) : "",
      driverName,
      baseFare,
      extraFee,
      returnFee,
      totalPrice: amount,
      // الترب لا يأتي من أودو — يُحلّ من تسعيرة السائق ثم خط السير
      vendorCost: 0,
      statusRaw,
      statusMapped,
      branchesCount: col.stops ? Math.trunc(toNumber(rec[col.stops])) : 0,
      vehicleTypeName: col.vehicle ? relationName(rec[col.vehicle]) : "",
      requester: col.customerRef ? relationName(rec[col.customerRef]) : "",
      companyName,
      companyOdooId,
      plateNo: "",
      driverOdooId,
      trackingNo: col.tracking ? relationName(rec[col.tracking]) : "",
      needsReview: reasons.length > 0,
      reviewReason: reasons.join("، "),
    });

    // 🔑 رقم سجلّ أودو ثابت لا يتحرّك مع الصفوف — بخلاف ترقيم جوجل شيت
    //    الذي كان يتغيّر بحذف صف فيُظنّ القديمُ جديداً (§45)
    sourceKeys.push(`odoo:${config.db}:${rec.id}`);
  });

  const numericFields = Object.entries(fields)
    .filter(([, info]) =>
      ["monetary", "float", "integer"].includes(String(info.type ?? ""))
    )
    .map(([field, info]) => ({
      field,
      label: String(info.string ?? ""),
      type: String(info.type ?? ""),
    }))
    .slice(0, 60);

  return { rows, model, missingFields, sourceKeys, mapping, numericFields };
}

/** «2026-12-14 00:00:00» بتوقيت الرياض → نصّه بتوقيت UTC */
function shiftToUtc(local: string): string {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return local;
  const utc = Date.UTC(
    Number(m[1]), Number(m[2]) - 1, Number(m[3]),
    Number(m[4]) - TZ_OFFSET_HOURS, Number(m[5]), Number(m[6])
  );
  return new Date(utc).toISOString().slice(0, 19).replace("T", " ");
}
