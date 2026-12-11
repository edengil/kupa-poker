import { NextResponse } from "next/server";
import { getAdminSupabase, pingViewers } from "@/lib/supabaseAdmin";
import { notifyGameStart } from "@/lib/push";
import { reportError } from "@/lib/monitor";
import { envValue, hasEnv, serverSiteUrl } from "@/lib/env";
import { isBotEffectivelyOn } from "@/lib/featureFlags";
import {
  parseCommands, applyCommands, extractMessage, isAllowed,
  sendToGroup, listGroups, BOT_MARK, setPresenceOffline,
  maybeRemindPending, maybeRemindBitIdle,
} from "@/lib/whatsapp";
import { knownPlayerNames } from "@/lib/poker/personalHighlights";
import { appendAction } from "@/lib/liveActionLog";
import { trackWaSend, recordGateSwallow } from "@/lib/wa/healthServer";
import { shouldSkipNudge } from "@/lib/wa/quota";
import { isQuotaBreakerOpen } from "@/lib/wa/breaker";
import { classifyWhapiSendFailure } from "@/lib/whapiErrors";
import { casWriteGroup, updateGroupCas } from "@/lib/groupCas";
import { reminderKind, writeReminderStamp } from "@/lib/wa/reminderWrite";
import { resolveEffectiveSlug } from "@/lib/groupSlug";
import { AL, canon } from "@/lib/poker/helpers";
import { resolveCps, DEFAULT_BUYIN } from "@/lib/report";
import { normalize } from "@/lib/poker/db";
import { latestSession } from "@/lib/lastSession";
import {
  isNightShareText,
  nightIsoFromText,
  jerusalemIso,
  pinAfterSend,
  normalizePins,
} from "@/lib/waPins";

/* ============================================================================
   נקודת הקצה שמקבלת הודעות מקבוצת הוואטסאפ.

   שלוש שכבות סינון לפני שנוגעים בנתונים, לפי הסדר:
     1. סוד בכתובת — בלעדיו אף אחד לא יכול אפילו לנסות
     2. הקבוצה הנכונה — הודעות מכל צ'אט אחר נזרקות
     3. הבעלים בלבד — רק עדן מפקד, כמו שביקשת
   ============================================================================ */

export const dynamic = "force-dynamic";

const ok = (extra = {}) => NextResponse.json({ ok: true, ...extra });

/* נפילה מסודרת: שליחת התשובה לקבוצה נכשלה — הכשל נרשם ביומן הפעולות של
   הלייב כפעולה גלויה למנהל (בנוסף לתיעוד ב־diag_events דרך trackWaSend),
   כדי שהודעה שלא הגיעה לא תיבלע בשקט. best-effort: לא זורק לעולם.
   הכתיבה על הלייב הטרי מהשרת דרך CAS (גל 3ב) — לא על צילום הבקשה,
   כדי לא לדרוס מצב שהתקדם מאז. */
async function appendWaFailToLive(supabase, rowId, nextLive, prevLive, error) {
  try {
    await updateGroupCas(
      supabase,
      rowId,
      (fresh) => {
        const baseLive =
          fresh.live && typeof fresh.live === "object"
            ? fresh.live
            : nextLive || prevLive || null;
        if (!baseLive) return null;
        const actionLog = appendAction(
          Array.isArray(baseLive.actionLog) ? baseLive.actionLog : [],
          {
            t: "waFail",
            where: "reply",
            error: String(error?.message || error || "").slice(0, 120),
          }
        );
        return { live: { ...baseLive, actionLog } };
      },
      { columns: "id, live, updated_at", retries: 2 }
    );
  } catch {
    /* היומן הוא בונוס נראות — הכשל כבר תועד ב־diag_events וב־botHealth */
  }
}

function guard(request) {
  const secret = envValue("WHATSAPP_WEBHOOK_SECRET");
  const given = new URL(request.url).searchParams.get("secret");
  return Boolean(secret) && given === secret;
}

