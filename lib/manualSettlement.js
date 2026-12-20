import { settle, roundedNets, isCashOnly, transferVerb, canonName, distribute5, roundNetTo5Mode, floor5, ceil5 } from "./settlement";

/** מועדפים בעיגול החמישיות (עדן גיל / אורן גיל) — כמו במנוע האוטומטי. */
const isPrivName = (name) =>
  canonName(String(name || "")) === "עדן גיל" || canonName(String(name || "")) === "אורן גיל";

/**
 * עיגול יתרות (שם → נטו) לחמישיות לפי כלל המנוע; כיור הקופה לא מעוגל כאן.
 * roundingDirs (הכרעת עדן 6.12.2026): מפה שם → "up"|"down" על סכום
 * ההעברה בפועל — גוברת על האוטומטי לאותו שחקן, בדיוק כמו במנוע
 * האוטומטי (roundNetTo5Mode ב־settlement). בלי מפה — זהה לקודם.
 */
export function roundBalancesTo5(balances, potSinkName = "", roundingDirs = null) {
  const dirOf = new Map();
  for (const [n, d] of Object.entries(roundingDirs || {})) {
    if (d === "up" || d === "down") dirOf.set(canonName(String(n || "")), d);
  }
  const out = {};
  for (const [name, net] of Object.entries(balances || {})) {
    out[name] =
      name === potSinkName
        ? net
        : roundNetTo5Mode(
            Math.round(+net || 0),
            dirOf.get(canonName(String(name || ""))) || "auto",
            isPrivName(name)
          );
  }
  return out;
}

/** שמות הכיורים הפנימיים בהעברות (לא מוצגים בקבוצה — פרטי למנהל).
 * כיור השאריות נקרא «עדן» במפורש (הכרעת עדן 20.12.2026; עד אז "עודף ערב").
 * שינוי שם בלבד — שום סכום, ניתוב או סינון לא תלוי בערך המחרוזת עצמו. */
export const POT_SINK_NAME = "קופת חיסכון";
export const RESIDUAL_SINK_NAME = "עדן";
import { buildSettlement } from "./report.js";
import { CPS } from "./report.js";

const r0 = (v) => Math.round(+v || 0);

/** יתרות פתיחה אחרי עיגול ופיזור חוסר — כמו בחלוקה הרגילה. */
export function openingBalances(players, cps = CPS, opts = {}) {
  const { nets, shortfall, surplus } = settle(players, cps, opts);
  const balances = {};
  for (const row of nets) balances[row.name] = r0(row.net);
  return { balances, shortfall, surplus };
}

export function debtorsOf(balances) {
  return Object.entries(balances || {})
    .filter(([, net]) => net < 0)
    .map(([name, net]) => ({ name, owe: -net }))
    .sort((a, b) => b.owe - a.owe || a.name.localeCompare(b.name, "he"));
}

export function creditorsOf(balances) {
  return Object.entries(balances || {})
    .filter(([, net]) => net > 0)
    .map(([name, net]) => ({ name, due: net }))
    .sort((a, b) => b.due - a.due || a.name.localeCompare(b.name, "he"));
}

/**
 * רושם העברה ידנית: חייב → זוכה.
 * מחזיר יתרות חדשות או זורק אם הסכום לא חוקי.
 */
