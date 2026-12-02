import { getAdminSupabase } from "@/lib/supabaseAdmin";
import { updateGroupCas } from "@/lib/groupCas";
import { sendToGroup, sendImageToGroup } from "@/lib/whatsapp";
import { trackWaSend } from "@/lib/wa/healthServer";
import { dueReports, buildPeriodReport, isReportSent } from "@/lib/summary";
import { renderSummaryCardPng, summaryCardFileName } from "@/lib/summaryCardPng";
import { reportError } from "@/lib/monitor";
import {
  normalizePins,
  pinAfterSend,
  pinTypeForReportKind,
  extractSentMessageId,
} from "@/lib/waPins";
import { envValue } from "@/lib/env";
import { resolveEffectiveSlug } from "@/lib/groupSlug";
import { isQuotaBreakerOpen } from "@/lib/wa/breaker";
import { classifyWhapiSendFailure } from "@/lib/whapiErrors";

/** שליחת דוחות תקופתיים שמגיעים עכשיו (או force). */
export async function runPeriodReports({ force = null } = {}) {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jerusalem" }));
  const due = dueReports(now, force);
  if (!due.length) return { ok: true, due: [], results: [] };

  const supabase = getAdminSupabase();
  const slug = await resolveEffectiveSlug(supabase, envValue);
  const { data: row, error } = await supabase
    .from("groups")
    .select("id, data, config")
    .eq("slug", slug)
    .single();
  if (error || !row) return { ok: false, error: "no group" };

  /* מפסק מכסה (גל Whapi 1): מכסה מתה החודש — דילוג שקט, בלי ניסיון
     שליחה ובלי מייל. */
  if (isQuotaBreakerOpen(row.config)) {
    return { ok: true, due, skipped: "quota dead", results: [] };
  }

  /* הכרעת עדן 2.12 (תיקון חלקי להכרעת D1 מגל Whapi 2): דוחות התקופה
     פטורים משער botOn — סיכום התקופה יוצא פעם אחת בתחילת החודש גם
     כשהבוט כבוי (סיכום נובמבר 2026 לא נשלח ב־1.12 כי הבוט היה כבוי).
     תזכורות התשלום נשארות כפופות ל־botOn כמקודם, בלי שינוי. שער
     המפסק שלמעלה נשאר במלואו: במכסה מתה הדוחות מדלגים בשקט. */

  const groupId = process.env.WHAPI_GROUP_ID;
  const token = process.env.WHAPI_TOKEN;
  if (!groupId || !token) return { ok: false, error: "WHAPI missing" };

  const sent = { ...(row.config?.sentReports || {}) };
  let pins = normalizePins(row.config?.pins);
  const results = [];

  /* בדיקת מפסק חוזרת בתוך הלולאה (מעקב גל 1 #1): מפסק שנפתח באמצע
     הריצה עוצר את שאר השליחות. קריאת מסד בלבד, על config טרי. */
  const freshBreakerOpen = async () => {
    const { data: fresh } = await supabase
      .from("groups")
      .select("config")
      .eq("id", row.id)
      .single();
    return isQuotaBreakerOpen(fresh?.config);
  };

  for (const rep of due) {
    if (results.length && (await freshBreakerOpen().catch(() => false))) {
      results.push({ key: rep.key, skipped: "quota dead" });
      break;
    }
    /* גל 7 (7.2): הבדיקה דרך קורא החותמות הקנוני — מקבל גם חותמת
       בפורמט האפליקציה הישן כדי שלא יישלח דוח כפול במעבר; הכתיבה
       (sent[rep.key]) היא תמיד במפתח הקנוני. */
    if (!force && isReportSent(sent, rep)) {
      results.push({ key: rep.key, skipped: "already sent" });
      continue;
    }
    const text = buildPeriodReport(row.data, rep);
    if (!text) {
      results.push({ key: rep.key, skipped: "no sessions" });
      continue;
    }
    try {
      const out = await trackWaSend(
        { supabase, groupId: row.id, where: `reports/${rep.key}`, quotaChat: "group" },
        (presenceCtx) => sendToGroup(text, { token, groupId, ...(presenceCtx ? { presenceCtx } : {}) })
      );
      sent[rep.key] = true;
      // כרטיס תמונה מעוצב מצורף לסיכום חודשי ורבעוני
      let cardSent = false;
      /* כשל מכסה בכרטיס = המפסק נפתח באמצע הריצה (מעקב גל 1 #1):
         הנעיצה שאחריו מדלגת — היא עוד קריאת Whapi על ערוץ מת. */
      let cardQuotaFailed = false;
      if (rep.kind === "m" || rep.kind === "q") {
        try {
          const scope =
            rep.kind === "m"
              ? { kind: "month", y: rep.y, mo: rep.mo }
              : { kind: "quarter", y: rep.y, q: rep.q };
          const png = await renderSummaryCardPng(row.data, scope);
          if (png) {
            await trackWaSend(
              { supabase, groupId: row.id, where: `reports/card ${rep.key}`, quotaChat: "group" },
              (presenceCtx) =>
                sendImageToGroup(png, {
                  token,
                  groupId,
                  caption: rep.kind === "m" ? `🏆 כרטיס סיכום ${rep.mo}/${String(rep.y).slice(2)}` : `🏆 כרטיס סיכום רבעון ${rep.q}/${String(rep.y).slice(2)}`,
                  fileName: summaryCardFileName(scope),
                  ...(presenceCtx ? { presenceCtx } : {}),
                })
            );
            cardSent = true;
          }
        } catch (e) {
          if (classifyWhapiSendFailure(e?.message || String(e)).code !== "whapi_quota") {
            await reportError(e, `reports/card ${rep.key}`);
          } else {
            cardQuotaFailed = true;
          }
        }
      }
      const pinType = pinTypeForReportKind(rep.kind);
      let pinned = false;
      if (pinType && !cardQuotaFailed) {
        const pinRes = await pinAfterSend(pinType, out, { key: rep.key }, {
          token,
          pins,
          meterCtx: { supabase, groupId: row.id },
          savePins: async (next) => {
            pins = next;
          },
        });
        pinned = Boolean(pinRes?.ok);
      }
      results.push({
        key: rep.key,
        sent: true,
        cardSent,
        pinned,
        messageId: extractSentMessageId(out),
        preview: text.split("\n").slice(0, 3).join(" | "),
      });
    } catch (e) {
      /* כשל מכסה לא מדווח — מכוסה ב־botHealth, ב־diag ובמייל הפרק. */
      if (classifyWhapiSendFailure(e?.message || String(e)).code !== "whapi_quota") {
        await reportError(e, `reports/send ${rep.key}`);
      }
      results.push({ key: rep.key, error: e.message });
    }
  }

  /* כתיבת החותמות והנעיצות דרך CAS על config טרי (גל 3ב): חותמת שלא
     נחתה לא מדווחת כהצלחה — הדוח יישלח שוב בריצה הבאה, והכשל נרשם. */
  const stampRes = await updateGroupCas(
    supabase,
    row.id,
    (fresh) => ({
      config: {
        ...(fresh.config || {}),
        sentReports: { ...(fresh.config?.sentReports || {}), ...sent },
        pins,
      },
    }),
    { columns: "id, config, updated_at" }
  ).catch(() => null);
  if (!stampRes?.ok) {
    await reportError(new Error("period report stamps did not land"), "reports/stamps");
    return { ok: false, results, error: "stamp write failed" };
  }

  return { ok: true, results };
}
