"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Link2, Copy, Check, RefreshCw, ShieldAlert, Eye, EyeOff } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  setPublicLinkEnabled,
  regeneratePublicToken,
  setStatementMonth,
  setShowTrabs,
} from "@/app/(dashboard)/drivers/public-link-actions";

const MONTHS = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

export function PublicLinkSection({
  driverId,
  token,
  enabled,
  statementYear,
  statementMonth,
  showTrabs,
}: {
  driverId: string;
  token: string | null;
  enabled: boolean;
  statementYear: number | null;
  statementMonth: number | null;
  /** 0067: هل يرى السائق مبالغ التربات في رابطه؟ */
  showTrabs: boolean;
}) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [origin, setOrigin] = useState("");

  // الرابط يُبنى في المتصفح لأن الخادم لا يعرف النطاق الذي فُتح منه الموقع
  // (قد يكون نطاقاً مخصصاً أو vercel.app أو localhost).
  useEffect(() => setOrigin(window.location.origin), []);

  const url = token ? `${origin}/s/${token}` : "";
  const pinned = statementYear !== null && statementMonth !== null;

  /**
   * إظهار مبالغ التربات أو إخفاؤها. الكتم يقع في SQL (0067): الدالة
   * الممنوحة لـanon لا تُرجع الأرقام أصلاً، فلا تبقى في استجابة الرابط.
   */
  const handleToggleTrabs = async () => {
    setBusy(true);
    const result = await setShowTrabs(driverId, !showTrabs);
    setBusy(false);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success(
      showTrabs
        ? "الرابط يعرض الرحلات بلا مبالغ التربات"
        : "الرابط يعرض مبالغ التربات ومجموعها"
    );
    router.refresh();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("تعذّر النسخ — انسخ الرابط يدوياً");
    }
  };

  const handleToggle = async () => {
    setBusy(true);
    const result = await setPublicLinkEnabled(driverId, !enabled);
    setBusy(false);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success(!enabled ? "تم تفعيل الرابط" : "تم إيقاف الرابط");
    router.refresh();
  };

  const handleRegenerate = async () => {
    const result = await regeneratePublicToken(driverId);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success("تم تجديد الرابط — كل نسخة قديمة بطلت");
    setConfirmRegen(false);
    router.refresh();
  };

  const handleMonthChange = async (value: string) => {
    setBusy(true);
    const result =
      value === "auto"
        ? await setStatementMonth(driverId, null, null)
        : await setStatementMonth(
            driverId,
            Number(value.split("-")[0]),
            Number(value.split("-")[1])
          );
    setBusy(false);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    router.refresh();
  };

  // آخر 18 شهراً — يغطي التصفيات المتأخرة دون قائمة لا تنتهي
  const now = new Date();
  const monthOptions = Array.from({ length: 18 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });

  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-zinc-900">
            <Link2 size={15} />
            رابط كشف السائق
          </h3>
          <p className="text-xs text-zinc-400">
            الرحلات والترب والراتب — قراءة فقط بدون تسجيل دخول، ولا يحتوي سعر رحلة ولا ربحاً
          </p>
        </div>

        <button
          type="button"
          onClick={handleToggle}
          disabled={busy}
          className={`shrink-0 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50 ${
            enabled
              ? "bg-emerald-600 text-white hover:bg-emerald-700"
              : "border border-zinc-300 text-zinc-600 hover:bg-zinc-50"
          }`}
        >
          {enabled ? "مُفعّل" : "موقوف"}
        </button>
      </div>

      {enabled ? (
        <>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={url}
              dir="ltr"
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600 outline-none"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "تم النسخ" : "نسخ"}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className="text-xs text-zinc-500">الشهر المعروض</label>
            <select
              disabled={busy}
              value={pinned ? `${statementYear}-${statementMonth}` : "auto"}
              onChange={(e) => handleMonthChange(e.target.value)}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs outline-none focus:border-zinc-900"
            >
              <option value="auto">الشهر الحالي تلقائياً</option>
              {monthOptions.map((o) => (
                <option key={`${o.year}-${o.month}`} value={`${o.year}-${o.month}`}>
                  {MONTHS[o.month - 1]} {o.year}
                </option>
              ))}
            </select>

            {/* إظهار/إخفاء مبالغ التربات (0067) — بجوار الشهر لأنهما معاً
                يحدّدان «ماذا يرى السائق في رابطه» */}
            <button
              type="button"
              onClick={handleToggleTrabs}
              disabled={busy}
              title={
                showTrabs
                  ? "السائق يرى ترب كل رحلة ومجموعها — اضغط لإخفائها"
                  : "السائق يرى رحلاته بلا أي مبلغ — اضغط لإظهارها"
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${
                showTrabs
                  ? "border-zinc-300 text-zinc-600 hover:bg-zinc-50"
                  : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
              }`}
            >
              {showTrabs ? <Eye size={13} /> : <EyeOff size={13} />}
              {showTrabs ? "التربات ظاهرة" : "التربات مخفيّة"}
            </button>

            <button
              type="button"
              onClick={() => setConfirmRegen(true)}
              className="mr-auto inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
            >
              <RefreshCw size={13} />
              تجديد الرابط
            </button>
          </div>

          <p className="mt-2 text-[11px] text-zinc-500">
            <strong className="text-zinc-700">الرابط دائم</strong> — أرسله للسائق مرة واحدة
            ولا يتغيّر مع الشهور. لا يبدّله إلا زر «تجديد الرابط» أعلاه، وعندها يتوقف
            القديم.
            {!pinned && " والشهر المعروض يتدحرّج وحده مع بداية كل شهر دون تدخّل."}
          </p>

          {pinned && (
            <p className="mt-1 text-[11px] text-amber-700">
              هذا الرابط مثبَّت على شهر بعينه — اختر «الشهر الحالي تلقائياً» ليتدحرّج وحده.
            </p>
          )}

          {!showTrabs && (
            <p className="mt-1 text-[11px] text-amber-700">
              مبالغ التربات مخفيّة: يرى السائق رحلاته وراتبه فقط — بلا ترب رحلة ولا
              مجموع ولا إجمالي مستحق (وإلا استُخرج المخفي بالطرح).
            </p>
          )}

          <div className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 p-2.5 text-[11px] text-amber-800">
            <ShieldAlert size={14} className="mt-px shrink-0" />
            <span>
              من يملك الرابط يرى الكشف. الإيقاف يوقفه مؤقتاً لكن إعادة التفعيل تُشغّل
              نفس الرابط — فلو تسرّب، <strong>جدّد الرابط</strong> ليبطل نهائياً.
            </span>
          </div>
        </>
      ) : (
        <p className="rounded-lg bg-zinc-50 px-3 py-2.5 text-xs text-zinc-500">
          الرابط موقوف — لا يعمل مع أحد. فعّله ليظهر الرابط ويمكنك إرساله للسائق.
        </p>
      )}

      <ConfirmDialog
        open={confirmRegen}
        onClose={() => setConfirmRegen(false)}
        onConfirm={handleRegenerate}
        title="تجديد الرابط"
        description="سيتوقف الرابط الحالي نهائياً ولن يعمل مع أي شخص أرسلته له من قبل، وستحصل على رابط جديد ترسله للسائق."
        confirmLabel="تجديد الرابط"
      />
    </div>
  );
}
