"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseTripsFile, type ParsedTripRow } from "@/lib/import/parseTripsFile";
import { parseTripsXlsx } from "@/lib/import/parseTripsXlsx";
import { parseCarrierXlsx, isCarrierLayout } from "@/lib/import/parseCarrierXlsx";
import {
  parseReconciliationXlsx,
  isReconciliationLayout,
} from "@/lib/import/parseReconciliationXlsx";
import * as XLSX from "xlsx";
import { normalizeArabic } from "@/lib/arabic";
import { destinationCount, resolveBasePayment, type RouteRate } from "@/lib/trip-calc";

/**
 * مفتاح مطابقة اللوحة: اللوحات تُكتب بمسافات مختلفة وترتيب مختلف
 * («أ ص ن 2023» و«1663 ا ص د» و«ب ع ع8069»)، فتُنزع المسافات وتُوحَّد
 * الحروف. والأرقام تبقى كما هي.
 */
function plateKey(raw: string): string {
  return normalizeArabic(String(raw ?? "")).replace(/\s+/g, "");
}

export type ParseFileResult =
  | {
      ok: true;
      companyNameGuess: string | null;
      rows: ParsedTripRow[];
      driverNames: string[];
      /** أسماء العملاء في الملف — تقرير شركة النقل يحمل عدّة عملاء في ملف واحد */
      companyNames?: string[];
    }
  | { ok: false; error: string };

export async function parseImportFile(formData: FormData): Promise<ParseFileResult> {
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { ok: false, error: "لم يتم اختيار ملف" };
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  // ملفات xlsx مضغوطة وتبدأ بتوقيع ZIP — الفحص بالمحتوى لا بالامتداد، لأن
  // بعض الأنظمة بتصدّر HTML بامتداد .xls وده بيتلخبط
  const isXlsx = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  if (isXlsx) {
    const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

    // تنسيقان لملفات xlsx: تقرير شركة النقل (رقم تتبّع وجهة فوترة لكل صف)
    // وتقرير الرحلات الذي يصدّره النظام. التمييز بالرؤوس لا بالامتداد.
    try {
      const wb = XLSX.read(ab as ArrayBuffer, { type: "array" });

      // مطابقة الحركة: ورقة لكل عميل، فتُفحص أوراق الملف كلها لا الأولى
      // وحدها — ولهذا يأتي قبل البقية ويأخذ المصنَّف كاملاً
      if (isReconciliationLayout(wb)) return parseReconciliationXlsx(wb);

      const sheet = wb.Sheets[wb.SheetNames[0]];
      if (sheet) {
        const grid = XLSX.utils.sheet_to_json<string[]>(sheet, {
          header: 1,
          raw: false,
          defval: "",
        });
        if (isCarrierLayout(grid)) return parseCarrierXlsx(grid);
      }
    } catch {
      // نتركه لمحلّل xlsx المعتاد ليُصدر رسالته المعتادة
    }

    return parseTripsXlsx(ab as ArrayBuffer);
  }

  return parseTripsFile(buffer.toString("utf-8"));
}

export type ImportRowInput = {
  date: string;
  fromLocation: string;
  toLocation: string;
  driverId: string; // إما id موجود، أو "" لو سيتم إنشاء سائق جديد
  newDriverName: string; // مطلوب لو driverId فاضي
  /** نوع السائق الذي سيُنشأ — الافتراضي سائق شركة كما كان */
  employmentType?: "internal" | "external";
  /** المورّد الذي يتبعه السائق الجديد — "" أو null = خارجي مستقل */
  vendorId?: string | null;
  // إجمالي الملف هو المرجع: الأجرة الأساسية تُشتق منه ناقص البنود الأخرى،
  // فيطابق سعر الرحلة المحفوظ ما في الملف بالضبط مهما كان تفصيله
  totalPrice: number;
  baseFare: number;
  extraAmount: number; // أجرة الموقع الإضافي
  overnightFare: number; // أجرة المرتجع من الملف -> خانة "المبيت/مرتجع"
  driverTripPayment: number; // تكلفة المورد/الترب — صفر يعني "استخدم الترب الافتراضي للسائق"
  branchesCount: number;
  vehicleTypeName: string;
  requester: string;
  status: "new" | "in_progress" | "completed" | "cancelled";
  notes: string;
  /**
   * عميل الصف — تقرير شركة النقل يحمل عدّة عملاء في الملف الواحد.
   * companyId لعميل موجود، أو newCompanyName لعميل يُنشأ. وإن خلا الاثنان
   * رجع الصف لعميل الملف المختار أعلى الشاشة (التنسيق القديم).
   */
  companyId?: string;
  newCompanyName?: string;
  /** رقم لوحة السيارة من عمود «المركبة» — يُربط بسيارة موجودة إن طابقها */
  plateNo?: string;
  /**
   * مفتاح المصدر — رقم سجلّ أودو مثلاً. يُحفظ مع الرحلة فتُعرف لاحقاً
   * أنها استُوردت، فلا تتكرّر عند المزامنة التالية.
   */
  sourceKey?: string | null;
};