/* "בוט הדלק" / "בוט כבה" / "בוט" (מצב). מזוהה לפני כל שאר הפקודות. */
function parseBotControl(text) {
  const line = (text || "").trim();
  if (/^(?:בוט|רובוט)\s+(?:הדלק|הפעל|קום)$|^(?:הדלק|הפעל)\s+(?:את\s+ה?)?בוט$/.test(line)) return "on";
  if (/^(?:בוט|רובוט)\s+(?:כבה|עצור|שתוק)$|^(?:כבה|עצור)\s+(?:את\s+ה?)?בוט$/.test(line)) return "off";
  if (/^(?:בוט|רובוט)\s*\??$/.test(line)) return "state";
  return null;
}

/* תשובת סירוב גנרית (גל 2, פריט 2.4): לא מחזירה שום מידע אבחוני —
   לא אורך הסוד הצפוי, לא אורך הניחוש, לא אילו משתני סביבה קיימים.
   האבחון הפנימי מתבצע מול הלוגים והבהייקונים, לא מהממשק הציבורי. */

/* עזר חד-פעמי: מאתר את מזהה הקבוצה בהתקנה הראשונה. */
export async function GET(request) {
  if (!guard(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  try {
    const groups = await listGroups(envValue("WHAPI_TOKEN"));
    const list = (groups?.groups || []).map((g) => ({ id: g.id, name: g.name || g.subject }));
    return NextResponse.json({ groups: list });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(request) {
  if (!guard(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  let msg;
  try {
    msg = extractMessage(await request.json());
  } catch {
    return ok({ skipped: "bad payload" });
  }
  if (!msg) return ok({ skipped: "no text" });

  /* תשובות של הבוט עצמו — אחרת נוצרת לולאה. הבדיקה מחמירה בכוונה:
     לא רק תחילת ההודעה אלא כל אזכור של סימן הבוט, וגם ⚠️ בתחילת שורה.
     ב-6.8.26 תשובה שהתחילה ב-⚠️ (אזהרת שם דו-משמעי) עברה את הפילטר הישן,
     ושורות הסיכום שבה ("אורן מגיע 525₪") פורסרו כהוספות כסף לכולם. */
  const incoming = msg.text.trim();
  if (incoming.includes(BOT_MARK) || incoming.startsWith("⚠️")) {
    return ok({ skipped: "bot echo" });
  }

  const groupId = envValue("WHAPI_GROUP_ID");
  const ownerPhone = envValue("WHATSAPP_OWNER");
  const isOwnerDm =
    groupId &&
    msg.chatId !== groupId &&
    isAllowed(msg, ownerPhone, "");
  if (groupId && msg.chatId !== groupId && !isOwnerDm) return ok({ skipped: "other chat" });

  if (!isAllowed(msg, envValue("WHATSAPP_OWNER"), envValue("WHATSAPP_ALLOWED")))
    return ok({ skipped: "not allowed" });

  const supabase = getAdminSupabase();
  const slug = await resolveEffectiveSlug(supabase, envValue);
  const { data: row, error } = await supabase
    .from("groups")
    .select("id, slug, live, config, data, updated_at")
    .eq("slug", slug)
    .single();

  if (error || !row) {
    await reportError(error || "group not found", "whatsapp/group-lookup");
    return ok({ skipped: "no group" });
  }

  /* מתג־הכיבוי של ConfigCat (גל A5): שכבה נוספת מעל botOn — כשהדגל
     דלוק, botEffectivelyOn כוזב והבוט מושתק בכל שלושת השערים שלמטה
     (איפוס נוכחות, שליטת־בוט, והשער הראשי) באותה סמנטיקת שקט מוחלט
     של botOn כבוי. דגל כבוי/חסר/כשל SDK → botEffectivelyOn === botOn
     בדיוק (fail-open). מחושב פעם אחת לבקשה, אחרי טעינת השורה. */
  const botEffectivelyOn = await isBotEffectivelyOn(row.config);

  /* הודעה שעדן שלח מהטלפון = הוא היה "מחובר" — איפוס נוכחות.
     גל Whapi 3 (צעד 3 בתוכנית החיסכון): האיפוס עבר לכאן, אחרי טעינת שורת
     הקבוצה, ויורה רק כשהבוט דלוק. עד הגל הוא רץ לפני טעינת השורה ולפני
     כל שער — על כל הודעת בעלים בקבוצה/ב־DM, 24/7, גם כשהבוט כבוי וגם על
     הודעת שיחה רגילה — ושרף מכסת API מחוץ למשחק. כשהבוט כבוי: שקט
     מוחלט (הארכת D5 של גל 2 גם לאיפוס), בלי יוצאים מן הכלל. כשהבוט דלוק
     — אותה התנהגות כמו היום, בתוספת ה־throttle המתמיד במסד דרך
     presenceCtx (ה־config של השורה שנקראה עובר כצילום; הסמכות היא
     ה־CAS בתוך setPresenceOffline). */
  if (botEffectivelyOn && isAllowed(msg, envValue("WHATSAPP_OWNER"), "")) {
    await setPresenceOffline(envValue("WHAPI_TOKEN"), {
      presenceCtx: { supabase, groupId: row.id, config: row.config },
    });
  }

  /* שליטה בבוט מתוך הקבוצה — רק הבעלים, לא רשימת המורשים.
     גל Whapi 2 (הכרעת D5): בוט ישן = שקט מוחלט בוואטסאפ. כשהבוט כבוי,
     גם פקודות השליטה לא מקבלות תשובה ולא מבצעות פעולה — «בוט הדלק»
     בוואטסאפ לא מדליק; ההדלקה היא רק מהאפליקציה (פתיחת לייב או מתג
     הבוט). כשהבוט דולק — שליטת־הבוט עובדת בדיוק כמו עד היום, כולל
     «בוט כבה» עם תשובה. */
  const botCmd = parseBotControl(msg.text);
  if (botCmd && !botEffectivelyOn) return ok({ skipped: "bot off" });
  if (botCmd) {
    if (!isAllowed(msg, envValue("WHATSAPP_OWNER"), "")) return ok({ skipped: "not owner" });
    let reply;
    if (botCmd === "state") {
      reply = `${BOT_MARK} הבוט כרגע ${botEffectivelyOn ? "פעיל ✅" : "כבוי 💤"}`;
    } else {
      const botOn = botCmd === "on";
      /* כתיבת config דרך CAS על הצילום הטרי — לא לדרוס מפתחות שרת אחרים */
      const cfgRes = await updateGroupCas(
        supabase,
        row.id,
        (fresh) => ({ config: { ...(fresh.config || {}), botOn } }),
        { columns: "id, config, updated_at" }
      ).catch(() => null);
      if (!cfgRes?.ok) {
        console.error("bot toggle failed: config write did not land");
        return ok({ skipped: "toggle failed" });
      }
      reply = botOn
        ? `${BOT_MARK} הבוט פעיל — שולחים פקודות ואני על זה.`
        : `${BOT_MARK} הבוט כבוי. "בוט הדלק" יחזיר אותי.`;
    }
    try {
      await trackWaSend(
        {
          supabase,
          groupId: row.id,
          where: "whatsapp/bot-control",
          quotaChat: groupId && msg.chatId === groupId ? "group" : "dm",
        },
        (presenceCtx) =>
          sendToGroup(reply, {
            token: envValue("WHAPI_TOKEN"),
            groupId: msg.chatId,
            ...(presenceCtx ? { presenceCtx } : {}),
          })
      );
    } catch (e) {
      console.error(e.message);
    }
    return ok({ botControl: botCmd });
  }

  /* המתג מהאפליקציה: כשהבוט כבוי הוא פשוט לא מגיב לכלום. החיבור ל-Whapi
     נשאר חי — רק ההתנהגות מושתקת, ולכן אין צורך בסריקת QR מחדש.
     אותו שער בדיוק חל גם כמתג־הכיבוי של ConfigCat דלוק (גל A5). */
  if (!botEffectivelyOn) return ok({ skipped: "bot off" });

  const live = row.live || null;
  const gameActive = (live?.players?.length || 0) > 0 || (live?.pendingApprovals?.length || 0) > 0;
  /* סכום כניסת ברירת־המחדל לפקודות בלי סכום: addAmt של הלייב ←
     defaultBuyin של ההגדרות ← הקבוע האחד (גל 4). עד הגל ההגדרה
     הייתה מתה והנתיב נפל ישר ל־50 קשיח. */
  const cmds = parseCommands(msg.text, live?.addAmt || row.config?.defaultBuyin || DEFAULT_BUYIN, gameActive);

  const remindIfDue = async () => {
    /* מפסק מכסה (גל Whapi 1): רק נתיב הנדנוד הזה מדלג — תשובות
       לפקודות ושליטת־בוט לא עוברות כאן ולא נחסמות לעולם. דילוג שקט:
       בלי ניסיון שליחה ובלי חותמת. */
    if (isQuotaBreakerOpen(row.config)) return null;
    const now = Date.now();
    /* ממתינים לאישור קודמים לתזכורת ביט שקט — דחוף יותר, בלי ספאם כפול. */
    const reminded =
      maybeRemindPending(live, now, { groupNudge: false }) ||
      maybeRemindBitIdle(live, now, { groupNudge: true });
    if (!reminded) return null;
    const kind = reminderKind(reminded, now);
    /* גל 3ב (ממצא 10): שולחים קודם, חותמים אחר כך — חותמת "נשלח" נכתבת רק
       על שליחה שהצליחה; כשל חותם ניסיון בלבד ומדווח ככשל, לא כהצלחה.
       גל 5 (5.6): פר־רגל — הצלחה חלקית לא שולחת שוב את הרגל שעברה. */
    const dmDue = reminded.legs ? reminded.legs.dm : Boolean(reminded.ownerDm);
    const groupDue = reminded.legs ? reminded.legs.group : Boolean(reminded.reply);
    let dmOutcome = null;
    let groupOutcome = null;
    let dmError = null;
    if (dmDue && reminded.ownerDm && ownerPhone) {
      try {
        await trackWaSend(
          { supabase, groupId: row.id, where: `whatsapp/${kind}-remind`, quotaChat: "dm" },
          (presenceCtx) =>
            sendToGroup(reminded.ownerDm, {
              token: envValue("WHAPI_TOKEN"),
              groupId: ownerPhone,
              ...(presenceCtx ? { presenceCtx } : {}),
            })
        );
        dmOutcome = true;
      } catch (e) {
        dmOutcome = false;
        dmError = e;
        console.warn(`${kind} remind dm failed:`, e.message);
      }
    }
    /* נדנוד קצר לקבוצה — רק כשהפונקציה החזירה reply (ביט שקט).
       גל 5 (5.6): כשהמכסה קרובה לקיר הנדנוד מדלג (לא נחתם — ייבדק שוב
       בהמשך), כדי לשמור מכסה לתזכורות כסף.
       גל Whapi 2 (מעקב גל 1 #1): גם כשל מכסה ברגל ה־DM — שפתח את
       המפסק ממש עכשיו — מדלג על רגל הקבוצה באותה ריצה. */
    const nudgeQuotaBlocked = groupDue && shouldSkipNudge(row.config?.waQuota);
    const dmQuotaFailed =
      dmOutcome === false &&
      dmError &&
      classifyWhapiSendFailure(dmError?.message || String(dmError)).code === "whapi_quota";
    if (groupDue && !nudgeQuotaBlocked && !dmQuotaFailed && reminded.reply && groupId) {
      try {
        await trackWaSend(
          { supabase, groupId: row.id, where: `whatsapp/${kind}-remind`, quotaChat: "group" },
          (presenceCtx) =>
            sendToGroup(reminded.reply, {
              token: envValue("WHAPI_TOKEN"),
              groupId,
              ...(presenceCtx ? { presenceCtx } : {}),
            })
        );
        groupOutcome = true;
      } catch (e) {
        groupOutcome = false;
        console.warn(`${kind} remind group failed:`, e.message);
      }
    }
    const sendFailed = dmOutcome === false || groupOutcome === false;
    if (nudgeQuotaBlocked || dmQuotaFailed) {
      /* נדנוד שחסמה המכסה לא נחתם — לא "נשלח" ולא "נכשל". */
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
    return sendFailed ? "send-failed" : "sent";
  };

  if (!cmds.length) {
    const r = await remindIfDue();
    if (r === "sent") return ok({ reminded: true });
    if (r === "send-failed") return ok({ skipped: "send failed" });
    return ok({ skipped: "not a command" });
  }

  /* צ'אט פרטי עם עדן — אישור/דחייה של שחקן חדש + תיקון שם בלייב. */
  if (isOwnerDm) {
    const kinds = new Set(cmds.map((c) => c.kind));
    if (![...kinds].every((k) => k === "approve" || k === "reject" || k === "rename")) {
      const r = await remindIfDue();
      if (r === "sent") return ok({ reminded: true });
      return ok({ skipped: "owner dm not approval" });
    }
  }

  /* כתובת האפליקציה + slug — לפקודת "לינק" ול־CTA בסוף ערב (חלוקה באפליקציה).
     ידועים רק כאן, לא בפרסר. */
  const siteUrl = serverSiteUrl();
  for (const c of cmds) {
    c.siteUrl = siteUrl;
    c.slug = row.slug;
  }

  /* כתיבת הלייב אטומית עם הגנת גרסה (גל 3ב, ממצא 9): מחשבים מול השורה
     שנקראה וכותבים דרך write_group_cas. אם השורה זזה בינתיים (האפליקציה
     שמרה, תזכורת חתמה) — קוראים את הטרייה ומחילים את הפקודות מחדש עליה;
     מפת ה־applied בלייב הופכת את ההחלה החוזרת של אותה הודעה לבטוחה. */
  let nextLive = null;
  let reply = null;
  let ownerDm = null;
  let changed = false;
  {
    let attemptRow = row;
    for (let attempt = 1; ; attempt++) {
      const attemptLive = attemptRow.live || null;
      const db = normalize(attemptRow.data || {});
      const aliases = AL(db);
      const knownNames = [
        ...knownPlayerNames(db),
        ...(attemptLive?.players || []).map((p) => canon(p.name, aliases)),
        ...(attemptLive?.approvedNames || []),
      ];

      // מזהה ההודעה הוא מה שמאפשר לזהות עריכה או שליחה כפולה.
      // msgTs (חותמת ההודעה מ־Whapi, לא זמן העיבוד) מזין את שער המסירה
      // המאוחרת — הודעה מערב שכבר נסגר ונשמר לא פותחת לייב רפאים (ממצא 21).
      /* שער הג׳יטונים מהמקור האחד (גל 4, ממצא 13): הלייב של הניסיון
         הנוכחי ← הגדרות הקבוצה ← ברירת המחדל. עד הגל הועבר undefined
         והבוט היה תקוע על 2 גם כשהאפליקציה שיחקה על 4. */
      const applied = applyCommands(attemptLive, cmds, msg.id, resolveCps(attemptLive, attemptRow.config), {
        knownNames,
        aliases,
        lastSession: latestSession(db.sessions),
        msgTs: msg.timestamp,
      });
      nextLive = applied.live;
      reply = applied.reply;
      ownerDm = applied.ownerDm;
      /* גל 5, פריט 5.5 (E9): שער המסירה המאוחרת בלע את ההודעה — רושמים
         משואת diag (+שורת בריאות על פקודת כסף) לפני שיוצאים בשקט. */
      if (applied.gate) {
        await recordGateSwallow({ supabase, groupId: row.id, gate: applied.gate });
      }
      if (!reply) return ok({ skipped: "nothing to do" });

      changed = nextLive !== attemptLive;
      if (!changed) break;

      let writeRes = null;
      let writeErr = null;
      try {
        writeRes = await casWriteGroup(
          supabase,
          row.id,
          attemptRow.updated_at ?? null,
          { live: nextLive }
        );
      } catch (e) {
        writeErr = e;
      }
      if (writeRes?.ok) break;
      if (writeErr || attempt >= 3) {
        await reportError(writeErr || new Error("live write conflict"), "whatsapp/live-write");
        return ok({ skipped: "write failed" });
      }
      const { data: freshRow, error: freshErr } = await supabase
        .from("groups")
        .select("id, slug, live, config, data, updated_at")
        .eq("id", row.id)
        .single();
      if (freshErr || !freshRow) {
        await reportError(freshErr || new Error("group not found"), "whatsapp/live-write");
        return ok({ skipped: "write failed" });
      }
      attemptRow = freshRow;
    }
  }

  if (changed) {
    await pingViewers(row.slug);

    // המשחק נפתח דרך הוואטסאפ (שחקן ראשון בשולחן) — מודיעים לצופים
    if (!gameActive && (nextLive?.players?.length || 0) > 0) {
      try {
        await notifyGameStart(row, row.slug);
      } catch (e) {
        console.warn("game-start push failed:", e.message);
      }
    }
  }

  const token = envValue("WHAPI_TOKEN");
  if (ownerDm && ownerPhone) {
    try {
      await trackWaSend(
        { supabase, groupId: row.id, where: "whatsapp/owner-dm", quotaChat: "dm" },
        (presenceCtx) =>
          sendToGroup(ownerDm, { token, groupId: ownerPhone, ...(presenceCtx ? { presenceCtx } : {}) })
      );
    } catch (e) {
      console.warn("owner dm failed:", e.message);
    }
  }
  let sent = null;
  if (reply) {
    try {
      sent = await trackWaSend(
        { supabase, groupId: row.id, where: "whatsapp/reply", quotaChat: isOwnerDm ? "dm" : "group" },
        (presenceCtx) =>
          sendToGroup(reply, { token, groupId: msg.chatId, ...(presenceCtx ? { presenceCtx } : {}) })
      );
    } catch (e) {
      console.error(e.message); // הנתונים כבר נשמרו — התשובה היא בונוס
      /* נפילה מסודרת: מסמנים את הכשל ביומן הפעולות של הלייב, גלוי למנהל */
      await appendWaFailToLive(supabase, row.id, nextLive, live, e);
    }
    /* אישור מצ'אט פרטי — מעדכנים גם את הקבוצה */
    if (sent && isOwnerDm && groupId && groupId !== msg.chatId) {
      try {
        await trackWaSend(
          { supabase, groupId: row.id, where: "whatsapp/group-echo", quotaChat: "group" },
          (presenceCtx) =>
            sendToGroup(reply, { token, groupId, ...(presenceCtx ? { presenceCtx } : {}) })
        );
      } catch (e) {
        console.warn("group echo of approval failed:", e.message);
      }
    }
  }
  if (sent && isNightShareText(reply)) {
    try {
      const iso = nextLive?.startedAt
        ? jerusalemIso(new Date(nextLive.startedAt))
        : nightIsoFromText(reply);
      await pinAfterSend("night", sent, { iso }, {
        token,
        pins: normalizePins(row.config?.pins),
        meterCtx: { supabase, groupId: row.id },
        savePins: async (pins) => {
          // כותבים על config טרי דרך CAS כדי לא לדרוס botOn/sentReports
          await updateGroupCas(
            supabase,
            row.id,
            (fresh) => ({ config: { ...(fresh.config || {}), pins } }),
            { columns: "id, config, updated_at" }
          );
        },
      });
    } catch (e) {
      console.error(e.message); // הנעיצה היא בונוס — ההודעה כבר נשלחה
    }
  }

  return ok({ handled: cmds.length });
}
