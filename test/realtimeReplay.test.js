/* ניסוי Realtime Replay — סימולציית נתק/חיבור־מחדש מול שרת Realtime מזויף
   בזיכרון, שמממש את החוזה הרשמי (GA 11.12.2026):
     · רק הודעות שנשלחו עם persist נשמרות
     · רק ערוץ פרטי עם broadcast.replay מקבל שחזור בהצטרפות
     · שחזור מוגבל ל־limit (ברירת מחדל 25, מקסימום 100) ולחלון since
     · הודעה משוחזרת מגיעה עם meta.replayed === true
   זו סימולציה של צד־הלקוח בלבד: היא מוכיחה את חיווט הקוד שלנו, לא את
   התנהגות פרויקט ה־Supabase החי (שם נדרשת קודם מדיניות RLS — לא בוצעה). */
import { describe, it, expect, afterEach } from "vitest";
import {
  isRealtimeReplayEnabled,
  groupChannelOptions,
  pingSendArgs,
  pingViewersBody,
  isReplayedMessage,
  REPLAY_LIMIT,
} from "../lib/realtimeReplay.js";
import { createBroadcaster, subscribeToGroup } from "../lib/realtime.js";

/* ------------------------- שרת Realtime מזויף ------------------------- */
class FakeChannel {
  constructor(server, client, name, opts) {
    this.server = server;
    this.client = client;
    this.name = name;
    this.opts = opts;
    this.handlers = [];
    this.joined = false;
  }
  on(type, filter, cb) {
    if (type === "broadcast") this.handlers.push(cb);
    return this;
  }
  subscribe(cb) {
    this.joined = true;
    this.server.join(this);
    if (typeof cb === "function") cb("SUBSCRIBED");
    return this;
  }
  async send(args) {
    this.server.send(this, args);
    return "ok";
  }
  presenceState() {
    return {};
  }
}

class FakeRealtimeServer {
  constructor() {
    this.stored = []; // { topic, event, payload }
    this.live = new Set();
  }
  join(channel) {
    this.live.add(channel);
    const cfg = channel.opts?.config;
    if (!cfg?.private || !cfg?.broadcast?.replay) return;
    const { since, limit = 25 } = cfg.broadcast.replay;
    const missed = this.stored
      .filter((m) => m.topic === channel.name && m.payload.at >= since)
      .slice(-limit);
    for (const m of missed) {
      for (const cb of channel.handlers) cb({ payload: m.payload, meta: { replayed: true } });
    }
  }
  leave(channel) {
    channel.joined = false;
    this.live.delete(channel);
  }
  send(from, args) {
    if (args.persist) {
      this.stored.push({ topic: from.name, event: args.event, payload: args.payload });
    }
    for (const ch of this.live) {
      if (ch === from || ch.name !== from.name) continue; // אין הד לשולח עצמו
      for (const cb of ch.handlers) cb({ payload: args.payload, meta: {} });
    }
  }
}

function fakeClient(server) {
  return {
    channel(name, opts) {
      return new FakeChannel(server, this, name, opts);
    },
    removeChannel(ch) {
      server.leave(ch);
      return Promise.resolve("ok");
    },
  };
}

const ENV_KEY = "NEXT_PUBLIC_REALTIME_REPLAY";
afterEach(() => {
  delete process.env[ENV_KEY];
});

