/* ============================================================================
   גל Whapi 4 — רושם מד הבקשות הכולל (config.waRequests), צד שרת.

   עוטף את applyWaRequest הטהור (lib/wa/quota.js) בכתיבת CAS אחת על שורת
   הקבוצה. fail-open לחלוטין: מחזיר true/false, לעולם לא זורק — כשל מד
   לא חוסם ולא מפיל שום זרימה (נעיצה, health, שליחה).

   הקוראים:
   - נתיב /api/health — סופר את קריאות ה־Whapi שלו (kind: "health").
   - lib/waPins — סופר pin/unpin (kind: "pin") כשמועבר meterCtx.
   נוכחות ושליחות לא עוברות כאן: הן מתקפלות על כתיבות CAS קיימות
   (תביעת חותמת הנוכחות ב־send.js; ‏recordWaSend ב־healthServer.js),
   כדי לא להוסיף כתיבות מסד לנתיבים חמים.

   לקוח ה־supabase נטען דינמית רק כשלא הוזרק — כך מודולים שמייבאים את
   הרושם בעקיפין (waPins) לא גוררים את לקוח האדמין לגרף הסטטי שלהם.
   ============================================================================ */

import { updateGroupCas } from "@/lib/groupCas";
import { applyWaRequest } from "./quota.js";

/**
 * רושם בקשת Whapi אחת (או count) במד של הקבוצה.
 * @returns {Promise<boolean>} האם הכתיבה נחתה. כשל = false, בלי חריגה.
 */
export async function recordWaRequest({
  supabase = null,
  groupId = null,
  kind,
  count = 1,
  now = Date.now(),
} = {}) {
  try {
    if (!groupId || !kind) return false;
    const sb = supabase || (await import("@/lib/supabaseAdmin")).getAdminSupabase();
    const res = await updateGroupCas(
      sb,
      groupId,
      (fresh) => ({
        config: {
          ...(fresh?.config || {}),
          waRequests: applyWaRequest(fresh?.config?.waRequests, kind, { now, count }),
        },
      }),
      { columns: "id, config, updated_at", retries: 3 }
    );
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}
