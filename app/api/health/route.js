import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabaseAdmin";
import { envValue, hasEnv } from "@/lib/env";
import { authorizedAdmin } from "@/lib/cronAuth";
import { resolveEffectiveSlug } from "@/lib/groupSlug";
import { botHealthView } from "@/lib/wa/health.js";
import { waQuotaView, waRequestsView } from "@/lib/wa/quota.js";
import { recordWaRequest } from "@/lib/wa/requestMeter.js";

/* ============================================================================
   עמוד מצב מרוכז — מבט אחד על בריאות הבוט וההגדרות.

   נבנה כדי שלא נצטרך לאבחן ידנית שוב: קריאה אחת מחזירה אילו משתני סביבה
   קיימים, האם ערוץ ה-Whapi מחובר, לאיזו כתובת רשום ה-webhook, והאם הבוט
   דלוק ומתי נשלח כל דוח לאחרונה.

   שימוש:  GET /api/health?secret=<ADMIN_SECRET>
   (עד להשלמת רוטציית הסודות של גל 4ב מתקבל גם סוד ה־webhook — ראו
   authorizedAdmin ב־lib/cronAuth.js.)

   מוגן בסוד ולא דולף ערכים רגישים: הטוקן לא מוחזר, והסוד בכתובת ה-webhook
   מוסתר. מה שכן מוחזר הוא רק "קיים / לא קיים" ומצב תפעולי.
   ============================================================================ */

export const dynamic = "force-dynamic";

const WHAPI_BASE = "https://gate.whapi.cloud";

/* ============================================================================
   גל Whapi 4 — מטמון קצר לחלקי ה־Whapi של העמוד.

   עד הגל, כל פגיעה בעמוד ירתה 2 קריאות Whapi ‏(/health + ‏/settings) —
   אבחון ידני חוזר שרף מכסת בקשות. עכשיו התוצאות נשמרות בזיכרון המופע
   ל־5 דקות; ‏?live=1 עוקף את המטמון ומכריח קריאות טריות. חלקי המסד
   (botHealth/waQuota/waRequests מהשורה) נקראים טריים בכל פגיעה — רק
   חלקי ה־Whapi ממטמון, והתגובה מסמנת זאת במפורש (whapiCache.cached /
   cachedAt), כדי שקורא יידע שהנתון עלול להיות בן עד 5 דקות.
   חריג (מעקב B15): תוצאת שגיאה נשמרת רק ל־HEALTH_WHAPI_ERROR_CACHE_TTL_MS
   ‏(30 שניות) — שגיאה חולפת לא נדבקת ל־5 דקות.

   המטמון הוא פר־מופע serverless (משתנה מודול): מופע קר מתחיל ריק ויורה
   קריאות טריות. זה מקובל לעמוד אבחון ידני — הגג הוא עדיין 2 קריאות
   למופע ל־5 דקות במקום 2 לכל פגיעה. בפגיעת מטמון חסרה (או live) שתי
   הקריאות נספרות במד הבקשות (kind: "health") על שורת הקבוצה.
   ============================================================================ */
export const HEALTH_WHAPI_CACHE_TTL_MS = 5 * 60 * 1000;
/* מעקב גל 4 (B15): תוצאת שגיאה לא נדבקת ל־5 דקות שלמות. שגיאה חולפת של
   Whapi (ערוץ שירד לרגע, תקלת רשת) הייתה נשמרת במטמון כמו הצלחה, והעמוד
   הראה «down» עוד 5 דקות אחרי שהערוץ חזר. לשגיאות TTL קצר משמעותית —
   30 שניות — כדי שהאבחון הבא אחרי חצי דקה כבר יראה תמונה טריה, ועדיין
   לא כל פגיעה בעמוד יורה קריאות Whapi כשהערוץ באמת למטה. */
export const HEALTH_WHAPI_ERROR_CACHE_TTL_MS = 30 * 1000;
let whapiCache = null; // { at: number, ttlMs: number, whapi: object, webhooks: object|null }