export function applyManualPayment(balances, { from, to, amount, fromSplit }) {
  if (!Number.isFinite(+amount) || +amount <= 0 || !Number.isInteger(+amount)) throw new Error("הסכום חייב להיות מספר שלם וחיובי.");
  if (!from || !to || from === to) throw new Error("בחר משלם ומקבל שונים.");
  const amt = r0(amount);
  if (amt <= 0) throw new Error("סכום חייב להיות חיובי.");
  const next = { ...balances };
  const toNet = r0(next[to]);
  const due = toNet > 0 ? toNet : 0;
  if (due <= 0) throw new Error(`${to} לא אמור לקבל יותר.`);
  if (fromSplit && typeof fromSplit === "object") {
    // תשלום זוגי ידני: הפיצול מפורש (שם → סכום) ומסוכם לסכום ההעברה.
    let total = 0;
    for (const [name, part] of Object.entries(fromSplit)) {
      if (!Number.isInteger(+part) || +part < 0) throw new Error("פיצול לא תקין.");
      if (!(name in next)) throw new Error(`שחקן לא מוכר בפיצול: ${name}.`);
      const p = r0(part);
      const owe = r0(next[name]) < 0 ? -r0(next[name]) : 0;
      if (owe <= 0) throw new Error(`${name} לא חייב יותר.`);
      if (p > owe) throw new Error(`הסכום גדול מהחוב של ${name} (${owe}₪).`);
      total += p;
    }
    if (total !== amt) throw new Error("סכום הפיצול לא תואם לסכום ההעברה.");
    if (amt > due) throw new Error(`הסכום גדול ממה שמגיע ל${to} (${due}₪).`);
    for (const [name, part] of Object.entries(fromSplit)) next[name] = r0(next[name]) + r0(part);
    next[to] = toNet - amt;
    return next;
  }
  const fromNet = r0(next[from]);
  const owe = fromNet < 0 ? -fromNet : 0;
  if (owe <= 0) throw new Error(`${from} לא חייב יותר.`);
  if (amt > owe) throw new Error(`הסכום גדול מהחוב של ${from} (${owe}₪).`);
  if (amt > due) throw new Error(`הסכום גדול ממה שמגיע ל${to} (${due}₪).`);
  next[from] = fromNet + amt;
  next[to] = toNet - amt;
  return next;
}

/** הופך יתרות לשחקנים סינתטיים ומריץ שוב את אלגוריתם החלוקה. */
export function settleFromBalances(balances, cps = CPS, opts = {}) {
  const players = Object.entries(balances || {}).map(([name, net]) => {
    const n = r0(net);
    if (n >= 0) return { name, buyin: 0, cashout: String(n * cps) };
    return { name, buyin: -n, cashout: "0" };
  });
  return settle(players, cps, opts);
}

/**
 * ניתוב הקופה דרך עדן (הכרעת עדן, 25.10): הקופה היא חובת הפקדה של עדן —
 * כשהוא חייב, תשלומיו יוצאים קודם לקופה ורק השאר לזוכים (למשל הפסד
 * 530 = 437 לזוכים + 93 לקופה). הפעולה מחליפה מקורות בין העברות בלי
 * לשנות שום סכום כולל: לכל שחקן אותו סך יוצא/נכנס, וכל זוכה מקבל אותו
 * סכום — רק ה"מי שילם לקופה" משתנה. כשעדן זוכה אין ניתוב: חלקו בקופה
 * הוא חלקו היחסי בקיצוץ המימון, כמו כל זוכה.
 * העברות ידניות/זוגיות לא מנותבות מחדש. גם העברת זוג (pair) מוגנת: זוגות
 * נסגרים קודם (כלל עדן) — הניתוב מחליף רק העברות רגילות של עדן, כדי
 * שהכיסוי מול בת הזוג לא ייפצל (ערב 24.10: בלי ההגנה עדן→אורן ירד מ־307
 * ל־237 וקובי שילם לאורן 70 במקומו).
 */
