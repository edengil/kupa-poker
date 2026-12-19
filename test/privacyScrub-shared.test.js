import { describe, expect, it } from "vitest";
import { REDACTED, isSensitiveKey, scrubText } from "../lib/privacyScrub.js";
import { scrubSentryString, scrubSentryValue } from "../lib/sentryScrub.js";
import { sanitizeHbText, sanitizeHbValue } from "../lib/honeybadgerSanitize.js";

/* ============================================================================
   פריט 6 — מנקה פרטיות משותף אחד לשני שירותי הניטור.

   הטסטים כאן מוכיחים את טענת האיחוד: אותו קלט רגיש עובר את מסלול
   Sentry (scrubSentry*) ואת מסלול Honeybadger (sanitizeHb*) ויוצא
   מנוקה באותה צורה משניהם, כי שניהם יושבים על lib/privacyScrub.js.
   לפני האיחוד כל שורה כאן הייתה תלויה בשני מנקים נפרדים שנסחפו
   זה מזה (Issues #42/#44, PR #43).
   ============================================================================ */

const TEXT_CASES = [
  // מייל
  "failed for user edengil94@gmail.com today",
  // טלפונים: ישראלי מקומי, ישראלי בינלאומי, NANP, בינלאומי כללי
  "call 052-1234567 now",
  "call +972-52-123-4567 now",
  "call +1-212-555-0134 now",
  "call +44 20 7946 0958 now",
  // זוגות מפתח=ערך בכל הצורות
  "password=hunter2",
  "token: abc123SESSIONID",
  '"client_secret": "shhh"',
  // תבניות סוד חופשיות
  "Authorization: Bearer abc.def.ghi",
  "key sb_secret_1234567890abcdef end",
  "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturepart",
  "hb hbp_1234567890abcdef end",
  // URL עם פרמטרים רגישים ו־userinfo
  "GET https://user:pass@example.com/api/x?token=abc123&ok=1 failed",
  // slug של קבוצה — מפתח גישה
  "open https://kupa.example/g/secret-slug-123 tonight",
  // פרמטר route-scoped
  "hit /api/rsvp-confirm?t=abc123def done",
];

describe("shared privacy scrubber — identical redaction on both monitoring routes", () => {
  it("both adapters expose the exact same text policy as the core", () => {
    for (const sample of TEXT_CASES) {
      expect(scrubSentryString(sample)).toBe(scrubText(sample));
      expect(sanitizeHbText(sample)).toBe(scrubText(sample));
    }
  });

  it("no sensitive payload survives either route", () => {
    const survivors = [
      "edengil94@gmail.com",
      "052-1234567",
      "+972-52-123-4567",
      "+1-212-555-0134",
      "+44 20 7946 0958",
      "hunter2",
      "abc123SESSIONID",
      "shhh",
      "abc.def.ghi",
      "sb_secret_1234567890abcdef",
      "eyJhbGciOiJIUzI1NiJ9",
      "hbp_1234567890abcdef",
      "user:pass@",
      "token=abc123",
      "secret-slug-123",
      "t=abc123def",
    ];
    for (const sample of TEXT_CASES) {
      for (const route of [scrubSentryString, sanitizeHbText]) {
        const out = route(sample);
        for (const secret of survivors) {
          expect(out, `${route.name} leaked ${secret} from: ${sample}`).not.toContain(secret);
        }
        // סימן המחיקה, או סימן קיצור ה־slug ‏(/g/…, בתוך URL מנורמל: %E2%80%A6)
        expect(out).toMatch(/\[נמחק\]|…|%E2%80%A6/);
      }
    }
  });

  it("value scrubbing redacts the same sensitive keys on both routes", () => {
    const payload = {
      player: { name: "Dana", phone: "052-1234567", note: "paid" },
      nested: { access_token: "abc123", deep: { password: "hunter2", keep: "yes" } },
      list: ["mail me at edengil94@gmail.com", { session: "s3cr3t", keep: 1 }],
    };
    const viaSentry = scrubSentryValue(payload);
    const viaHb = sanitizeHbValue(payload);
    expect(viaSentry).toEqual(viaHb);
    expect(viaSentry.nested.access_token).toBe(REDACTED);
    expect(viaSentry.nested.deep.password).toBe(REDACTED);
    expect(viaSentry.nested.deep.keep).toBe("yes");
    expect(viaSentry.list[1].session).toBe(REDACTED);
    expect(viaSentry.list[1].keep).toBe(1);
    expect(viaSentry.player.phone).toBe(REDACTED);
    expect(viaSentry.player.name).toBe("Dana");
    // המקור לא שונה
    expect(payload.nested.access_token).toBe("abc123");
  });

  it("key sensitivity is a single shared definition", () => {
    for (const key of ["password", "access_token", "clientSecret", "api_key", "session", "cookie", "otp"]) {
      expect(isSensitiveKey(key)).toBe(true);
    }
    for (const key of ["author", "compass", "passage", "name", "amount"]) {
      expect(isSensitiveKey(key)).toBe(false);
    }
    /* אסימטריה מכוונת ומשותפת: במפתחות אובייקט יש fallback של תת־מחרוזת
       (secretary כשם מפתח נמחק), בעוד שבטקסט חופשי ההתאמה היא לפי
       חלקי־מילה בלבד (המשפט התמים למטה שורד). כך היה בשני המנקים. */
    expect(isSensitiveKey("secretary")).toBe(true);
  });

  it("innocent prose survives both routes untouched", () => {
    const prose = "the secretary will tokenize the passage for the author";
    expect(scrubSentryString(prose)).toBe(prose);
    expect(sanitizeHbText(prose)).toBe(prose);
  });
});
