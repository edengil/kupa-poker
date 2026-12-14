import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/* ============================================================================
   רגרסיית QA — בידוד ערוצים ב־reportError (lib/monitor):
   כשל של Honeybadger (זריקה סינכרונית ב־configure/notify, או promise
   נדחה מ־notify) לעולם לא חוסם את ערוצי ההתראה האחרים (מייל + webhook),
   לא זורק החוצה, ולא מייצר unhandled rejection.
   ============================================================================ */

const h = vi.hoisted(() => ({
  configure: vi.fn(),
  notify: vi.fn(),
  sendAlertEmail: vi.fn(async () => true),
}));
vi.mock("@honeybadger-io/js", () => ({ default: { configure: h.configure, notify: h.notify } }));
vi.mock("@/lib/alertMail", () => ({ sendAlertEmail: h.sendAlertEmail }));
vi.mock("../lib/alertMail", () => ({ sendAlertEmail: h.sendAlertEmail }));

import { reportError } from "../lib/monitor.js";
import { _resetHoneybadgerForTests } from "../lib/honeybadger.js";

const unhandled = [];
process.on("unhandledRejection", (e) => unhandled.push(String((e && e.message) || e)));

beforeEach(() => {
  vi.clearAllMocks();
  unhandled.length = 0;
  _resetHoneybadgerForTests();
  process.env.HONEYBADGER_API_KEY = "k";
  process.env.ERROR_ALERT_WEBHOOK = "https://hooks.example/qa";
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.HONEYBADGER_API_KEY;
  delete process.env.ERROR_ALERT_WEBHOOK;
  vi.restoreAllMocks();
});

describe("reportError channel isolation", () => {
  it("SDK notify throws SYNC -> email + webhook still fire, reportError resolves", async () => {
    h.notify.mockImplementation(() => { throw new Error("sdk sync boom"); });
    const fetchSpy = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(reportError(new Error("orig failure"), "qa/sync")).resolves.not.toThrow();
    expect(h.sendAlertEmail).toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("SDK configure throws -> email + webhook still fire", async () => {
    h.configure.mockImplementation(() => { throw new Error("cfg boom"); });
    const fetchSpy = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetchSpy);
    await reportError(new Error("orig failure"), "qa/cfg");
    expect(h.sendAlertEmail).toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("SDK notify returns a REJECTED promise -> no unhandled rejection, other channels fire", async () => {
    h.notify.mockImplementation(() => Promise.reject(new Error("sdk async boom")));
    const fetchSpy = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetchSpy);
    await reportError(new Error("orig failure"), "qa/async");
    await new Promise((r) => setTimeout(r, 300));
    expect(h.sendAlertEmail).toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalled();
    expect(unhandled).toEqual([]);
  });
});