export function routePotThroughEden(transfers, edenName, sinkName, opts = {}) {
  const isEden = (n) => canonName(String(n || "")) === canonName(edenName);
  // נרמול: כל העברה לכיור מסומנת pot כבר בכניסה (אחידות למיזוג השורות)
  const out = (transfers || []).map((t) =>
    t.to === sinkName && !t.manual && !t.pot ? { ...t, pot: true } : { ...t }
  );
  let edenPotBurden = 0;
  const sinkIn = () =>
    out.filter((t) => t.to === sinkName && !t.manual).reduce((s, t) => s + t.amount, 0);
  let need = sinkIn();
  if (need <= 0) return { transfers: out, edenPotBurden };

  const addOrMerge = (from, to, amount, flags = {}) => {
    if (amount <= 0) return;
    const ex = out.find(
      (t) => t.from === from && t.to === to && !t.manual && !t.joint && !!t.pot === !!flags.pot && !!t.residual === !!flags.residual
    );
    if (ex) ex.amount += amount;
    else out.push({ from, to, amount, ...flags });
  };

  /* פיצול יחסי של סכום החלפה מתוך fromSplit של העברה זוגית (שער 0.1):
     החלק שכל בן זוג נושא בהעברה המחליפה זהה לחלקו היחסי בהעברה המקורית,
     עם חלוקת שאריות בשיטת השארית־הגדולה — כך שסכום החלקים הוא בדיוק
     סכום ההחלפה, ואף חלק לא חורג מהחלק המקורי של בעליו (תקרת חיוב הזוג).
     במצב splitUnit5 (מסלול הקופה האוטומטי בלבד, שלב 2 של 19.11) הפיצול
     הוא ביחידות־5 בשארית־גדולה (distribute5) עם אותן תקרות בדיוק. */
  const splitSwapPart = (fromSplit, swap, total) => {
    const names = Object.keys(fromSplit);
    if (opts.splitUnit5) {
      const partsArr = distribute5(
        swap,
        names.map((n) => fromSplit[n]),
        names.map((n) => fromSplit[n])
      );
      const parts5 = {};
      names.forEach((n, i) => {
        parts5[n] = partsArr[i];
      });
      return parts5;
    }
    const parts = {};
    const rems = [];
    let assigned = 0;
    for (const n of names) {
      const exact = total > 0 ? (fromSplit[n] * swap) / total : 0;
      const base = Math.max(0, Math.min(fromSplit[n], Math.floor(exact)));
      parts[n] = base;
      assigned += base;
      rems.push({ n, rem: exact - Math.floor(exact) });
    }
    rems.sort((x, y) => y.rem - x.rem);
    let left = swap - assigned;
    while (left > 0) {
      let progressed = false;
      for (const { n } of rems) {
        if (left <= 0) break;
        if (parts[n] < fromSplit[n]) {
          parts[n] += 1;
          left -= 1;
          progressed = true;
        }
      }
      if (!progressed) break;
    }
    return parts;
  };

  /* ההעברה המחליפה של החלפת־קופה מהעברה זוגית: נשארת העברה זוגית עם
     fromSplit משלה (החלק שהוחלף), ומתמזגת עם מחליפות זהות קודמות — כך
     שהאינווריאנט amount ≡ ΣfromSplit נשמר בכל העברה, והמקורית לא מאבדת
     סכום בלי שהתחליפה נושאת אותו במלואו (שער 0.1: "העברת־הרפאים"). */
  const addJointReplacement = (source, to, swap, part) => {
    const ex = out.find(
      (t) => t.from === source.from && t.to === to && t.joint && t.fromSplit && !t.manual
    );
    if (ex) {
      ex.amount += swap;
      for (const [n, v] of Object.entries(part)) ex.fromSplit[n] = (ex.fromSplit[n] || 0) + v;
    } else {
      out.push({ from: source.from, to, amount: swap, joint: true, fromSplit: { ...part } });
    }
  };

  // מקרה א: עדן חייב — תשלומיו לקופה קודם
  for (const st of out.filter((t) => t.to === sinkName && !t.manual && !isEden(t.from))) {
    if (need <= 0) break;
    let a = Math.min(st.amount, need);
    while (a > 0) {
      const et = out.find(
        (t) => isEden(t.from) && t.to !== sinkName && !t.manual && !t.joint && !t.pair && t.amount > 0
      );
      if (!et) break;
      const swap = Math.min(a, et.amount);
      et.amount -= swap;
      a -= swap;
      need -= swap;
      edenPotBurden += swap;
      addOrMerge(edenName, sinkName, swap, { pot: true });
      if (st.joint && st.fromSplit) {
        /* העברה זוגית: מקטינים גם את ה־fromSplit באותו חלק יחסי, והמחליפה
           לזוכה יוצאת כהעברה זוגית עם הפיצול שלה — אחרת הסכום קטן אבל
           הפיצול נשאר מלא, והתוכנית מפרה את amount ≡ ΣfromSplit
           (שער 0.1: הוולידטור צעק "משולם 500 מול מתקבל 400"). */
        const part = splitSwapPart(st.fromSplit, swap, st.amount);
        const nextSplit = {};
        for (const [n, v] of Object.entries(st.fromSplit)) nextSplit[n] = v - (part[n] || 0);
        st.fromSplit = nextSplit;
        st.amount -= swap;
        addJointReplacement(st, et.to, swap, part);
      } else {
        st.amount -= swap;
        addOrMerge(st.from, et.to, swap, {});
      }
    }
  }
  // מיזוג שורות זהות (אותו משלם/מקבל/דגלים) שההתאמה פיצלה לכמה צעדים
  const merged = [];
  for (const t of out) {
    if (t.amount <= 0) continue;
    if (!t.manual && !t.joint && !t.fromSplit) {
      const key = `${t.from}\0${t.to}\0${t.pot ? 1 : 0}\0${t.residual ? 1 : 0}\0${t.pair ? 1 : 0}`;
      const ex = merged.find((m) => m._key === key);
      if (ex) {
        ex.amount += t.amount;
        continue;
      }
      merged.push({ ...t, _key: key });
    } else {
      merged.push({ ...t });
    }
  }
  for (const m of merged) delete m._key;
  return { transfers: merged, edenPotBurden };
}

