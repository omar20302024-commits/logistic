/**
 * عميل أودو — جلسة بالبريد وكلمة المرور، بلا مفتاح API.
 *
 * 🔒 بيانات الدخول من متغيّرات البيئة على الاستضافة **فقط**: لا في الكود،
 *    ولا في قاعدة البيانات، ولا تُعرض في أي شاشة ولا رسالة خطأ. وما يصل
 *    المتصفح هو الرحلات وحدها.
 *
 * 🔑 لا يلزم مفتاح API: `/web/session/authenticate` يقبل كلمة المرور نفسها
 *    ويُرجع كوكي جلسة تُرسل مع كل نداء بعده. (ولو فُعّل التحقق بخطوتين على
 *    الحساب فلن تعمل كلمة المرور، ويصير المفتاح ضرورة — والرسالة تقول ذلك.)
 *
 * 📖 قراءة فقط: لا يستدعي هذا الملف إلا `read` و`fields_get` و`search_read`.
 *    لا كتابة في أودو ولا حذف مهما حدث في نظامنا.
 */

export type OdooConfig = {
  url: string;
  db: string;
  login: string;
  password: string;
  actionId: number;
};

export type OdooSession = {
  config: OdooConfig;
  cookie: string;
  uid: number;
};

/** الإعداد من البيئة — وغيابه يُقال صراحةً لا يُخمَّن */
export function readOdooConfig(): { config: OdooConfig | null; missing: string[] } {
  const url = (process.env.ODOO_URL ?? "").trim().replace(/\/+$/, "");
  const login = (process.env.ODOO_LOGIN ?? "").trim();
  const password = (process.env.ODOO_PASSWORD ?? "").trim();
  // اسم القاعدة في أودو السحابي هو اسم المضيف نفسه، فيُشتقّ حين لا يُعطى
  const db = (process.env.ODOO_DB ?? "").trim() || hostDb(url);
  const actionId = Number(process.env.ODOO_ACTION_ID ?? 925);

  // ⚠️ الناقص يُحصر في الثلاثة التي يضبطها المستخدم فعلاً. و`ODOO_DB`
  //    مشتقّ من الرابط، فذِكره مع غياب الرابط كان يُوهم أن المضبوط خطأ
  //    بينما المضبوط صحيح ولم يصل إلى هذا النشر أصلاً.
  const missing: string[] = [];
  if (!url) missing.push("ODOO_URL");
  if (!login) missing.push("ODOO_LOGIN");
  if (!password) missing.push("ODOO_PASSWORD");
  if (!db && url) missing.push("ODOO_DB");

  if (missing.length > 0) return { config: null, missing };

  return {
    config: { url, db, login, password, actionId: Number.isFinite(actionId) ? actionId : 925 },
    missing: [],
  };
}

function hostDb(url: string): string {
  try {
    const host = new URL(url).hostname;
    return host.split(".")[0] ?? "";
  } catch {
    return "";
  }
}

export class OdooError extends Error {}

/**
 * رسالة الخطأ تُقصّ عمداً: ردّ أودو يحمل أثر المكدّس كاملاً، وفيه مسارات
 * الخادم. يكفي المستخدمَ سببٌ مفهوم.
 */
function rpcError(payload: { error?: { data?: { message?: string }; message?: string } }): never {
  const raw = payload.error?.data?.message || payload.error?.message || "خطأ غير معروف من أودو";
  throw new OdooError(String(raw).split("\n")[0].slice(0, 200));
}

async function rpc<T>(
  session: Pick<OdooSession, "config" | "cookie">,
  path: string,
  params: Record<string, unknown>
): Promise<T> {
  const res = await fetch(`${session.config.url}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(session.cookie ? { Cookie: session.cookie } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "call", params }),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new OdooError(`أودو ردّ بحالة ${res.status} — تأكد من صحة الرابط`);
  }

  const payload = (await res.json()) as {
    result?: T;
    error?: { data?: { message?: string }; message?: string };
  };
  if (payload.error) rpcError(payload);
  return payload.result as T;
}

export async function authenticate(config: OdooConfig): Promise<OdooSession> {
  const res = await fetch(`${config.url}/web/session/authenticate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "call",
      params: { db: config.db, login: config.login, password: config.password },
    }),
    cache: "no-store",
  });

  if (!res.ok) {
    throw new OdooError(`تعذّر الاتصال بأودو (حالة ${res.status}) — تأكد من ODOO_URL`);
  }

  const payload = (await res.json()) as {
    result?: { uid?: number | false };
    error?: { data?: { message?: string }; message?: string };
  };

  if (payload.error) rpcError(payload);

  const uid = payload.result?.uid;
  if (!uid) {
    throw new OdooError(
      "البريد أو كلمة المرور غير صحيحة — أو أن التحقق بخطوتين مفعَّل على الحساب فيلزم مفتاح API"
    );
  }

  // الكوكي يحمل الجلسة، ويُرسل مع كل نداء بعده
  const cookie = (res.headers.getSetCookie?.() ?? [])
    .map((c) => c.split(";")[0])
    .join("; ");

  if (!cookie) {
    throw new OdooError("أودو لم يُرسل كوكي الجلسة — تعذّر إكمال المزامنة");
  }

  return { config, cookie, uid };
}

export function callKw<T>(
  session: OdooSession,
  model: string,
  method: "read" | "search_read" | "fields_get" | "search_count",
  args: unknown[],
  kwargs: Record<string, unknown> = {}
): Promise<T> {
  return rpc<T>(session, "/web/dataset/call_kw", { model, method, args, kwargs });
}
