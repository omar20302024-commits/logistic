"use client";

import { useState } from "react";
import { toast } from "sonner";
import { KeyRound, Eye, EyeOff } from "lucide-react";
import { changePassword } from "@/app/(dashboard)/settings/actions";

/**
 * تغيير كلمة مرور الحساب الحالي.
 *
 * 🔒 لا تُحفظ القيمة في أي حالةٍ دائمة ولا تُرسل إلا إلى Supabase، وتُمحى
 *    الحقول فور النجاح. ولا تظهر كلمة المرور في أي رسالة أو سجلّ.
 *
 * 📌 ولا يُطلب كلمة المرور القديمة: Supabase يغيّرها بالجلسة القائمة،
 *    والجلسة نفسها هي البرهان. ومن فتح جهازك المفتوح يستطيع تغييرها —
 *    فالتنبيه مكتوب تحت، لا مُفترضٌ أنك تعرفه.
 */
export function ChangePasswordForm({ email }: { email: string }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);

  /** تقدير بدائي للقوة — إرشادٌ لا منع */
  const weak =
    password.length > 0 &&
    (password.length < 10 || !/[A-Z]/.test(password) || !/\d/.test(password));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const result = await changePassword(password, confirm);
    setSaving(false);

    if (result.error) {
      toast.error(result.error);
      return;
    }

    setPassword("");
    setConfirm("");
    setShow(false);
    toast.success("تم تغيير كلمة المرور — استعملها في الدخول القادم");
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm"
    >
      <h2 className="flex items-center gap-1.5 text-sm font-bold text-zinc-900">
        <KeyRound size={15} />
        تغيير كلمة المرور
      </h2>
      <p className="mt-1 text-xs text-zinc-500">
        للحساب الداخل الآن:{" "}
        <span dir="ltr" className="font-mono text-zinc-700">
          {email}
        </span>
      </p>

      <div className="mt-4 flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-zinc-700">كلمة المرور الجديدة</label>
          <div className="relative">
            <input
              type={show ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 pl-10 text-sm outline-none focus:border-zinc-900"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              title={show ? "إخفاء" : "إظهار"}
              className="absolute left-2 top-1/2 -translate-y-1/2 rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            >
              {show ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-zinc-700">تأكيد كلمة المرور</label>
          <input
            type={show ? "text" : "password"}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          />
        </div>

        {confirm.length > 0 && confirm !== password && (
          <p className="text-xs text-red-600">كلمتا المرور غير متطابقتين</p>
        )}

        {weak && confirm === password && (
          <p className="text-xs text-amber-700">
            كلمة مرور قصيرة أو متوقَّعة. النظام فيه رواتب وأسعار عملاء ورابطه عام —
            اجعلها 10 أحرف فأكثر فيها حرف كبير ورقم.
          </p>
        )}

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving || password.length < 8 || password !== confirm}
            className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            {saving ? "جارٍ الحفظ..." : "تغيير كلمة المرور"}
          </button>
          <span className="text-[11px] text-zinc-400">لا تقل عن 8 أحرف</span>
        </div>
      </div>

      <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
        لا تُطلب كلمة المرور القديمة لأن التغيير يتم بجلستك المفتوحة — فمن يصل إلى
        جهازك وأنت داخل يستطيع تغييرها. أقفل الجلسة حين تترك الجهاز.
      </p>
    </form>
  );
}