/**
 * יתרות פתיחה לערב קופה (מודל 25.10): נטו גולמי של השחקנים + כיור הקופה
 * כזוכה נוסף. בלי חלוקת חוסר אוטומטית — החלוקה נעשית בשכבת החלוקה עצמה.
 * shortfall כאן = חוסר המימון הכולל (תביעות זוכים + קופה − חובות).
 */
export function openingBalancesWithPot(players, cps = CPS, potAmount = 0, potSinkName = "") {
  const nets = roundedNets(players, cps);
  const balances = Object.fromEntries(nets.map((r) => [r.name, r.net]));
  const rawTotal = nets.reduce((s, r) => s + r.net, 0);
  if (potSinkName && potAmount > 0) balances[potSinkName] = potAmount;
  return {
    balances,
    shortfall: Math.max(0, rawTotal + (potAmount || 0)),
    surplus: Math.max(0, -(rawTotal + (potAmount || 0))),
  };
}

/**
 * הערכים החיים של מפת חוסר מול יתרות נתונות: רק שחקן קיים שאינו חייב
 * ואינו השם המוגן (כיור הקופה). ערך על חייב, על הכיור או על שם לא
 * קיים הוא מת לחלוטין — מסונן כאן, בנקודת הצריכה האחת, כך שמפה
 * שכולה ערכים מתים שקולה למפה ריקה בכל מסלול (כולל אי־הפעלת
 * מסלול־המפה אצל הקוראים). שחקן ביתרה 0 אינו חייב — ערכו נשמר אך
 * חותך 0 בפועל (אין לו זכאות לקצץ). מחזיר מפה חדשה (שם → סכום חיובי).
 */
export function liveShortfallMap(balances, shortfallMap, protectName = "") {
  const out = {};
  for (const [name, amtRaw] of Object.entries(shortfallMap || {})) {
    if (name === protectName) continue;
    /* רק מפתח עצמי — לא `in` (שרשרת ה־prototype): אותה משפחת באג
       שתיקון QA סגר ב־liveBonuses; כאן שער ה־>= 0 ממילא סינן שמות־
       רפאים, וההחלפה זהה־התנהגות לכל שם אמיתי. */
    if (!Object.prototype.hasOwnProperty.call(balances || {}, name)) continue;
    const amt = Math.round(+amtRaw || 0);
    if (amt > 0 && balances[name] >= 0) out[name] = amt;
  }
  return out;
}