/* ------------------------------ יחידה ------------------------------ */
describe("realtimeReplay helpers", () => {
  it("הדגל כבוי כברירת מחדל ונדלק רק על 1/true", () => {
    expect(isRealtimeReplayEnabled(undefined)).toBe(false);
    expect(isRealtimeReplayEnabled("")).toBe(false);
    expect(isRealtimeReplayEnabled("0")).toBe(false);
    expect(isRealtimeReplayEnabled("1")).toBe(true);
    expect(isRealtimeReplayEnabled("true")).toBe(true);
  });

  it("כבוי: אין config לערוץ, פינג וגוף REST זהים בדיוק להתנהגות של היום", () => {
    expect(groupChannelOptions({ enabled: false })).toBeUndefined();
    expect(pingSendArgs({ enabled: false, at: 42 })).toEqual({
      type: "broadcast",
      event: "update",
      payload: { at: 42 },
    });
    expect(pingViewersBody({ slug: "kupa", at: 42, enabled: false })).toEqual({
      messages: [{ topic: "group:kupa", event: "update", payload: { at: 42 } }],
    });
  });

  it("דלוק: ערוץ פרטי עם replay (חלון שעה, limit 25), פינג עם persist, REST פרטי+נשמר", () => {
    const now = 1_000_000_000_000;
    expect(groupChannelOptions({ enabled: true, now })).toEqual({
      config: {
        private: true,
        broadcast: { replay: { since: now - 60 * 60 * 1000, limit: REPLAY_LIMIT } },
      },
    });
    expect(pingSendArgs({ enabled: true, at: 42 })).toEqual({
      type: "broadcast",
      event: "update",
      payload: { at: 42 },
      persist: true,
    });
    expect(pingViewersBody({ slug: "kupa", at: 42, enabled: true })).toEqual({
      messages: [
        { topic: "group:kupa", event: "update", payload: { at: 42 }, private: true, persist: true },
      ],
    });
    expect(isReplayedMessage({ meta: { replayed: true } })).toBe(true);
    expect(isReplayedMessage({ meta: {} })).toBe(false);
    expect(isReplayedMessage({})).toBe(false);
  });
});

/* --------------------- סימולציית נתק / חיבור־מחדש --------------------- */
describe("סימולציית נתק וחיבור־מחדש", () => {
  it("כבוי (התנהגות היום): 3 פינגים בזמן נתק — 0 מושלמים בחיבור־מחדש", () => {
    delete process.env[ENV_KEY];
    const server = new FakeRealtimeServer();
    const owner = createBroadcaster(fakeClient(server), "kupa", () => {});
    let pings = 0;
    const unsub = subscribeToGroup(fakeClient(server), "kupa", () => pings++);
    unsub(); // נתק
    owner.ping();
    owner.ping();
    owner.ping();
    expect(server.stored).toHaveLength(0); // בלי persist שום דבר לא נשמר
    subscribeToGroup(fakeClient(server), "kupa", () => pings++);
    expect(pings).toBe(0); // שלושת הפינגים אבדו — זהו המצב היום
  });

  it("דלוק: 3 פינגים בזמן נתק — 3 מושלמים בחיבור־מחדש", () => {
    process.env[ENV_KEY] = "1";
    const server = new FakeRealtimeServer();
    const owner = createBroadcaster(fakeClient(server), "kupa", () => {});
    let pings = 0;
    const unsub = subscribeToGroup(fakeClient(server), "kupa", () => pings++);
    unsub(); // נתק
    owner.ping();
    owner.ping();
    owner.ping();
    expect(server.stored).toHaveLength(3);
    subscribeToGroup(fakeClient(server), "kupa", () => pings++);
    expect(pings).toBe(3); // כל הפינגים שהוחמצו הושלמו
  });

  it("דלוק: שחזור מכבד את מגבלת 25 ואת חלון השעה", () => {
    const server = new FakeRealtimeServer();
    const sender = fakeClient(server);
    const ch = sender.channel("group:kupa", groupChannelOptions({ enabled: true }));
    ch.subscribe(() => {});
    const now = Date.now();
    // הודעה ישנה מחוץ לחלון + 30 הודעות בתוך החלון
    server.send(ch, { type: "broadcast", event: "update", payload: { at: now - 2 * 60 * 60 * 1000 }, persist: true });
    for (let i = 0; i < 30; i++) {
      server.send(ch, { type: "broadcast", event: "update", payload: { at: now }, persist: true });
    }
    const received = [];
    const viewer = fakeClient(server)
      .channel("group:kupa", groupChannelOptions({ enabled: true, now }))
      .on("broadcast", { event: "update" }, (m) => received.push(m));
    viewer.subscribe(() => {});
    expect(received).toHaveLength(REPLAY_LIMIT); // 25, לא 31 ולא 30
    expect(received.every((m) => isReplayedMessage(m))).toBe(true);
  });
});
