import { NextResponse } from "next/server";
import { authorizedCron } from "@/lib/cronAuth";
import { getAdminSupabase } from "@/lib/supabaseAdmin";
import { reportError } from "@/lib/monitor";
import { pingWaRemindersCheckin } from "@/lib/honeybadgerCheckin";
import { pingWaRemindersSentryCheckin } from "@/lib/sentryCheckin";
import { envValue } from "@/lib/env";
import { sendToGroup, maybeRemindPending, maybeRemindBitIdle } from "@/lib/whatsapp";
import { trackWaSend } from "@/lib/wa/healthServer";
import { shouldSkipNudge } from "@/lib/wa/quota";
import { isQuotaBreakerOpen } from "@/lib/wa/breaker";
import { classifyWhapiSendFailure } from "@/lib/whapiErrors";
import { reminderKind, writeReminderStamp } from "@/lib/wa/reminderWrite";
import { runWatchdog } from "@/lib/wa/watchdog";
import { resolveEffectiveSlug } from "@/lib/groupSlug";
import { isBotEffectivelyOn } from "@/lib/featureFlags";

/* ============================================================================
   תזכורות בוט תלויות־זמן — ממתינים לאישור (8 דק׳) וביט שקט (שעתיים).
   עד היום הן רצו רק כתופעת לוואי של הודעות נכנסות ב־webhook: קבוצה שקטה =
   אין תזכורות. הנתיב הזה רץ על שעון (pg_cron במסד או cron חיצוני, עם
   authorizedCron) ומריץ בדיוק את אותה לוגיקה של ה־webhook.

   סדר הפעולות (גל 3ב, ממצא 10): שולחים קודם — ורק שליחה שהצליחה חותמת
   "נשלח". כשל שליחה חותם ניסיון בלבד (מרסן את הניסיון הבא ב־cooldown)
   ומדווח בכנות בתשובה, במקום לסמן הצלחה בשקר.
   ============================================================================ */

export const dynamic = "force-dynamic";

/** הרשאה: authorizedCron הרגיל, או הטוקן הייעודי של הנתיב הזה (pg_cron במסד). */
function authorized(request) {
  const token = envValue("WA_REMINDERS_TOKEN");
  const header = request.headers.get("authorization") || "";
  if (token && header === `Bearer ${token}`) return true;
  return authorizedCron(request);
}

/* ‏check-in של Honeybadger (פריט B2): כל יציאה מוצלחת של הנתיב (ok:true) —
   כולל "אין קבוצה"/"הבוט כבוי"/"לא נדרשה תזכורת" — היא הוכחה שהמשימה
   המתוזמנת רצה; רק כשל (500) או חסימת הרשאה לא מפנגים. fire-and-forget. */
function pingCheckin() {
  void pingWaRemindersCheckin();
  /* ‏dual-ping ל־Sentry Crons (B4 שלב 2): אותם אתרי קריאה בדיוק,
     במקביל ל־Honeybadger, עד סוף תקופת האימות והכרעת עדן. */
  void pingWaRemindersSentryCheckin();
}