/**
 * היסט־החייבים של מפה: סכום הערכים שעל חייבים בפועל, כשכל ערך חסום
 * בגודל החוב של אותו חייב — ערך־חייב מעבר לחובו הוא פנטום: הקלה על
 * חוב לעולם לא יכולה לעלות על החוב עצמו (אותו חסם ש־applyManualShortfall
 * מחיל במסלול הלגאסי). בלי החסם, ערך מנופח (100000 על חוב של 10) היה
 * מרים את תקרת ערב־העודף עד מלוא העודף וחותר זוכים בשקט (חוסם QA,
 * סבב שני). משמש אך ורק כחלק מתקרת החיתוך בערב־עודף (ראו
 * shortfallCapForFrame) — לעולם לא בערב עם חוסר מימון.
 */
export function shortfallDebtorOffset(balances, shortfallMap, protectName = "") {
  let sum = 0;
  for (const [name, amtRaw] of Object.entries(shortfallMap || {})) {
    if (name === protectName) continue;
    const bal = (balances || {})[name];
    if (bal < 0) sum += Math.min(Math.round(+amtRaw || 0), -bal);
  }
  return sum;
}

/**
 * תקרת החיתוך של מפת חוסר במסלול הקופה — פונקציה אחת לשלוש נקודות
 * הצריכה (resolver, נתיב הכתיבה, עורך). ההכרעה (סבב חוסם QA 3, אחרי
 * קריאת־עומק של כל הצרכנים והפיקסצ׳רים הנעולים):
 *
 * - ערב עם חוסר מימון (shortfall > 0): התקרה היא ceil5 של החוסר
 *   במסגרת הרשום בלבד. ערך על חייב הוא מת לחלוטין — liveShortfallMap
 *   מסנן אותו, הוא לעולם לא מקל על החייב, ולכן גם לא מגדיל את התקרה.
 *   ההיסט הבלתי־מוגבל שהיה כאן ניפח את התקרה בכל מפה שמורה שנשאה
 *   ערך־חייב, ואפשר חיתוך־יתר מהזוכים שזרם לעדן בשקט בלי שום דגל
 *   (הרפרודוקציה של ה־QA: חוסר 100 עם מפה {זוכה: 200, חייב: 100}
 *   חתך 200 מהזוכה במקום 100; עם חייב 100000 — אותו אפקט).
 *
 * - ערב־עודף (shortfall = 0, surplus > 0): אין חוסר לממן, ומפה שמורה
 *   דו־צדדית מעידן טרום־המודל היא רשומת חלוקה־מחדש היסטורית — הזוכים
 *   סופגים, והספיגה נבלעת בעודף הערב (ערב 10.10.2026 האמיתי, נעול
 *   ב־test/manualShortfall.test.js: {דן: 5, אופיר: 5, עדן: 7, אורן: 3}
 *   על עודף 70). שם — ורק שם — צד־החייבים של אותה מפה מרים את התקרה,
 *   וגם אז לא מעבר לעודף עצמו: התקרה = min(היסט־החייבים, העודף).
 *   מפה חד־צדדית בערב־עודף לא חותכת כלום (אין חוסר לשייך; בורר
 *   השיוך בעורך כלל לא מוצג בלי חוסר).
 *
 * המסלול הדו־צדדי (לגאסי) אינו צורך תקרה כלל — applyManualShortfall
 * מחיל את המפה ישירות, בלי applyShortfallMap — והתנהגותו לא שונתה.
 */
export function shortfallCapForFrame(frame, shortfallMap, protectName = "") {
  const s = +(frame?.shortfall ?? 0);
  if (Number.isFinite(s) && s > 0) return ceil5(s);
  const surplus = +(frame?.surplus ?? 0);
  if (!Number.isFinite(surplus) || surplus <= 0 || !shortfallMap) return 0;
  return Math.min(shortfallDebtorOffset(frame?.balances, shortfallMap, protectName), surplus);
}

