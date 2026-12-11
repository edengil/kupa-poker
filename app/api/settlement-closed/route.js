import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getAdminSupabase } from "@/lib/supabaseAdmin";
import { updateGroupCas } from "@/lib/groupCas";
import { sendToGroup } from "@/lib/whatsapp";
import { recordWaSend } from "@/lib/wa/healthServer";
import { reportError } from "@/lib/monitor";
import { classifyWhapiSendFailure } from "@/lib/whapiErrors";
import { allTransfersPaid, buildSettlementClosedText } from "@/lib/settlementClosed";
import { siteUrlFromEnv } from "@/lib/paymentReminder";
import { isBotEffectivelyOn } from "@/lib/featureFlags";

export const dynamic = "force-dynamic";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

async function userFromRequest(request) {
  const authHeader = request.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!bearer || !URL || !ANON) return null;
  const supabase = createClient(URL, ANON, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${bearer}` } },
  });
  const { data, error } = await supabase.auth.getUser(bearer);
  if (error || !data?.user) return null;
  return data.user;
}

/** כשכולם סימנו — הודעה אחת לקבוצה. */
export async function POST(request) {
  const user = await userFromRequest(request);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const slug = String(body.slug || "").trim();
  const sessionId = String(body.sessionId || "").trim();
  if (!slug || !sessionId) {
    return NextResponse.json({ error: "missing" }, { status: 400 });
  }

  const supabase = getAdminSupabase();
  const { data: row, error } = await supabase
    .from("groups")
    .select("id, data, config, slug")
    .eq("slug", slug)
    .single();
  if (error || !row) return NextResponse.json({ error: "no group" }, { status: 404 });

  /* שער botOn (גל Whapi 2, הכרעת D1): גם הכרזת «כולם שילמו» כבויה עם
     הבוט — בלי יוצאים מן הכלל, דילוג שקט בצורת ההחזרה של הנתיב.
     (זה אינו /api/send: שליחות החלוקה והסיכום של סגירת הערב עצמה
     אינן עוברות כאן ולא נחסמות.)
     גל A5: מתג־הכיבוי של ConfigCat משתיק כאן בדיוק באותה צורה. */
  if (!(await isBotEffectivelyOn(row.config))) return NextResponse.json({ ok: true, skipped: "bot off" });

  const sentMap = { ...(row.config?.settlementClosed || {}) };
  if (sentMap[sessionId]) return NextResponse.json({ ok: true, skipped: "already sent" });

  const session = (row.data?.sessions || []).find((s) => s?.id === sessionId);
  if (!session) return NextResponse.json({ error: "no session" }, { status: 404 });
  if (!allTransfersPaid(session)) return NextResponse.json({ ok: true, skipped: "still open" });

  const groupId = process.env.WHAPI_GROUP_ID;
  const token = process.env.WHAPI_TOKEN;
  if (!groupId || !token) {
    await recordWaSend({
      supabase,
      groupId: row.id,
      ok: false,
      error: new Error("WHAPI missing"),
      where: "settlement-closed",
    });
    await reportError(new Error("WHAPI missing"), "settlement-closed");
    return NextResponse.json({ error: "whatsapp" }, { status: 500 });
  }

  const text = buildSettlementClosedText(session, {
    siteUrl: siteUrlFromEnv(),
    slug: row.slug || slug,
  });
  try {
    await sendToGroup(text, { token, groupId });
    await recordWaSend({ supabase, groupId: row.id, ok: true, where: "settlement-closed", quotaChat: "group" });
  } catch (e) {
    await recordWaSend({ supabase, groupId: row.id, ok: false, error: e, where: "settlement-closed", quotaChat: "group" });
    /* כשל מכסה לא מדווח (גל Whapi 1): ה־recordWaSend שמעל כבר פתח
       פרק מכסה ושלח את מייל הפרק — reportError היה מייצר מייל כפול.
       זהו נתיב ידני של המשתמש, ולכן אין כאן שער מפסק: הניסיון עצמו
       תמיד רץ; רק הדיווח הכפול מדוכא. */
    if (classifyWhapiSendFailure(e?.message || String(e)).code !== "whapi_quota") {
      await reportError(e, `settlement-closed/${sessionId}`);
    }
    return NextResponse.json({ error: "send failed" }, { status: 502 });
  }

  /* החותמת נכתבת דרך CAS על config טרי ועם בדיקת תוצאה (גל 3ב): חותמת
     שלא נחתה = הכרזה שעלולה לחזור, ולכן מדווחים כשל ולא הצלחה שקרית. */
  sentMap[sessionId] = new Date().toISOString();
  const stampRes = await updateGroupCas(
    supabase,
    row.id,
    (fresh) => ({
      config: {
        ...(fresh.config || {}),
        settlementClosed: { ...(fresh.config?.settlementClosed || {}), ...sentMap },
      },
    }),
    { columns: "id, config, updated_at" }
  ).catch(() => null);
  if (!stampRes?.ok) {
    await reportError(new Error("settlement-closed stamp did not land"), "settlement-closed/stamp");
    return NextResponse.json({ error: "stamp failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, sent: true });
}
