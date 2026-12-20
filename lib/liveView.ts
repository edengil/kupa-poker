import { r2, canon } from "./poker/helpers";
import { partitionByNet } from "./report";
import { floor5 } from "./settlement";
import type { Player } from "./poker/entities";

/**
 * לוגיקת תצוגה טהורה של טאב הלייב — חולצה מ־LiveTab.jsx (פיצול 2026-10-16)
 * כדי שתהיה ניתנת לבדיקה בנפרד מהרכיב. אין כאן שום state.
 */

/* גל 7 (7.4): כינוי לטיפוס השחקן הקנוני ב־lib/poker/entities.ts. */
export type LivePlayer = Player;

export interface PlayersViewOpts {
  recent?: Record<string, number>;
  allc?: Record<string, number>;
  aliases?: string[];
  anyCash?: boolean;
  cps?: number;
}

export type ViewGroup = "play" | "win" | "even" | "lose" | "open";

export interface PlayerViewRow {
  p: LivePlayer;
  index: number;
  group: ViewGroup;
}

/** סכום הכניסה (בשקלים) שהכלל המתחלף חל עליו. */
export const BUYIN_25 = 25;

/**
 * תיקון הסירוגין של כניסות ₪25 (הכרעת עדן, 20.12.2026): כניסת ₪25 עם
 * קופה דלוקה שווה בדיוק 47.5 ג'יטונים — חצי ג'יטון לא קיים פיזית, ולכן
 * הכניסות של אותו שחקן באותו ערב מתחלפות: הראשונה 47, השנייה 48,
 * השלישית 47 וכן הלאה; כל זוג = 95, בדיוק כמו כניסת ₪50 אחת.
 * המניין פר־שחקן פר־ערב ונגזר מרשימת האירועים בפועל בכל קריאה — אין
 * מונה שמור: ביטול/עריכה שמסירים אירוע ₪25 מחשבים את הרצף מחדש
 * מהאירועים שנשארו, בלי שום מצב נוסף לסנכרן.
 * ההחלה היא תיקון (delta) על הנוסחה המצטברת הקיימת, לא נוסחה חדשה:
 * בלי כניסות ₪25 התיקון הוא 0 והתוצאה זהה לקודם בייט־בבייט; גם כשהקופה
 * כבויה (אין pot על האירוע) הנטו של ₪25 הוא 50 שלם — floor ו־ceil שווים
 * והתיקון מתאפס מעצמו, כלומר 50 שטוח בלי סירוגין. ה־pot הכספי עצמו
 * (5% בשקלים, savingsPot והחלוקה) לא משתנה בכלל — רק חלוקת הג'יטונים.
 */
export function buyin25AlternationDelta(events: LivePlayer["buyinEvents"], cps: number): number {
  let idx = 0;
  let delta = 0;
  for (const e of events || []) {
    if (r2(Number(e?.amount) || 0) !== BUYIN_25) continue;
    const net = r2((BUYIN_25 - (Number(e?.pot) || 0)) * cps);
    delta += (idx % 2 === 0 ? Math.floor(net) : Math.ceil(net)) - net;
    idx++;
  }
  return r2(delta);
}

/** ג'יטונים בפועל של שחקן = (חוב − תרומת 5% לקופה) × ג'יטונים לשקל,
 *  עם תיקון הסירוגין של כניסות ₪25 (ראה buyin25AlternationDelta). */
export function playerChips(p: LivePlayer, cps: number): number {
  const events = p.buyinEvents || [];
  const potCut = events.reduce((s, e) => s + (Number(e.pot) || 0), 0);
  const exact = r2((+p.buyin! || 0) - potCut) * cps;
  return Math.round(r2(exact + buyin25AlternationDelta(events, cps)));
}

/**
 * סדר השורות בשולחן החי.
 * במשחק (אין יציאות): לפי פעילות אחרונה. בסגירה: זוכים → אפס → חייבים → פתוחים.
 * מחזיר [{ p, index, group }] כש־index הוא האינדקס המקורי במערך השחקנים.
 */
export function buildPlayersView(players: LivePlayer[], { recent = {}, allc = {}, aliases = [], anyCash = false, cps = 2 }: PlayersViewOpts = {}): PlayerViewRow[] {
  const activityRank = (a: PlayerViewRow, b: PlayerViewRow) => {
    const na = canon(a.p.name, aliases);
    const nb = canon(b.p.name, aliases);
    return (
      (recent[nb] || 0) - (recent[na] || 0) ||
      (allc[nb] || 0) - (allc[na] || 0) ||
      a.index - b.index
    );
  };
  if (!anyCash) {
    return players
      .map((p, index) => ({ p, index, group: "play" as ViewGroup }))
      .sort(activityRank);
  }
  const { winners, even, losers, open } = partitionByNet(players, cps);
  const row = (item: any, group: ViewGroup): PlayerViewRow => {
    const p: LivePlayer = item.p || item;
    return { p, index: players.indexOf(p), group };
  };
  const openRows: PlayerViewRow[] = open
    .map((p: LivePlayer) => ({ p, index: players.indexOf(p), group: "open" as ViewGroup }))
    .sort(activityRank);
  return [
    ...winners.map((x: any) => row(x, "win")),
    ...even.map((x: any) => row(x, "even")),
    ...losers.map((x: any) => row(x, "lose")),
    ...openRows,
  ];
}

/**
 * סכום הקופה «בפועל» לערב — מה שיישמר בפועל: ברירת המחדל היא המחושב
 * (5% מהקניות) מעוגל למטה לכפולת־5 (floor5) — נוהג קבוע של עדן (הכרעת
 * 6.12.2026: 82.5←80, 87←85); הסכום המחושב המדויק נשאר ה«רשום» בפנקס
 * (buildNightRecord שומר אותו בנפרד ב־savingsPot). אם המנהל ערך את השדה
 * בסוף הערב — הערך שלו מנצח (עדן, 19.10: "בסוף כל ערב אני אאשר את הסכום
 * הנצבר או אערוך אותו").
 */
export function effectivePot(computed: number, draft: string | null | undefined): number {
  const fallback = floor5(Math.max(0, computed || 0));
  const d = String(draft ?? "").trim();
  if (d === "") return fallback;
  const v = Number(d);
  return Number.isFinite(v) && v >= 0 ? Math.round(v) : fallback;
}
