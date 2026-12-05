import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  sendToGroup,
  sendToGroupMentionAll,
  withMentionAll,
  resetPresenceThrottleForTests,
} from "../lib/whatsapp.js";

/* אזכור־כולם בהזמנת הערב (mentions: ["all"] + ‎@all‎ בגוף) — תיעוד Whapi.
   המנגנון נפתר בצד השרת של Whapi: אפס בקשות נוספות מול המכסה, ובפרט
   שום שליפת משתתפים. הנפילה הרכה: דחיית HTTP מוקדמת (400/401/402/403/
   404/422 — נדחה לפני שליחה) = ניסיון רגיל אחד; כשל רשת או 408/429/5xx
   (עלול לחזור אחרי מסירה) = בלי ניסיון חוזר, מחשש כפילות. */

const okRes = () => ({ ok: true, status: 200, json: async () => ({ id: "m1" }), text: async () => "" });
const errRes = (status) => ({
  ok: false,
  status,
  json: async () => ({}),
  text: async () => `{"code":${status},"error":"rejected"}`,
});

function textCalls() {
  return fetch.mock.calls.filter(([u]) => String(u).includes("/messages/text"));
}
function payloadOf(call) {
  return JSON.parse(call[1].body);
}

describe("withMentionAll", () => {
  it("appends @all on its own line", () => {
    expect(withMentionAll("ערב פוקר מתוכנן!")).toBe("ערב פוקר מתוכנן!\n@all");
  });

  it("is idempotent when @all is already a token", () => {
    expect(withMentionAll("@all ערב פוקר")).toBe("@all ערב פוקר");
    expect(withMentionAll("ערב פוקר\n@all")).toBe("ערב פוקר\n@all");
    expect(withMentionAll("היי @all מה קורה")).toBe("היי @all מה קורה");
  });

  it("does not mistake @allan for the token", () => {
    expect(withMentionAll("היי @allan")).toBe("היי @allan\n@all");
  });

  it("treats @all next to punctuation as the token", () => {
    expect(withMentionAll("ערב פוקר @all!")).toBe("ערב פוקר @all!");
    expect(withMentionAll("ערב פוקר @all.")).toBe("ערב פוקר @all.");
  });

  it("leaves empty text untouched", () => {
    expect(withMentionAll("")).toBe("");
    expect(withMentionAll("   ")).toBe("   ");
  });
});

describe("sendToGroup mentions payload", () => {
  beforeEach(() => {
    resetPresenceThrottleForTests();
    vi.stubGlobal("fetch", vi.fn(async () => okRes()));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetPresenceThrottleForTests();
  });

  it("omits mentions entirely when not requested (all existing callers unchanged)", async () => {
    await sendToGroup("שלום", { token: "tok", groupId: "g@g.us" });
    const calls = textCalls();
    expect(calls).toHaveLength(1);
    expect(payloadOf(calls[0])).toEqual({ to: "g@g.us", body: "שלום" });
  });

  it("includes mentions when provided", async () => {
    await sendToGroup("שלום", { token: "tok", groupId: "g@g.us", mentions: ["all"] });
    expect(payloadOf(textCalls()[0]).mentions).toEqual(["all"]);
  });

  it("tags HTTP failures with err.status, message format unchanged", async () => {
    fetch.mockImplementation(async (url) =>
      String(url).includes("/messages/text") ? errRes(402) : okRes()
    );
    const err = await sendToGroup("x", { token: "tok", groupId: "g@g.us" }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.status).toBe(402);
    expect(err.message).toMatch(/^Whapi send failed \(402\): /);
  });
});

describe("sendToGroupMentionAll", () => {
  beforeEach(() => {
    resetPresenceThrottleForTests();
    vi.stubGlobal("fetch", vi.fn(async () => okRes()));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetPresenceThrottleForTests();
  });

  it("sends mentions:[all] + @all in one request, and never fetches participants/groups", async () => {
    const out = await sendToGroupMentionAll("הזמנה לערב", { token: "tok", groupId: "g@g.us" });
    expect(out).toEqual({ id: "m1" });
    const calls = textCalls();
    expect(calls).toHaveLength(1);
    const payload = payloadOf(calls[0]);
    expect(payload.mentions).toEqual(["all"]);
    expect(payload.body).toBe("הזמנה לערב\n@all");
    const otherUrls = fetch.mock.calls.map(([u]) => String(u)).filter((u) => !u.includes("/messages/text"));
    expect(otherUrls.every((u) => u.includes("/presences/me"))).toBe(true);
  });

  it("falls back to a plain send when Whapi rejects the mention request", async () => {
    let n = 0;
    fetch.mockImplementation(async (url) => {
      if (!String(url).includes("/messages/text")) return okRes();
      n += 1;
      return n === 1 ? errRes(400) : okRes();
    });
    const out = await sendToGroupMentionAll("הזמנה לערב", { token: "tok", groupId: "g@g.us" });
    expect(out).toEqual({ id: "m1" });
    const calls = textCalls();
    expect(calls).toHaveLength(2);
    expect(payloadOf(calls[1])).toEqual({ to: "g@g.us", body: "הזמנה לערב" });
  });

  it("propagates the rejection when the plain fallback also fails (e.g. quota 402)", async () => {
    fetch.mockImplementation(async (url) =>
      String(url).includes("/messages/text") ? errRes(402) : okRes()
    );
    const err = await sendToGroupMentionAll("הזמנה", { token: "tok", groupId: "g@g.us" }).catch((e) => e);
    expect(err.status).toBe(402);
    expect(textCalls()).toHaveLength(2);
  });

  it("never retries on a network failure — the send may have gone through", async () => {
    fetch.mockImplementation(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(
      sendToGroupMentionAll("הזמנה", { token: "tok", groupId: "g@g.us" })
    ).rejects.toThrow("fetch failed");
    expect(textCalls()).toHaveLength(1);
  });

  it("never retries on a 5xx — a late server error may come after delivery", async () => {
    fetch.mockImplementation(async (url) =>
      String(url).includes("/messages/text") ? errRes(504) : okRes()
    );
    const err = await sendToGroupMentionAll("הזמנה", { token: "tok", groupId: "g@g.us" }).catch((e) => e);
    expect(err.status).toBe(504);
    expect(textCalls()).toHaveLength(1);
  });

  it("never retries on 429 either — retry-after belongs to the caller", async () => {
    fetch.mockImplementation(async (url) =>
      String(url).includes("/messages/text") ? errRes(429) : okRes()
    );
    const err = await sendToGroupMentionAll("הזמנה", { token: "tok", groupId: "g@g.us" }).catch((e) => e);
    expect(err.status).toBe(429);
    expect(textCalls()).toHaveLength(1);
  });

  it("does fall back on a 422 early rejection", async () => {
    let n = 0;
    fetch.mockImplementation(async (url) => {
      if (!String(url).includes("/messages/text")) return okRes();
      n += 1;
      return n === 1 ? errRes(422) : okRes();
    });
    const out = await sendToGroupMentionAll("הזמנה", { token: "tok", groupId: "g@g.us" });
    expect(out).toEqual({ id: "m1" });
    expect(textCalls()).toHaveLength(2);
  });
});
