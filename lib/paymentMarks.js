/* סימוני ביצוע (שולם/התקבל/קופה) וסימון דרך RPC — חולץ
   מ־lib/paymentTracking.js (פריט C2, מנה 5 — מיצוי־בלבד, אפס שינוי
   התנהגות). מיוצא הלאה מ־paymentTracking.js, כך שאף יבואן לא השתנה. */
import { paymentPlan, withFrozenPot } from "./paymentPlanCore";

export function actorName(by) {
  const name = typeof by === "string" ? by.trim() : "";
  return name || null;
}

function rememberConfirmation(confirmations, index, action, by, enabled) {
  const list = Array.isArray(confirmations) ? [...confirmations] : [];
  const name = actorName(by);
  if (enabled && name) {
    list.push({ index, action, by: name, at: new Date().toISOString() });
  }
  return list;
}

export function markTransfer(session, index, isPaid, by = null) {
  const { transfers, fingerprint, paid, received, confirmations, potPaid } = paymentPlan(session);
  if (!transfers[index]) return session;
  /* §7.5: גם העברה ידנית מסומנת/מבוטלת כמו כל העברה — ביטול סימון לא
     מוחק יותר את התשלום הידני מהתוכנית (התוכנית והביצוע נפרדים). */
  const next = {
    ...session,
    payments: {
      plan: fingerprint,
      paid: { ...paid, [index]: isPaid },
      received,
      ...(potPaid ? { potPaid: true } : {}),
      confirmations: rememberConfirmation(confirmations, index, "paid", by, isPaid),
    },
  };
  return withFrozenPot(session, next);
}

/** סימון «התקבל» אצל מי שאמור לקבל — אותו אובייקט payments, מפה נפרדת. */
export function markReceipt(session, index, isReceived, by = null) {
  const { transfers, fingerprint, paid, received, confirmations, potPaid } = paymentPlan(session);
  if (!transfers[index]) return session;
  /* §7.5: גם להעברה ידנית מותר סימון "התקבל" מפורש — היא כבר לא חסומה
     ולא מסומנת מעצמה; הסימון הוא פעולת הביצוע הנפרדת. */
  const next = {
    ...session,
    payments: {
      plan: fingerprint,
      paid,
      received: { ...received, [index]: isReceived },
      ...(potPaid ? { potPaid: true } : {}),
      confirmations: rememberConfirmation(confirmations, index, "received", by, isReceived),
    },
  };
  return withFrozenPot(session, next);
}

/**
 * סימון ההפקדה לקופת החיסכון (מנהל בלבד). ההעברה לקופה אינה חלק מרשימת
 * ההעברות הקנונית, ולכן הסימון חי בשדה נפרד (payments.potPaid) עם אירוע
 * אישור משלו (pot: true) — לא תלוי באינדקסים של העברות השחקנים.
 */
export function markPotPaid(session, isPaid, by = null) {
  const plan = paymentPlan(session);
  if (!plan.potTransfer) return session;
  const name = actorName(by);
  const confirmations =
    isPaid && name
      ? [
          ...plan.confirmations,
          { index: -1, pot: true, action: "paid", by: name, at: new Date().toISOString() },
        ]
      : plan.confirmations;
  const next = {
    ...session,
    payments: {
      plan: plan.fingerprint,
      paid: plan.paid,
      received: plan.received,
      ...(isPaid ? { potPaid: true } : {}),
      confirmations,
    },
  };
  return withFrozenPot(session, next);
}

/**
 * סימון «שולם» מצופה — דרך RPC (אין כתיבה ישירה ל־groups).
 * מחזיר את ה־data המעודכן או null אם נכשל.
 */
export async function markPaymentViaRpc(supabase, { slug, sessionId, fingerprint, index, paid, field = "paid", by = null }) {
  const { data, error } = await supabase.rpc("mark_group_payment", {
    p_slug: slug,
    p_session_id: sessionId,
    p_fingerprint: fingerprint,
    p_index: index,
    p_paid: paid,
    p_field: field === "received" ? "received" : "paid",
    p_by: actorName(by),
  });
  if (error) {
    console.error("mark_group_payment failed:", error.message);
    return null;
  }
  return data;
}
