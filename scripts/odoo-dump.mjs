#!/usr/bin/env node
/**
 * سحب رحلات أودو إلى ملف CSV للمراجعة.
 *
 * 🔒 كلمة المرور لا تُكتب في هذا الملف ولا في سطر الأوامر ولا في أي سجلّ:
 *    تُقرأ من متغيّر البيئة ODOO_PASSWORD، وإن غاب سُئلت في الطرفيّة
 *    وحروفها لا تظهر على الشاشة.
 *
 * 📖 قراءة فقط: لا يستدعي إلا read و fields_get و search_read.
 *
 * التشغيل:
 *   node scripts/odoo-dump.mjs 2026-10-01 2026-12-31
 *   node scripts/odoo-dump.mjs 2026-10-01 2026-12-31 --all   (كل الحقول)
 */

import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";

const [, , fromArg, toArg, ...flags] = process.argv;
const ALL = flags.includes("--all");

const URL_ = (process.env.ODOO_URL ?? "https://nvsystemsllc-wtm-logistics-odoo-staging-42882383.dev.odoo.com").replace(/\/+$/, "");
const LOGIN = process.env.ODOO_LOGIN ?? "";
const ACTION_ID = Number(process.env.ODOO_ACTION_ID ?? 925);
const DB = process.env.ODOO_DB ?? new URL(URL_).hostname.split(".")[0];

const from = fromArg ?? new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
const to = toArg ?? new Date().toISOString().slice(0, 10);
const TZ = 3; // الرياض

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(question); };
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write("\n"); resolve(answer.trim()); });
  });
}

let COOKIE = "";

async function rpc(path, params) {
  const res = await fetch(URL_ + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(COOKIE ? { Cookie: COOKIE } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", method: "call", params }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} من ${path}`);
  const payload = await res.json();
  if (payload.error) {
    throw new Error(String(payload.error?.data?.message || payload.error?.message).split("\n")[0]);
  }
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) COOKIE = setCookie.map((c) => c.split(";")[0]).join("; ");
  return payload.result;
}

const kw = (model, method, args, kwargs = {}) =>
  rpc("/web/dataset/call_kw", { model, method, args, kwargs });

/** يوم الرياض من طابع UTC */
const localDate = (v) => {
  const m = String(v ?? "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return String(v ?? "");
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + TZ, +m[5]);
  return new Date(t).toISOString().slice(0, 16).replace("T", " ");
};

const CURATED = [
  "name", "tracking_number", "planned_start_datetime", "actual_start_datetime",
  "state", "partner_id", "customer_id", "driver_partner_id", "vehicle_id",
  "origin_zone_id", "destination_zone_id", "dropoff_stop_count", "ltl_stop_count",
  "customer_reference", "revenue_base_freight", "revenue_multi_stop",
  "revenue_overnight", "revenue_return", "revenue_loading", "revenue_unloading",
  "revenue_other", "tms_revenue_freight", "freight_amount_untaxed",
  "freight_invoiced_amount", "tms_expense_total", "tms_margin_amount",
];

const csvCell = (v) => {
  if (v === false || v === null || v === undefined) return "";
  const s = Array.isArray(v) ? String(v[1] ?? "") : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

(async () => {
  const login = LOGIN || (await ask("بريد أودو: "));
  const password = process.env.ODOO_PASSWORD || (await ask("كلمة المرور (لن تظهر): ", true));

  process.stdout.write("جارٍ الدخول...\n");
  const auth = await rpc("/web/session/authenticate", { db: DB, login, password });
  if (!auth?.uid) throw new Error("البريد أو كلمة المرور غير صحيحة (أو التحقق بخطوتين مفعَّل)");

  const [action] = await kw("ir.actions.act_window", "read", [[ACTION_ID], ["res_model", "name"]]);
  const model = action?.res_model;
  if (!model) throw new Error(`لا توجد شاشة برقم ${ACTION_ID}`);
  process.stdout.write(`الجدول: ${model}\n`);

  const fields = await kw(model, "fields_get", [], { attributes: ["string", "type"] });

  const usable = Object.entries(fields)
    .filter(([n, f]) =>
      !/^(message_|activity_|website_message|__last_update)/.test(n) &&
      ["char", "text", "date", "datetime", "integer", "float", "monetary", "selection", "many2one", "boolean"].includes(f.type)
    )
    .map(([n]) => n);

  const cols = ALL ? usable : CURATED.filter((c) => fields[c]);
  const dateField = fields.planned_start_datetime ? "planned_start_datetime" : "create_date";

  const shift = (d, end) => {
    const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), end ? 23 - TZ : -TZ, end ? 59 : 0, end ? 59 : 0);
    return new Date(t).toISOString().slice(0, 19).replace("T", " ");
  };

  const domain = [[dateField, ">=", shift(from)], [dateField, "<=", shift(to, true)]];

  const rows = [];
  const PAGE = 500;
  for (let offset = 0; ; offset += PAGE) {
    const batch = await kw(model, "search_read", [domain, ["id", ...cols]], {
      limit: PAGE, offset, order: `${dateField} asc`,
    });
    rows.push(...batch);
    process.stdout.write(`\rتم جلب ${rows.length} رحلة...`);
    if (batch.length < PAGE) break;
  }
  process.stdout.write("\n");

  const header = ["id", ...cols];
  const lines = [header.map((h) => csvCell(fields[h]?.string || h)).join(",")];
  for (const r of rows) {
    lines.push(
      header
        .map((h) => csvCell(fields[h]?.type === "datetime" ? localDate(r[h]) : r[h]))
        .join(",")
    );
  }

  const file = `odoo-trips-${from}_${to}.csv`;
  writeFileSync(file, "\uFEFF" + lines.join("\r\n"), "utf8");
  process.stdout.write(`\n✓ ${rows.length} رحلة · ${header.length} عمود\n✓ الملف: ${file}\n`);
})().catch((e) => {
  process.stderr.write(`\n✗ ${e.message}\n`);
  process.exit(1);
});
