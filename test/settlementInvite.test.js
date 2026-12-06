import { describe, it, expect } from "vitest";
import {
  buildSettlementInviteText,
  settlementAppUrl,
  settlementUpdateMessage,
} from "../lib/settlementInvite.js";

describe("settlementInvite", () => {
  it("builds app url", () => {
    expect(settlementAppUrl({ siteUrl: "https://x.com/", slug: "kupa" })).toBe(
      "https://x.com/g/kupa"
    );
    expect(settlementAppUrl({ siteUrl: "https://x.com/", slug: "kupa", sessionId: "live_1" })).toBe(
      "https://x.com/g/kupa/n/live_1"
    );
  });

  it("invite text has link and no transfer verbs — and no pot line at all", () => {
    const text = buildSettlementInviteText({
      dateLabel: "14.9",
      siteUrl: "https://example.com",
      slug: "kupa",
      tipText: "💸 טיפים הערב\nא · כל הכבוד",
    });
    /* אין שורת «קופה» בהזמנת קבוצה: קופת החיסכון פרטית למנהל, והמילה
       דו־משמעית — הבונה לא מקבל פרמטר קופה בכלל. */
    expect(text).not.toContain("קופה");
    expect(text).toContain("החלוקה אושרה");
    expect(text).toContain("https://example.com/g/kupa");
    expect(text).toContain("💸 טיפים הערב");
    expect(text).not.toMatch(/→/);
  });

  it("builds a short settlement update message with the live night link", () => {
    const text = settlementUpdateMessage("https://example.com/g/kupa/n/s1", {
      d: 14,
      mo: 9,
      settlementVersion: 3,
    });
    expect(text).toContain("החלוקה של ערב 14.9 עודכנה · גרסה 3");
    expect(text).toContain("https://example.com/g/kupa/n/s1");
  });
});