/**
 * מחיל מפת חוסר ידנית על יתרות פתיחה: זוכה מקבל פחות (עד 0). שם מוגן
 * (כיור הקופה) לא נחתך לעולם; שמות לא מוכרים מדולגים. מחזיר אובייקט חדש.
 *
 * תקרת החיתוך הכולל (תיקון QA): סך החיתוך האפקטיבי מהמפה לעולם לא
 * עולה על החיתוך הנדרש לאיזון היתרות — ceil5 של החוסר (בעולם המעוגל
 * המנוע חותך ceil5 שלו). שיוך עודף מעבר לכך פשוט לא נחתך (כמו שיוך
 * מדויק): בלעדיו, שיוך של 200 על חוסר 100 היה מוחק 100₪ מהגבייה
 * בשקט, כי היתרות המקוצצות מדי היו מוזנות למנוע כהתחייבויות קטנות
 * יותר. החיתוך של כל זוכה נחתם גם בזכאותו שלו (עד 0), כמקודם.
 * מסגרת התקרה: המפה נכתבת מול הקופה הרשומה, אבל היתרות כאן עלולות
 * להיות מוזנות בהפקדה בפועל (ענף המפה ב־resolver) — לכן הקורא שמכיר
 * את מסגרת הרשום מעביר capAmount מפורש (ceil5 של החוסר מול הרשום —
 * shortfallCapForFrame); בלעדיו אין תקרה כלל.
 */
export function applyShortfallMap(balances, shortfallMap, protectName = "", capAmount = null) {
  const out = { ...(balances || {}) };
  const live = liveShortfallMap(out, shortfallMap, protectName);
  /* בלי תקרה מפורשת מהקורא — אין תקרה (ההתנהגות הוותיקה); ה־resolver
     ונתיב הכתיבה תמיד מעבירים את התקרה במסגרת הרשום. */
  let capLeft = capAmount != null ? Math.max(0, +capAmount || 0) : Infinity;
  for (const [name, amt] of Object.entries(live)) {
    if (capLeft <= 0) break;
    const cut = Math.min(amt, out[name], capLeft);
    if (cut > 0) {
      out[name] = Math.max(0, out[name] - cut);
      capLeft -= cut;
    }
  }
  return out;
}

/**
 * מפת חוסר ידנית במסלול בלי־קופה (אין כיור): דו־צדדית — זוכה מקבל פחות
 * וחייב משלם פחות, כל אחד עד אפס. מימוש אחד ל־resolver ולעורך החלוקה,
 * כדי שתקרות העורך יחושבו מול אותן יתרות שה־resolver מחיל בפועל —
 * אחרת העורך מאשר תשלום שה־resolver זורק אחר כך (ממצא ביקורת 3).
 */
export function applyManualShortfall(balances, shortfallMap) {
  const out = { ...(balances || {}) };
  for (const [name, amtRaw] of Object.entries(shortfallMap || {})) {
    if (!(name in out)) continue;
    const amt = Math.round(+amtRaw || 0);
    if (amt <= 0) continue;
    if (out[name] > 0) out[name] = Math.max(0, out[name] - amt);
    else if (out[name] < 0) out[name] = Math.min(0, out[name] + amt);
  }
  return out;
}

/**
 * יתרות פתיחה לעורך החלוקה בערב קופה — הזכאויות נטו, אחרי חלוקת החוסר:
 * מפת חוסר ידנית אם ניתנה (ערב שמור), אחרת החלוקה האוטומטית של settle לפי
 * העדפת הזוכים (הכיור מוגן אחרון, כמו ב־resolver). בלי זה העורך אוכף את
 * תקרות ההעברה (maxPayable/applyManualPayment) מול הברוטו, ומאפשר לרשום
 * העברה מעבר לזכאות נטו — שה־resolver אחר כך זורק בשקט (ערב 24.10).
 */