/* האם סבב ה־Whapi הוא תוצאת שגיאה: בדיקת הבריאות לא החזירה ok, או
   קריאת ההגדרות נכשלה (webhooks.error). בלי טוקן שתי הבדיקות חוזרות
   כשגיאה — גם זה נחשב שגיאה למטמון הקצר. */
function whapiRoundIsError(whapi, webhooks) {
  return whapi?.ok !== true || Boolean(webhooks?.error);
}

function whapiCacheTtlFor(whapi, webhooks) {
  return whapiRoundIsError(whapi, webhooks)
    ? HEALTH_WHAPI_ERROR_CACHE_TTL_MS
    : HEALTH_WHAPI_CACHE_TTL_MS;
}

/** לטסטים בלבד — מאפס את מטמון ה־Whapi. */
export function resetHealthWhapiCacheForTests() {
  whapiCache = null;
}

/* מסתיר את ערך ה-secret שבתוך כתובת ה-webhook, שהעמוד לא ידליף אותו. */
function maskWebhookUrl(url) {
  if (typeof url !== "string") return url;
  return url.replace(/([?&]secret=)[^&]+/i, "$1***");
}

async function whapiHealth(token) {
  if (!token) return { ok: false, reason: "no WHAPI_TOKEN" };
  try {
    const res = await fetch(`${WHAPI_BASE}/health`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const j = await res.json().catch(() => ({}));
    return {
      ok: res.ok,
      httpStatus: res.status,
      status: j?.status?.text ?? null,
      connectedNumber: j?.user?.id ?? null,
      pushname: j?.user?.pushname ?? null,
      channelId: j?.channel_id ?? null,
      uptimeSec: j?.uptime ?? null,
    };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

async function whapiWebhooks(token) {
  if (!token) return null;
  try {
    const res = await fetch(`${WHAPI_BASE}/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const j = await res.json().catch(() => ({}));
    return {
      offlineMode: j?.offline_mode ?? null,
      webhooks: (j?.webhooks || []).map((w) => ({
        url: maskWebhookUrl(w.url),
        mode: w.mode,
        events: (w.events || []).map((e) => e.type),
      })),
    };
  } catch (e) {
    return { error: e.message };
  }
}

/* מחזיר { view, groupId }: ה־view הוא בדיוק מה שהתגובה חושפת תחת group
   (נקרא טרי מהמסד בכל פגיעה, גם בפגיעת מטמון); groupId משמש רק פנימית
   לספירת קריאות ה־health במד הבקשות, ולא נחשף בתגובה. */
async function groupState() {
  try {
    const supabase = getAdminSupabase();
    /* גל 6, פריט המשך: לא קוראים את KUPA_GROUP_SLUG גולמי — עוברים דרך
       הפותר כמו כל הצרכנים: ולידציית [a-z0-9-] במקור, ופתרון סיבוב
       (prevSlugs) גם כאן. slug חסר/לא־תקין = אותה תשובת «לא נמצא». */
    const slug = await resolveEffectiveSlug(supabase, envValue);
    if (!slug) return { view: { found: false, reason: "no KUPA_GROUP_SLUG" }, groupId: null };
    const { data, error } = await supabase
      .from("groups")
      .select("id, slug, config, data, live, updated_at")
      .eq("slug", slug)
      .single();
    if (error || !data) {
      return { view: { found: false, reason: error?.message || "not found" }, groupId: null };
    }
    const sessions = Array.isArray(data.data?.sessions) ? data.data.sessions.length : 0;
    return {
      groupId: data.id,
      view: {
        found: true,
        botOn: Boolean(data.config?.botOn),
        /* סטטוס ערוץ מהאירועים שנרשמו בפועל (config.botHealth) — משלים את
           בדיקת ה־Whapi החיה למעלה: גם אם הבדיקה החיה עברה, כאן רואים מתי
           נרשם כשל השליחה האחרון ומה הייתה השגיאה. */
        botHealth: botHealthView(data.config?.botHealth),
        /* מד מכסת Whapi (גל 5, פריט 5.6) — אותה תצוגה כמו במתג הבוט. */
        waQuota: waQuotaView(data.config?.waQuota),
        /* מד בקשות כולל (גל Whapi 4) — כל סוגי קריאות ה־Whapi מול תקציב
           ה־1,000 בקשות לחודש, כדי שהקיר ייראה במד לפני שמגיעים אליו. */
        waRequests: waRequestsView(data.config?.waRequests),
        gameActive: (data.live?.players?.length || 0) > 0,
        sessions,
        lastReports: data.config?.sentReports || {},
        updatedAt: data.updated_at,
      },
    };
  } catch (e) {
    return { view: { found: false, reason: e.message }, groupId: null };
  }
}

export async function GET(request) {
  if (!authorizedAdmin(request)) {
    // אבחון מינימלי גם כשהסוד שגוי — בלי לדלוף שום ערך
    return NextResponse.json(
      {
        error: "forbidden",
        env: {
          hasAdminSecret: hasEnv("ADMIN_SECRET"),
          hasWebhookSecret: hasEnv("WHATSAPP_WEBHOOK_SECRET"),
          hasWhapiToken: hasEnv("WHAPI_TOKEN"),
        },
      },
      { status: 403 }
    );
  }

  const token = envValue("WHAPI_TOKEN");
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jerusalem" }));

  /* חלקי ה־Whapi מהמטמון כשטריים; חלק הקבוצה תמיד טרי מהמסד. */
  const live = new URL(request.url).searchParams.get("live") === "1";
  const nowMs = Date.now();
  const cacheFresh =
    !live && whapiCache && nowMs - whapiCache.at < whapiCache.ttlMs;
  const whapiPromise = cacheFresh
    ? Promise.resolve([whapiCache.whapi, whapiCache.webhooks])
    : Promise.all([whapiHealth(token), whapiWebhooks(token)]);
  const [[whapi, webhooks], groupRes] = await Promise.all([whapiPromise, groupState()]);
  const group = groupRes.view;

  let whapiCacheInfo;
  if (cacheFresh) {
    whapiCacheInfo = {
      cached: true,
      cachedAt: new Date(whapiCache.at).toISOString(),
      ttlMs: whapiCache.ttlMs,
    };
  } else {
    const ttlMs = whapiCacheTtlFor(whapi, webhooks);
    whapiCache = { at: nowMs, ttlMs, whapi, webhooks };
    whapiCacheInfo = {
      cached: false,
      cachedAt: new Date(nowMs).toISOString(),
      ttlMs,
    };
    /* שתי הקריאות שיצאו עכשיו נספרות במד הבקשות. בלי טוקן לא יצאה אף
       קריאה (שתי הבדיקות חוזרות מוקדם) — לא סופרים. הספירה fail-open:
       recordWaRequest לעולם לא זורק, וכשל שלו לא משנה את התגובה. */
    if (token && groupRes.groupId) {
      await recordWaRequest({
        groupId: groupRes.groupId,
        kind: "health",
        count: 2,
        now: nowMs,
      });
    }
  }

  return NextResponse.json({
    ok: true,
    time: now.toISOString(),
    whapiCache: whapiCacheInfo,
    env: {
      hasWhapiToken: hasEnv("WHAPI_TOKEN"),
      hasWhapiGroupId: hasEnv("WHAPI_GROUP_ID"),
      hasWebhookSecret: hasEnv("WHATSAPP_WEBHOOK_SECRET"),
      hasAdminSecret: hasEnv("ADMIN_SECRET"),
      hasCronSecret: hasEnv("CRON_SECRET"),
      hasSupabaseKey: hasEnv("SUPABASE_SECRET_KEY"),
      hasKupaSlug: hasEnv("KUPA_GROUP_SLUG"),
      hasOwner: hasEnv("WHATSAPP_OWNER"),
      hasErrorAlert: hasEnv("ERROR_ALERT_WEBHOOK"),
      siteUrl: envValue("NEXT_PUBLIC_SITE_URL") || null,
    },
    whapi,
    webhooks,
    group,
  });
}