export async function GET(request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  try {
    const supabase = getAdminSupabase();
    const slug = await resolveEffectiveSlug(supabase, envValue);
    const { data: row, error } = await supabase
      .from("groups")
      .select("id, slug, live, config")
      .eq("slug", slug)
      .single();
    if (error || !row) { pingCheckin(); return NextResponse.json({ ok: true, skipped: "no group" }); }
    /* שער botOn + מתג־הכיבוי של ConfigCat (גל A5): מתג דלוק משתיק כאן
       בדיוק כמו botOn כבוי — לפני הכלב, לפני המפסק, לפני התזכורות. */
    if (!(await isBotEffectivelyOn(row.config))) { pingCheckin(); return NextResponse.json({ ok: true, skipped: "bot off" }); }

    /* כלב־שמירה (גל Whapi 2): רוכב על הקצב של הנתיב הזה, ורץ מעל שער
       המפסק (סבב תיקוני שער): לפי הכרעת התוכנית, אם התראת ה־WhatsApp
       לא נשלחת (מכסה מתה) ההשעיה עדיין מתבצעת, כשהחסד נמדד מניסיון
       ההתראה — שער מפסק לפני הכלב היה מרעיב אותו ומשאיר משחק תלוי
       לנצח. הסדר: שער botOn (הכלב לא רץ כשהבוט כבוי) → tick של הכלב
       → שער המפסק → התזכורות. משחק שהושעה בריצה הזו לא מקבל שום
       תזכורת, והלולאה לעולם לא יורה על משחק מושעה (הלייב שלו כבר
       null). ניסיון ההתראה עובר דרך trackWaSend/recordWaSend, כך
       שמצב המפסק נשאר עקבי, וכשל מכסה בהתראה לא מייצר מייל נוסף —
       דדופ מייל הפרק של גל 1 מכסה אותו (פרק שכבר פתוח לא תובע מייל). */
    const wd = await runWatchdog({
      supabase,
      row,
      now: Date.now(),
      sendAlert: (text) =>
        trackWaSend(
          { supabase, groupId: row.id, where: "wa-reminders/watchdog", quotaChat: "group" },
          (presenceCtx) =>
            sendToGroup(text, {
              token: envValue("WHAPI_TOKEN"),
              groupId: envValue("WHAPI_GROUP_ID"),
              ...(presenceCtx ? { presenceCtx } : {}),
            })
        ),
    });
    if (wd.action === "suspended") {
      pingCheckin();
      return NextResponse.json({ ok: true, watchdog: "suspended", reminded: null });
    }

    /* מפסק מכסה (גל Whapi 1): מכסה מתה החודש — התזכורות מדלגות בשקט
       לגמרי: בלי ניסיון שליחה, בלי reportError, בלי מייל. השער כאן,
       אחרי הכלב — לא לפניו (ראו ההערה למעלה). */
    if (isQuotaBreakerOpen(row.config)) {
      pingCheckin();
      return NextResponse.json({
        ok: true,
        skipped: "quota dead",
        ...(wd.action === "alert" ? { watchdog: "alerted" } : {}),
      });
    }

    const live = row.live || null;
    const now = Date.now();
    /* ממתינים לאישור קודמים לתזכורת ביט שקט — כמו ב־webhook, בלי ספאם כפול. */
    const reminded =
      maybeRemindPending(live, now, { groupNudge: false }) ||
      maybeRemindBitIdle(live, now, { groupNudge: true });
    if (!reminded) {
      pingCheckin();
      return NextResponse.json({
        ok: true,
        reminded: null,
        ...(wd.action === "alert" ? { watchdog: "alerted" } : {}),
      });
    }

    const kind = reminderKind(reminded, now);
    const token = envValue("WHAPI_TOKEN");
    const ownerPhone = envValue("WHATSAPP_OWNER");
    const groupId = envValue("WHAPI_GROUP_ID");
    /* גל 5, פריט 5.6: כל רגל נשלחת וחותמת בנפרד — הצלחה חלקית (DM עבר,
       נדנוד נכשל) לא שולחת שוב את הרגל שעברה בריצה הבאה. רגל שלא
       ניתנת להרצה (אין טקסט/אין יעד מוגדר) נשארת null ולא נחתמת. */
    const dmDue = reminded.legs ? reminded.legs.dm : Boolean(reminded.ownerDm);
    const groupDue = reminded.legs ? reminded.legs.group : Boolean(reminded.reply);
    let dmOutcome = null;
    let groupOutcome = null;
    let dmError = null;
    if (dmDue && reminded.ownerDm && ownerPhone) {
      try {
        await trackWaSend(
          { supabase, groupId: row.id, where: `wa-reminders/${kind}`, quotaChat: "dm" },
          (presenceCtx) =>
            sendToGroup(reminded.ownerDm, { token, groupId: ownerPhone, ...(presenceCtx ? { presenceCtx } : {}) })
        );
        dmOutcome = true;
      } catch (e) {
        dmOutcome = false;
        dmError = e;
        console.warn(`${kind} remind dm failed:`, e.message);
        /* כשל מכסה לא מדווח — הוא כבר מתועד ב־botHealth, ב־diag
           ובמייל הפרק היחיד של המפסק; reportError היה מייצר מייל נוסף. */
        if (classifyWhapiSendFailure(e?.message || String(e)).code !== "whapi_quota") {
          await reportError(e, `wa-reminders/${kind}-dm-send`);
        }
      }
    }
    /* גל 5 (5.6): נדנוד קבוצתי לא־חיוני מדלג כשהמכסה קרובה לקיר —
       שומרים מכסה לתזכורות כסף. הרגל לא נחתמת ותיבדק שוב בריצה הבאה. */
    const nudgeQuotaBlocked = groupDue && shouldSkipNudge(row.config?.waQuota);
    /* בדיקת מפסק חוזרת בתוך הריצה (מעקב גל 1 #1): כשל מכסה ברגל
       ה־DM פתח את המפסק ממש עכשיו — רגל הקבוצה מדלגת, לא נחתמת,
       ותיבדק שוב בריצה הבאה (כשהמפסק ייסגר). */
    const dmQuotaFailed =
      dmOutcome === false &&
      dmError &&
      classifyWhapiSendFailure(dmError?.message || String(dmError)).code === "whapi_quota";
    if (groupDue && !nudgeQuotaBlocked && !dmQuotaFailed && reminded.reply && groupId) {
      try {
        await trackWaSend(
          { supabase, groupId: row.id, where: `wa-reminders/${kind}`, quotaChat: "group" },
          (presenceCtx) =>
            sendToGroup(reminded.reply, { token, groupId, ...(presenceCtx ? { presenceCtx } : {}) })
        );
        groupOutcome = true;
      } catch (e) {
        groupOutcome = false;
        console.warn(`${kind} remind group failed:`, e.message);
        if (classifyWhapiSendFailure(e?.message || String(e)).code !== "whapi_quota") {
          await reportError(e, `wa-reminders/${kind}-group-send`);
        }
      }
    }
    const sendFailed = dmOutcome === false || groupOutcome === false;

    /* החותמת נכתבת רק עכשיו, פר־רגל: הצלחה → "נשלח"; כשל → ניסיון בלבד.
       אם אף רגל לא ניתנה להרצה (ערוצים לא מוגדרים) — החותמת האחודה
       הישנה, כמו עד היום. נדנוד שחסמה המכסה לא נחתם בכלל — הוא לא
       "נשלח" וגם לא "נכשל"; ייבדק שוב בריצה הבאה. */
    if (nudgeQuotaBlocked || dmQuotaFailed) {
      await writeReminderStamp(supabase, row.id, reminded, now, {
        legs: { group: null, dm: dmOutcome },
        episode: reminded.episode,
      });
    } else if (dmOutcome == null && groupOutcome == null) {
      await writeReminderStamp(supabase, row.id, reminded, now, { sent: true, episode: reminded.episode });
    } else {
      await writeReminderStamp(supabase, row.id, reminded, now, {
        legs: { group: groupOutcome, dm: dmOutcome },
        episode: reminded.episode,
      });
    }
    pingCheckin();
    if (sendFailed) {
      return NextResponse.json({ ok: true, reminded: kind, sent: false });
    }
    return NextResponse.json({
      ok: true,
      reminded: kind,
      ...(nudgeQuotaBlocked || dmQuotaFailed ? { nudgeSkipped: "quota" } : {}),
      ...(wd.action === "alert" ? { watchdog: "alerted" } : {}),
    });
  } catch (err) {
    if (classifyWhapiSendFailure(err?.message || String(err)).code !== "whapi_quota") {
      await reportError(err, "wa-reminders");
    }
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
