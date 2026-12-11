import { getAdminSupabase } from "@/lib/supabaseAdmin";
import { updateGroupCas } from "@/lib/groupCas";
import { sendToGroup } from "@/lib/whatsapp";
import { trackWaSend } from "@/lib/wa/healthServer";
import { reportError } from "@/lib/monitor";
import {
  jerusalemYmd,
  isPaymentReminderWindow,
  sessionsDueForPaymentReminder,
  buildPaymentReminderText,
  siteUrlFromEnv,
  PAYMENT_REMINDER_HOUR,
} from "@/lib/paymentReminder";
import { computePaymentSpeed } from "@/lib/poker/paymentSpeed";
import { envValue } from "@/lib/env";
import { resolveEffectiveSlug } from "@/lib/groupSlug";
import { isQuotaBreakerOpen } from "@/lib/wa/breaker";
import { classifyWhapiSendFailure } from "@/lib/whapiErrors";
import { isBotEffectivelyOn } from "@/lib/featureFlags";

/** תזכורת העברות בכל בוקר (~08:00 ישראל) כל עוד נשארו העברות פתוחות. */
export async function runPaymentReminders({ force = false } = {}) {
  const today = jerusalemYmd();
  if (!isPaymentReminderWindow(new Date(), { force })) {
    return {
      ok: true,
      today,
      skipped: "not reminder hour",
      hour: PAYMENT_REMINDER_HOUR,
      results: [],
    };
  }

  const supabase = getAdminSupabase();
  const slug = await resolveEffectiveSlug(supabase, envValue);
  const { data: row, error } = await supabase
    .from("groups")
    .select("id, data, config, slug")
    .eq("slug", slug)
    .single();
  if (error || !row) return { ok: false, error: "no group" };

  /* מפסק מכסה (גל Whapi 1): מכסה מתה החודש — דילוג שקט, בלי ניסיון
     שליחה ובלי מייל. התזכורות יתחדשו כשהמפסק ייסגר. */
  if (isQuotaBreakerOpen(row.config)) {
    return { ok: true, today, skipped: "quota dead", results: [] };
  }

  /* שער botOn (גל Whapi 2, הכרעת D1): תזכורות הבוקר־שאחרי כבויות עם
     הבוט — בלי יוצאים מן הכלל. תזכורת נשלחת רק כשהבוט דולק.
     גל A5: מתג־הכיבוי של ConfigCat משתיק כאן בדיוק באותה צורה —
     isBotEffectivelyOn הוא botOn וגם לא־מושתק־מרחוק. */
  if (!(await isBotEffectivelyOn(row.config))) {
    return { ok: true, today, skipped: "bot off", results: [] };
  }

  const groupId = process.env.WHAPI_GROUP_ID;
  const token = process.env.WHAPI_TOKEN;
  if (!groupId || !token) return { ok: false, error: "WHAPI missing" };

  const sent = { ...(row.config?.sentPaymentReminders || {}) };
  /* התאמה אישית לפי מהירות התשלום ההיסטורית של כל חייב */
  const paymentStats = computePaymentSpeed(row.data || {}).byName;
  const due = sessionsDueForPaymentReminder(row.data?.sessions, today, {
    force,
    alreadySent: sent,
    paymentStats,
  });

  if (!due.length) {
    return { ok: true, today, due: [], results: [] };
  }

  const siteUrl = siteUrlFromEnv();
  const results = [];

  /* בדיקת מפסק חוזרת בתוך הלולאה (מעקב גל 1 #1): מפסק שנפתח באמצע
     הריצה — מהשליחה הקודמת בלולאה הזו או מנתיב מקביל — עוצר את שאר
     השליחות של הריצה. הקריאה היא מהמסד (לא קריאת Whapi), על config טרי. */
  const freshBreakerOpen = async () => {
    const { data: fresh } = await supabase
      .from("groups")
      .select("config")
      .eq("id", row.id)
      .single();
    return isQuotaBreakerOpen(fresh?.config);
  };

  for (const { session, check } of due) {
    if (results.length && (await freshBreakerOpen().catch(() => false))) {
      results.push({ id: session.id, skipped: "quota dead" });
      break;
    }
    const text = buildPaymentReminderText(session, check.unpaid, {
      siteUrl,
      slug: row.slug || slug,
      paymentStats,
    });
    try {
      await trackWaSend(
        { supabase, groupId: row.id, where: `payment-reminders/${session.id}`, quotaChat: "group" },
        (presenceCtx) => sendToGroup(text, { token, groupId, ...(presenceCtx ? { presenceCtx } : {}) })
      );
      sent[session.id] = today;
      results.push({ id: session.id, iso: session.iso, sent: true });
    } catch (e) {
      /* כשל מכסה לא מדווח — מכוסה ב־botHealth, ב־diag ובמייל הפרק. */
      const isQuota = classifyWhapiSendFailure(e?.message || String(e)).code === "whapi_quota";
      if (!isQuota) {
        await reportError(e, `payment-reminders/send ${session.id}`);
      }
      results.push({ id: session.id, error: e.message });
      /* כשל מכסה פתח את המפסק ממש עכשיו — אין טעם לנסות את הבאים. */
      if (isQuota) break;
    }
  }

  /* כתיבת החותמות דרך CAS על config טרי (גל 3ב): חותמת שלא נחתה לא
     מדווחת כהצלחה — התזכורות פשוט יישלחו שוב מחר, והכשל נרשם. */
  const stampRes = await updateGroupCas(
    supabase,
    row.id,
    (fresh) => ({
      config: {
        ...(fresh.config || {}),
        sentPaymentReminders: { ...(fresh.config?.sentPaymentReminders || {}), ...sent },
      },
    }),
    { columns: "id, config, updated_at" }
  ).catch(() => null);
  if (!stampRes?.ok) {
    await reportError(new Error("payment reminder stamps did not land"), "payment-reminders/stamps");
    return { ok: false, today, results, error: "stamp write failed" };
  }

  return { ok: true, today, results };
}
