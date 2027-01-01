import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getAdminSupabase } from "@/lib/supabaseAdmin";
import { pushToTargets } from "@/lib/push";
import { paymentPlan } from "@/lib/paymentTracking";
import { subscriptionPlayer } from "@/lib/notifications";
import { fmtMoney } from "@/lib/poker/format";
import { isSettlementApproved } from "@/lib/settlementApproval";
import { reportError } from "@/lib/monitor";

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

async function allSubs(supabase, groupId) {
  const { data } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth, name, player_name")
    .eq("group_id", groupId);
  return data || [];
}

async function subsForEmail(supabase, groupId, email) {
  if (!email) return [];
  const { data } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("group_id", groupId)
    .eq("email", email);
  return data || [];
}


/**
 * POST /api/notify-transfers
 * body: { slug, sessionId, action: "settlement" | "paid",
 *         transferIndex?, payerName?, amount?, payeeName? }
 *
 * - settlement: שולח לכל שחקן פוש אישי רק על העברות שעליו לבצע (כלל 7),
 *   ורק אחרי אישור הצפייה של כלל 3. בלי סכומים אף פעם (הכרעת עדן
 *   1.1.2027 — בהתראות לשחקנים לא מופיעים סכומים כלל; אישור הסכומים
 *   של כלל 3 חל על תצוגת החלוקה, לא על התראות)
 * - paid: שחקן אישר תשלום — מתריע למנהל (המשתמש המחובר), עם הסכום
 *   (התראת מנהל — לא חלק מהכרעת בלי־הסכומים לשחקנים)
 */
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
  const action = String(body.action || "").trim();
  if (!slug || !sessionId || !["settlement", "paid"].includes(action)) {
    return NextResponse.json({ error: "missing" }, { status: 400 });
  }

  const supabase = getAdminSupabase();
  const { data: row, error } = await supabase
    .from("groups")
    .select("id, data, slug")
    .eq("slug", slug)
    .single();
  if (error || !row) return NextResponse.json({ error: "no group" }, { status: 404 });

  const session = (row.data?.sessions || []).find((s) => s?.id === sessionId);
  if (!session) return NextResponse.json({ error: "no session" }, { status: 404 });

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://kupa-poker.vercel.app";
  const url = `${siteUrl}/g/${slug}`;

  try {
    if (action === "settlement") {
      /* שער כלל 3 (25.11.2026): לפני אישור צפייה של המנהל לא יוצא שום
         פוש חלוקה לשחקנים. (אישור הסכומים הנפרד לא שער כאן יותר —
         הכרעת עדן 1.1.2027: פוש לשחקן בלי סכום תמיד.) */
      if (!isSettlementApproved(session)) {
        return NextResponse.json({ ok: true, sent: 0, skipped: "not approved" });
      }
      const plan = paymentPlan(session);
      /* חלוקה ידנית שבורה (manualError פעיל): התוכנית המוגשת היא
         תוכנית־רפאים מחושבת־מחדש, לא החלוקה שהמנהל שמר — לא שולחים
         ממנה הוראות תשלום לשחקנים. המנהל מקבל שגיאה ברורה ומתקן
         בעורך החלוקה (ממצא ציד־באגים 1). */
      if (plan.manualError) {
        return NextResponse.json(
          {
            error:
              "החלוקה הידנית של הערב לא נטענה — לא נשלחו התראות לשחקנים. תקנו בעורך החלוקה ונסו שוב.",
          },
          { status: 409 }
        );
      }
      // העברות פנימיות לקופה/לעודף לא נחשפות לשחקנים — הקופה פרטית למנהל.
      const open = plan.transfers.filter(
        (t, i) => !t.pot && !t.residual && !plan.paid[i] && !plan.received[i]
      );
      if (!open.length) return NextResponse.json({ ok: true, sent: 0, skipped: "all paid" });

      /* כלל 7 המתוקן (25.11.2026) + הכרעת עדן 1.1.2027: שחקן מותרע רק
         על העברות שעליו לבצע בעצמו — לא על כסף שמגיע אליו — ותמיד
         בלי הסכום. */
      const perPlayer = new Map();
      for (const t of open) {
        const idx = plan.transfers.indexOf(t);
        if (!perPlayer.has(t.from)) perPlayer.set(t.from, { pay: [] });
        perPlayer.get(t.from).pay.push({ to: t.to, amount: t.amount, index: idx });
      }

      let sent = 0;
      // אבטחה: לא סומכים על player_name שהקליינט קבע — מזהים שחקן דרך החשבון
      const subs = await allSubs(supabase, row.id);
      const subsByPlayer = new Map();
      for (const s of subs) {
        const player = subscriptionPlayer(row.data, s);
        if (!player) continue;
        if (!subsByPlayer.has(player)) subsByPlayer.set(player, []);
        subsByPlayer.get(player).push(s);
      }
      for (const [name, { pay }] of perPlayer) {
        const playerSubs = subsByPlayer.get(name);
        if (!playerSubs?.length) continue;
        const lines = pay.map((p) => `יש לך העברה ל־${p.to}`);
        const res = await pushToTargets(playerSubs, {
          title: "🃏 החלוקה מוכנה — קופה פוקר",
          body: lines.join("\n"),
          url,
          tag: `settle-${sessionId}`,
        });
        sent += res.sent || 0;
      }
      return NextResponse.json({ ok: true, sent, players: perPlayer.size });
    }

    // action === "paid" — שחקן אישר תשלום, מתריעים למנהל
    const payerName = String(body.payerName || "").trim();
    const payeeName = String(body.payeeName || "").trim();
    const amount = Number(body.amount) || 0;
    if (!payerName) return NextResponse.json({ error: "missing payer" }, { status: 400 });

    /* גל 3ב (ממצא 10): לא סומכים על דיווח הלקוח — ההתראה יוצאת רק אם
       סימון ה"שולם" של ההעברה הזו באמת שמור במסד, בתוכנית כפי שהשרת
       מחשב אותה מהערב השמור (אותו paymentPlan של צד הלקוח). סימון
       שנכשל ב־RPC או עוד לא נחת — אין התראה. */
    const plan = paymentPlan(session);
    const transferIndex = Number(body.transferIndex);
    const transfer =
      Number.isInteger(transferIndex) && transferIndex >= 0
        ? plan.transfers[transferIndex]
        : null;
    if (!transfer || !plan.paid[transferIndex]) {
      return NextResponse.json({ ok: true, sent: 0, skipped: "not marked" });
    }
    if (amount && Math.round(Math.abs(Number(transfer.amount) || 0)) !== Math.round(Math.abs(amount))) {
      return NextResponse.json({ ok: true, sent: 0, skipped: "amount mismatch" });
    }

    const adminSubs = await subsForEmail(supabase, row.id, user.email);
    if (!adminSubs.length) {
      return NextResponse.json({ ok: true, sent: 0, skipped: "admin not subscribed" });
    }
    const res = await pushToTargets(adminSubs, {
      title: "💰 אישור תשלום — קופה פוקר",
      body: `${payerName} אישר תשלום של ${fmtMoney(amount)}${payeeName ? ` ל־${payeeName}` : ""}`,
      url,
      tag: `paid-${sessionId}-${body.transferIndex ?? "x"}`,
    });
    return NextResponse.json({ ok: true, sent: res.sent || 0 });
  } catch (e) {
    await reportError(e, "notify-transfers");
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