export type ConfirmImportResult =
  | {
      ok: true;
      createdDrivers: number;
      createdCompany: boolean;
      /** عدد العملاء الذين أُنشئوا — تقرير شركة النقل قد يأتي بأكثر من واحد */
      createdCompanies: number;
      createdTrips: number;
    }
  | { ok: false; error: string };

export async function confirmImport(
  companyId: string,
  newCompanyName: string,
  rows: ImportRowInput[]
): Promise<ConfirmImportResult> {
  if (rows.length === 0) {
    return { ok: false, error: "لا توجد صفوف لاستيرادها" };
  }

  const supabase = await createClient();

  let finalCompanyId = companyId;
  let createdCompany = false;

  // صفوف تحمل عميلها بنفسها لا تحتاج عميل الملف إطلاقاً
  const everyRowHasCompany = rows.every((r) => r.companyId || r.newCompanyName?.trim());

  if (!finalCompanyId && !everyRowHasCompany) {
    if (!newCompanyName.trim()) {
      return { ok: false, error: "اختر شركة موجودة أو أدخل اسم شركة جديدة" };
    }
    const { data: newCompany, error: companyError } = await supabase
      .from("companies")
      .insert({ name: newCompanyName.trim(), status: "active" })
      .select("id")
      .single();

    if (companyError || !newCompany) {
      return { ok: false, error: "حدث خطأ أثناء إنشاء الشركة" };
    }
    finalCompanyId = newCompany.id;
    createdCompany = true;
  }

  // إنشاء السائقين الجدد المطلوبين
  const driverIdByName = new Map<string, string>();
  let createdDrivers = 0;

  for (const row of rows) {
    if (row.driverId || !row.newDriverName) continue;
    if (driverIdByName.has(row.newDriverName)) continue;

    const { data: newDriver, error: driverError } = await supabase
      .from("drivers")
      .insert({
        name: row.newDriverName,
        salary: 0,
        status: "active",
        employment_type: row.employmentType ?? "internal",
        // المورّد للخارجيين وحدهم — سائق الشركة لا يتبع مورّداً
        vendor_id: row.employmentType === "external" ? row.vendorId || null : null,
      })
      .select("id")
      .single();

    if (driverError || !newDriver) {
      return { ok: false, error: `حدث خطأ أثناء إنشاء السائق "${row.newDriverName}"` };
    }
    driverIdByName.set(row.newDriverName, newDriver.id);
    createdDrivers += 1;
  }

  // الترب الافتراضي لكل سائق — آخر احتياط حين لا ترب في الملف ولا خط سير مطابق
  const { data: allDrivers } = await supabase
    .from("drivers")
    .select("id, default_trip_payment, employment_type");
  const defaultTrab = new Map((allDrivers ?? []).map((d) => [d.id, Number(d.default_trip_payment) || 0]));

  // الموردون لا يرثون خطوط السير العامة — تربهم باتفاق خاص (0035)
  const employmentById = new Map(
    (allDrivers ?? []).map((d) => [d.id as string, d.employment_type as "internal" | "external"])
  );

  // خطوط السير العامة — تُكتب مرة وتسري على كل سائقي الشركة (0035)
  const { data: globalRatesRaw } = await supabase
    .from("route_rates")
    .select("from_city, to_city, trab_amount");
  const globalRates: RouteRate[] = (globalRatesRaw ?? []).map((r) => ({
    from_city: r.from_city as string,
    to_city: r.to_city as string,
    trab_amount: Number(r.trab_amount) || 0,
  }));

  // خطوط السير المحفوظة — الأولوية الأولى للترب، تماماً كما في نموذج الرحلة.
  // كان الاستيراد لا يسألها إطلاقاً فتدخل كل رحلة بالترب الافتراضي العام.
  const { data: allRates } = await supabase
    .from("v_driver_effective_rates")
    .select("driver_id, from_city, to_city, trab_amount");

  const ratesByDriver = new Map<string, RouteRate[]>();
  for (const r of allRates ?? []) {
    const list = ratesByDriver.get(r.driver_id as string) ?? [];
    list.push({
      from_city: r.from_city as string,
      to_city: r.to_city as string,
      trab_amount: Number(r.trab_amount) || 0,
    });
    ratesByDriver.set(r.driver_id as string, list);
  }

  // مطابقة أنواع السيارات بالاسم مع تجاهل الفروق الإملائية
  const { data: types } = await supabase.from("vehicle_types").select("slug, name_ar");
  const typeBySlug = new Map(
    (types ?? []).map((t) => [normalizeArabic(t.name_ar), { slug: t.slug, name: t.name_ar }])
  );

  // السيارات باللوحة — تقرير شركة النقل يحمل لوحة في عمود «المركبة».
  // نربط الموجود فقط ولا نُنشئ سيارة: السيارة سجلٌّ له مالكٌ وبيانات،
  // ولا يصح أن يولد من خلية في ملف عميل.
  const needsPlates = rows.some((r) => r.plateNo?.trim());
  const vehicleIdByPlate = new Map<string, string>();
  if (needsPlates) {
    const { data: vehicles } = await supabase
      .from("vehicles")
      .select("id, vehicle_no, plate_no");
    for (const v of vehicles ?? []) {
      const id = v.id as string;
      for (const key of [v.vehicle_no, v.plate_no]) {
        const k = plateKey(String(key ?? ""));
        if (k && !vehicleIdByPlate.has(k)) vehicleIdByPlate.set(k, id);
      }
    }
  }

  // عملاء الصفوف: الموجود يُستعمل، والجديد يُنشأ مرة واحدة مهما تكرّر
  const companyIdByName = new Map<string, string>();
  let createdCompanies = createdCompany ? 1 : 0;
  const resolveCompany = async (row: ImportRowInput): Promise<string | null> => {
    if (row.companyId) return row.companyId;
    const name = row.newCompanyName?.trim();
    if (!name) return finalCompanyId || null;

    const key = normalizeArabic(name);
    const cached = companyIdByName.get(key);
    if (cached) return cached;

    const { data: created, error } = await supabase
      .from("companies")
      .insert({ name, status: "active" })
      .select("id")
      .single();
    if (error || !created) return null;

    companyIdByName.set(key, created.id as string);
    createdCompanies += 1;
    return created.id as string;
  };

  let createdTrips = 0;

  for (const row of rows) {
    const driverId = row.driverId || driverIdByName.get(row.newDriverName);
    if (!driverId) {
      return { ok: false, error: "تعذّر تحديد السائق لأحد الصفوف" };
    }

    const rowCompanyId = await resolveCompany(row);
    if (!rowCompanyId) {
      return { ok: false, error: `تعذّر تحديد العميل للصف بتاريخ ${row.date}` };
    }

    const matchedType = row.vehicleTypeName
      ? typeBySlug.get(normalizeArabic(row.vehicleTypeName))
      : undefined;

    // ملفات قديمة قد لا تحمل عمود إجمالي — نرجع لمجموع البنود حينها
    const fileTotal =
      row.totalPrice > 0 ? row.totalPrice : row.baseFare + row.extraAmount + row.overnightFare;

    const { data: trip, error: tripError } = await supabase
      .from("trips")
      .insert({
        driver_id: driverId,
        company_id: rowCompanyId,
        trip_date: row.date,
        from_location: row.fromLocation,
        to_location: row.toLocation,
        // سعر الرحلة = مجموع البنود (0019)، فنشتق الأساسية من إجمالي الملف حتى
        // يخرج السعر المحفوظ مطابقاً له تماماً. عملاء كثيرون يسعّرون بالمسافة لا
        // بعدد المواقع، فلا يصح فرض تفصيلة علينا نحن من نحسبها.
        base_fare: Math.max(0, fileTotal - row.extraAmount - row.overnightFare),
        extra_location_fare: row.extraAmount,
        // المرتجع والمبيت بند واحد في النظام — الملف يحمل المرتجع فقط
        overnight_fare: row.overnightFare,
        // عدد الفروع كما في الملف؛ لو فاضي نضع عدد مدن التنزيل فيصير المحاسَب عليه صفراً
        branches_count: row.branchesCount > 0 ? row.branchesCount : destinationCount(row.toLocation),
        vehicle_id: row.plateNo?.trim()
          ? (vehicleIdByPlate.get(plateKey(row.plateNo)) ?? null)
          : null,
        vehicle_type_slug: matchedType?.slug ?? null,
        vehicle_type_label: matchedType?.name ?? (row.vehicleTypeName || null),
        // أولوية الترب الأساسي: ما في الملف ← ترب خط السير المطابق ← الافتراضي
        // العام. والمواقع الإضافية لا تُرسل من هنا — المشغّل في قاعدة البيانات
        // يضيفها على driver_trip_payment بعد خصم موقع عن كل مدينة تنزيل.
        driver_base_payment:
          row.driverTripPayment ||
          resolveBasePayment(
            ratesByDriver.get(driverId) ?? [],
            globalRates,
            defaultTrab.get(driverId) ?? 0,
            row.fromLocation,
            row.toLocation,
            employmentById.get(driverId) ?? "internal"
          ),
        diesel_amount: 0,
        requester: row.requester || null,
        status: row.status,
        notes: row.notes || null,
        // المصدر يُحفظ حين يوجد فقط — الاستيراد من ملف يبقى بلا مفتاح كما كان
        ...(row.sourceKey ? { source_key: row.sourceKey } : {}),
      })
      .select("id")
      .single();

    if (tripError || !trip) {
      return { ok: false, error: "حدث خطأ أثناء إنشاء إحدى الرحلات" };
    }

    createdTrips += 1;
  }

  revalidatePath("/trips");
  revalidatePath("/companies");
  revalidatePath("/drivers");
  revalidatePath("/dashboard");

  return { ok: true, createdDrivers, createdCompany, createdCompanies, createdTrips };
}