export function editorBalancesWithPot(players, cps, potAmount, potSinkName, opts = {}) {
  const rawShortfallMap = opts.shortfallMap;
  const rawHasMap = Boolean(rawShortfallMap && Object.keys(rawShortfallMap).length);
  /* בסיס החלוקה הוא תביעת הקופה כפי שהוזנה — חוץ ממסלול החמישיות בלי
     מפה (הכרעת עדן 6.12.2026, איחוד §8): שם ההזנה היא הרשום המלא
     (למשל 82.5), אבל הרגל הממומנת במנוע היא floor5 שלו, ולכן גם בסיס
     יתרות העורך הוא floor5 — אחרת יתרת הכיור הייתה מתעגלת ל־83
     (roundedNets) ותקרות העורך היו עומדות מול התחייבות שלא קיימת
     בתוכנית, וחלוקת החוסר הייתה נספרת מול סכום שהמנוע לא מחלק.
     השבר (רשום − floor5) לא מתווסף כאן לאף אחד — הוא נוצר פעם אחת
     בלבד, כעודף שיורי במנוע (settleWithPot). עם מפה שמורה ההזנה היא
     ההפקדה בפועל כמות שהיא, ובמסלול בלי unit5 (לגאסי) החוזה הישן
     נשמר בדיוק. */
  let grossFeed =
    opts.unit5 && !rawHasMap
      ? floor5(Math.max(0, +potAmount || 0))
      : Math.max(0, +potAmount || 0);
  let gross = openingBalancesWithPot(players, cps, grossFeed, potSinkName);
  /* סינון ערכים מתים (תיקון QA): המפה האפקטיבית היא רק ערכים על זוכים
     בפועל. מפה שכולה מתה שקולה למפה ריקה — כולל חזרה להזנת floor5
     במסלול החמישיות ולחלוקה האוטומטית למטה, בלי שום הפעלת מסלול־מפה. */
  const shortfallMap = liveShortfallMap(gross.balances, rawShortfallMap, potSinkName);
  const hasMap = Object.keys(shortfallMap).length > 0;
  if (rawHasMap && !hasMap && opts.unit5) {
    grossFeed = floor5(Math.max(0, +potAmount || 0));
    gross = openingBalancesWithPot(players, cps, grossFeed, potSinkName);
  }
  let balances;
  if (hasMap) {
    balances = applyShortfallMap(gross.balances, shortfallMap, potSinkName, opts.shortfallCapAmount ?? null);
  } else {
    const dist = settleFromBalances(gross.balances, cps, {
      preferCreditors: [potSinkName, ...(opts.preferCreditors || [])],
    });
    balances = Object.fromEntries((dist.nets || []).map((n) => [n.name, n.net]));
  }
  /* מנוע החמישיות המאוחד (25.11): במסלול הקופה, גם יתרות העורך מעוגלות
     לחמישיות — כדי שתקרות העורך (maxPayable/applyManualPayment) יעמדו מול
     אותן התחייבויות שה־resolver מחיל בפועל, לא מול הברוטו. כיווני
     עיגול אישיים (opts.roundingDirs, 6.12.2026) עוברים לאותו עיגול. */
  if (opts.unit5) balances = roundBalancesTo5(balances, potSinkName, opts.roundingDirs);
  return { balances, shortfall: gross.shortfall, surplus: gross.surplus };
}

/**
 * בונה טקסט חלוקה: קודם העברות שסומנו ידנית, אחר כך מה שנשאר מהאלגוריתם.
 * שורות כיור (קופת חיסכון / עדן) מסוננות תמיד — גם מהחלק הידני:
 * הטקסט הוא טקסט חלוקה לקבוצה/תצוגה, והקופה והעודף הם נתוני מנהל
 * בלבד (כמו בכל שאר נתיבי הטקסט).
 */
export function buildManualSettlementText({
  manualPayments = [],
  remaining,
  now = Date.now(),
} = {}) {
  const isSinkRow = (t) =>
    t.to === POT_SINK_NAME ||
    t.to === RESIDUAL_SINK_NAME ||
    t.from === POT_SINK_NAME ||
    t.from === RESIDUAL_SINK_NAME;
  const manualTransfers = manualPayments
    .map((p) => ({
      from: p.from,
      to: p.to,
      amount: r0(p.amount),
      manual: true,
    }))
    .filter((t) => !isSinkRow(t));
  const auto = (remaining?.transfers || []).filter((t) => !isSinkRow(t));
  const transfers = [...manualTransfers, ...auto];
  return buildSettlement(
    { transfers, shortfall: remaining?.shortfall || 0 },
    { now, isCashOnly, transferVerb }
  );
}

export function maxPayable(balances, from, to) {
  const owe = Math.max(0, -r0(balances?.[from]));
  const due = Math.max(0, r0(balances?.[to]));
  return Math.min(owe, due);
}
