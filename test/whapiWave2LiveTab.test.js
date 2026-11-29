// @vitest-environment jsdom
/* ============================================================================
   גל Whapi 2 — LiveTab:
   - כרטיס משחק מושעה: נתונים מלאים (שחקנים, קופה, ממתינים) + «המשך»
     מחזיר ללייב, מדליק בוט, מנקה את החריץ דרך commit.
   - ביטול משחק (resetLiveState) מכבה את הבוט דרך setConfig — כמו
     saveNight. עד הגל משחק שבוטל השאיר בוט דלוק לנצח.
   הארנס כמו silentAdopt (רכיב אמיתי, חנות בזיכרון, פאנלים ממוקים —
   חוץ מ־LiveDistributionPanel שמחזיק את כפתור הביטול).
   ============================================================================ */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lib/analytics", () => ({ track: () => {} }));
vi.mock("../lib/pushClient", () => ({ getNoticeDeliveryState: async () => null }));
vi.mock("../lib/postToGroup", () => ({ postToGroup: async () => {} }));
vi.mock("../lib/poker/notifyTransfersClient", () => ({ notifyTransfersSettlement: async () => {} }));
vi.mock("../components/poker/PokerTable", () => ({ PokerTable: () => null }));
vi.mock("../components/poker/PlanCard", () => ({ PlanCard: () => null }));
vi.mock("../components/poker/BotToggle", () => ({ BotToggle: () => null }));
vi.mock("../components/poker/SavedSettlementEditor", () => ({ SavedSettlementEditor: () => null }));
vi.mock("../components/poker/ui", () => ({
  IconBtn: (p) => React.createElement("button", { onClick: p.onClick }, p.children),
  RoundBtn: (p) => React.createElement("button", { onClick: p.onClick }, p.children),
  Empty: () => null,
  inputStyle: {},
}));
vi.mock("../components/poker/icons", () => ({
  Plus: () => null,
  Minus: () => null,
  UserPlus: () => null,
  Coins: () => null,
  X: () => null,
  AlertTriangle: () => null,
  CheckCircle2: () => null,
}));
vi.mock("../components/poker/live/LiveBuyinControls", () => ({ LiveBuyinControls: () => null }));
vi.mock("../components/poker/live/LivePotPanel", () => ({ LivePotPanel: () => null }));
vi.mock("../components/poker/live/LiveRebuysBoard", () => ({ LiveRebuysBoard: () => null }));
vi.mock("../components/poker/live/LiveShare", () => ({
  LiveBitShare: () => null,
  LiveShareSheet: () => null,
  LiveSendPrompt: () => null,
}));
vi.mock("../components/poker/live/LivePlayerRow", () => ({
  LivePlayerRow: ({ p }) => React.createElement("div", { "data-testid": `row-${p.name}` }, p.name),
}));
vi.mock("../components/poker/live/LivePlayerSetupPanel", () => ({ LivePlayerSetupPanel: () => null }));
/* פאנל החלוקה האמיתי — מחזיק את כפתור «בטל משחק» (data-testid דרך הטקסט). */

import { LiveTab } from "../components/poker/LiveTab.jsx";
import { configureStore, DB_KEY, LIVE_KEY, CONFIG_KEY } from "../lib/store.js";
import { loadConfig, getConfig } from "../lib/poker/config.js";

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function memoryImpl(values) {
  const data = { ...values };
  return {
    data,
    get: async (key) => data[key] ?? null,
    set: async (key, value) => {
      data[key] = value;
      return true;
    },
    flush: async () => true,
    hasPending: () => false,
  };
}

const baseDb = (over = {}) => ({
  sessions: [],
  yearly: [],
  monthly: [],
  aliases: {},
  roster: [],
  plan: null,
  ...over,
});

describe("LiveTab — גל Whapi 2", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    window.confirm = () => true;
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("כרטיס מושעה: נתונים מלאים; «המשך» מחזיר ללייב, מדליק בוט ומנקה חריץ", async () => {
    const suspendedLive = {
      players: [
        { name: "אבי", buyin: 100, cashout: "" },
        { name: "דן", buyin: 50, cashout: "" },
      ],
      entriesCount: "",
      addAmt: 50,
      savings5: true,
      potDraft: "",
      startedAt: Date.now() - 7 * 60 * 60 * 1000,
      tips: [],
      coupleFills: [],
      actionLog: [],
      pendingApprovals: [{ name: "דן", amount: 100, at: 1 }],
      suspendedAt: Date.now() - 30 * 60 * 1000,
    };
    configureStore(memoryImpl({ [CONFIG_KEY]: JSON.stringify({ botOn: false }) }));
    await loadConfig();
    const commits = [];
    const db = baseDb({ suspendedLive });
    await act(async () => {
      root.render(React.createElement(LiveTab, { db, commit: (n) => commits.push(n) }));
      await tick();
    });
    const card = container.querySelector('[data-testid="suspended-game-card"]');
    expect(card).toBeTruthy();
    expect(card.textContent).toContain("אבי");
    expect(card.textContent).toContain("דן");
    expect(card.textContent).toContain("150");
    expect(card.textContent).toContain("ממתינים לאישור");

    const resumeBtn = [...card.querySelectorAll("button")].find((b) => b.textContent.includes("המשך משחק"));
    expect(resumeBtn).toBeTruthy();
    await act(async () => {
      resumeBtn.click();
      await tick();
    });
    /* החריץ נוקה ב־db, הבוט דולק, והשחקנים חזרו לשולחן */
    expect(commits.at(-1)?.suspendedLive).toBeNull();
    expect(getConfig().botOn).toBe(true);
    expect(container.querySelector('[data-testid="row-אבי"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="suspended-game-card"]')).toBeNull();
  });

  it("ביטול משחק מכבה את הבוט (resetLiveState), כמו saveNight", async () => {
    const live = JSON.stringify({
      players: [{ name: "אבי", buyin: 100, cashout: "" }],
      entriesCount: "",
      addAmt: 50,
      savings5: true,
      potDraft: "",
      startedAt: Date.now() - 60 * 1000,
      tips: [],
      coupleFills: [],
      actionLog: [],
      handOfNight: "",
      liveAnnounced: [],
      planSnap: null,
      cps: 2,
    });
    configureStore(
      memoryImpl({ [LIVE_KEY]: live, [CONFIG_KEY]: JSON.stringify({ botOn: true }) })
    );
    await loadConfig();
    expect(getConfig().botOn).toBe(true);
    await act(async () => {
      root.render(React.createElement(LiveTab, { db: baseDb(), commit: () => {} }));
      await tick();
    });
    const cancelBtn = [...container.querySelectorAll("button")].find((b) =>
      b.textContent.includes("בטל משחק")
    );
    expect(cancelBtn).toBeTruthy();
    await act(async () => {
      cancelBtn.click();
      await tick();
    });
    expect(getConfig().botOn).toBe(false);
  });
});
