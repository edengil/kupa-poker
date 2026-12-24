/* אימוץ Realtime Replay — סימולציית נתק/חיבור־מחדש מול שרת Realtime מזויף
   בזיכרון, שמממש את החוזה הרשמי (GA 11.12.2026):
     · רק הודעות שנשלחו עם persist נשמרות
     · רק ערוץ פרטי עם broadcast.replay מקבל שחזור בהצטרפות
     · שחזור מוגבל ל־limit (מקסימום 100) ולחלון since
     · הודעה משוחזרת מגיעה עם meta.replayed === true
   זו סימולציה של צד־הלקוח בלבד: היא מוכיחה את חיווט הקוד שלנו ואת שער
   השחזור, לא את התנהגות פרויקט ה־Supabase החי (שם נדרשת קודם מדיניות
   RLS — ממצא נפרד, לא בוצע; ראו docs/realtime-replay-adoption.md).

   חוזה הרענון באימוץ (שונה מהניסוי, שם כל פינג משוחזר הפעיל רענון):
   הפינג חסר־נתונים וכל הפעלה של ה־handler קוראת את המצב המלא העדכני
   מהמסד, ולכן מבול שחזור שלם מתמזג לרענון אחד — השאר כפילויות לוגיות.
   המיזוג לעולם אינו מאבד עדכון: הרענון היחיד קורא מצב שכולל גם את כל
   ההודעות המאוחרות יותר במבול, ורענון־הגיבוי בהצטרפות־מחדש מכסה את מה
   שמחוץ לחלון/למגבלה. */
import { describe, it, expect, afterEach } from "vitest";
import {
  isRealtimeReplayEnabled,
  isRealtimeReplayEnabledServer,
  groupChannelOptions,
  pingSendArgs,
  pingViewersBody,
  isReplayedMessage,
  createReplayGate,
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
    this.subscribeCb = null;
  }
  on(type, filter, cb) {
    if (type === "broadcast") this.handlers.push(cb);
    return this;
  }
  subscribe(cb) {
    this.subscribeCb = typeof cb === "function" ? cb : null;
    this.joined = true;
    this.server.join(this);
    if (this.subscribeCb) this.subscribeCb("SUBSCRIBED");
    return this;
  }
  /* נתק תחבורה: הערוץ יוצא מהחיים בלי להסיר handlers, וה־callback מקבל
     שגיאה — כמו ש־supabase-js מתנהג כשה־WebSocket נופל. */
  simulateDrop() {
    this.server.leave(this);
    if (this.subscribeCb) this.subscribeCb("CHANNEL_ERROR");
  }
  /* חיבור־מחדש של אותו ערוץ: קודם השחזור נמסר (join), אחר כך SUBSCRIBED. */
  simulateRejoin() {
    this.joined = true;
    this.server.join(this);
    if (this.subscribeCb) this.subscribeCb("SUBSCRIBED");
  }
  /* סדר הפוך: קודם SUBSCRIBED, אחר כך מסירת השחזור. ב־realtime-js אלו
     הודעות שרת נפרדות והסדר ביניהן אינו מובטח — שני הסדרים חייבים
     להתכנס לאותו מצב. */
  simulateRejoinSubscribeFirst() {
    this.joined = true;
    if (this.subscribeCb) this.subscribeCb("SUBSCRIBED");
    this.server.join(this);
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
  const client = {
    channels: [],
    channel(name, opts) {
      const ch = new FakeChannel(server, client, name, opts);
      client.channels.push(ch);
      return ch;
    },
    removeChannel(ch) {
      server.leave(ch);
      return Promise.resolve("ok");
    },
  };
  return client;
}

/** ערוץ שולח גולמי (מדמה את pingViewers של השרת): שולח פינגים נשמרים. */
function rawSender(server, slug = "kupa") {
  const ch = fakeClient(server).channel(
    `group:${slug}`,
    groupChannelOptions({ enabled: true })
  );
  ch.subscribe(() => {});
  return (at) =>
    server.send(ch, { type: "broadcast", event: "update", payload: { at }, persist: true });
}

const ENV_KEY = "NEXT_PUBLIC_REALTIME_REPLAY";
afterEach(() => {
  delete process.env[ENV_KEY];
  delete process.env.REALTIME_REPLAY;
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

  it("דלוק: ערוץ פרטי עם replay (חלון שעה, limit 100), פינג עם persist, REST פרטי+נשמר", () => {
    const now = 1_000_000_000_000;
    expect(REPLAY_LIMIT).toBe(100);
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

  it("דגל השרת נקרא מ־REALTIME_REPLAY בלבד, בלי NEXT_PUBLIC_", () => {
    expect(isRealtimeReplayEnabledServer("1")).toBe(true);
    expect(isRealtimeReplayEnabledServer("true")).toBe(true);
    expect(isRealtimeReplayEnabledServer("0")).toBe(false);
    expect(isRealtimeReplayEnabledServer("")).toBe(false);
    process.env[ENV_KEY] = "1"; // דגל הלקוח דלוק — אסור שישפיע על השרת
    expect(isRealtimeReplayEnabledServer(undefined)).toBe(false);
    process.env.REALTIME_REPLAY = "1";
    expect(isRealtimeReplayEnabledServer(undefined)).toBe(true);
  });

  it("כבוי: הערוצים נוצרים בלי ארגומנט config כלל (אינטגרציה דרך channelFor)", () => {
    delete process.env[ENV_KEY];
    const server = new FakeRealtimeServer();
    const ownerClient = fakeClient(server);
    const viewerClient = fakeClient(server);
    createBroadcaster(ownerClient, "kupa", () => {});
    subscribeToGroup(viewerClient, "kupa", () => {});
    expect(ownerClient.channels[0].opts).toBeUndefined();
    expect(viewerClient.channels[0].opts).toBeUndefined();
  });
});

/* --------------------------- שער השחזור --------------------------- */
describe("createReplayGate", () => {
  const live = (at) => ({ payload: { at }, meta: {} });
  const replayed = (at) => ({ payload: { at }, meta: { replayed: true } });

  it("כפילות מדויקת (אותו at) נזרקת — חי ומשוחזר", () => {
    const gate = createReplayGate();
    expect(gate.accept(live(10))).toBe(true);
    expect(gate.accept(live(10))).toBe(false);
    expect(gate.accept(replayed(10))).toBe(false);
  });

  it("מבול שחזור מתמזג לרענון אחד; הודעה חיה מאפסת את התפס", () => {
    const gate = createReplayGate();
    expect(gate.accept(replayed(1))).toBe(true);
    expect(gate.accept(replayed(2))).toBe(false);
    expect(gate.accept(replayed(3))).toBe(false);
    expect(gate.accept(live(4))).toBe(true);
    expect(gate.accept(replayed(5))).toBe(true);
    expect(gate.accept(replayed(6))).toBe(false);
  });

  it("noteSubscribed: ראשון שקט, כל הצטרפות־מחדש יורה גיבוי, ומאפסת את התפס", () => {
    const gate = createReplayGate();
    expect(gate.noteSubscribed()).toBe(false);
    expect(gate.accept(replayed(1))).toBe(true);
    expect(gate.accept(replayed(2))).toBe(false);
    expect(gate.noteSubscribed()).toBe(true);
    expect(gate.accept(replayed(3))).toBe(true);
    expect(gate.noteSubscribed()).toBe(true);
  });

  it("זיכרון חסום: ה־at הוותיק נפלט ומתקבל שוב אחרי גלישה", () => {
    const gate = createReplayGate({ capacity: 3 });
    expect(gate.accept(live(1))).toBe(true);
    expect(gate.accept(live(2))).toBe(true);
    expect(gate.accept(live(3))).toBe(true);
    expect(gate.accept(live(1))).toBe(false); // עדיין זכור
    expect(gate.accept(live(4))).toBe(true); // פולט את 1
    expect(gate.accept(live(1))).toBe(true); // נשכח — מתקבל שוב (חסם מתועד)
  });

  it("הודעה בלי at מספרי לא נזרקת ככפילות, אבל תפס־המבול עדיין חל", () => {
    const gate = createReplayGate();
    expect(gate.accept({ payload: {}, meta: {} })).toBe(true);
    expect(gate.accept({ payload: {}, meta: {} })).toBe(true);
    expect(gate.accept({ payload: {}, meta: { replayed: true } })).toBe(true);
    expect(gate.accept({ payload: {}, meta: { replayed: true } })).toBe(false);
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

  it("דלוק: 3 פינגים בזמן נתק מושלמים בהצטרפות — ומתמזגים לרענון אחד", () => {
    process.env[ENV_KEY] = "1";
    const server = new FakeRealtimeServer();
    const owner = createBroadcaster(fakeClient(server), "kupa", () => {});
    let refreshes = 0;
    const unsub = subscribeToGroup(fakeClient(server), "kupa", () => refreshes++);
    unsub(); // נתק
    owner.ping();
    owner.ping();
    owner.ping();
    expect(server.stored).toHaveLength(3);
    subscribeToGroup(fakeClient(server), "kupa", () => refreshes++);
    // שלושת הפינגים נמסרו בשחזור, אבל כל אחד מהם הוא טריגר לקריאת מצב
    // מלא — מיזוג לרענון אחד משלים את שלושתם בלי כפילויות.
    expect(refreshes).toBe(1);
  });

  it("דלוק: חיבור־מחדש של אותו ערוץ — כפילויות של מה שכבר נראה חי נזרקות, החדש מתמזג, ובנוסף רענון־גיבוי אחד", () => {
    process.env[ENV_KEY] = "1";
    const server = new FakeRealtimeServer();
    const send = rawSender(server);
    const t0 = Date.now();
    const viewerClient = fakeClient(server);
    let refreshes = 0;
    subscribeToGroup(viewerClient, "kupa", () => refreshes++);
    const viewerChannel = viewerClient.channels[0];

    send(t0);
    send(t0 + 1);
    expect(refreshes).toBe(2); // שני פינגים חיים — שני רענונים

    viewerChannel.simulateDrop();
    send(t0 + 2);
    send(t0 + 3);
    send(t0 + 4);
    expect(refreshes).toBe(2); // בזמן הנתק שום דבר לא מגיע

    viewerChannel.simulateRejoin();
    // השחזור מסר את כל החמישה: t0 ו־t0+1 נזרקו ככפילויות, t0+2 הפעיל
    // רענון אחד ושאר המבול נבלע, וסטטוס SUBSCRIBED הוסיף רענון־גיבוי אחד.
    expect(refreshes).toBe(4);
  });

  it("דלוק: חלון שפג — השחזור ריק, אבל רענון־הגיבוי בהצטרפות־מחדש עדיין מכסה", () => {
    process.env[ENV_KEY] = "1";
    const server = new FakeRealtimeServer();
    const send = rawSender(server);
    send(Date.now() - 2 * 60 * 60 * 1000); // נשמר לפני שעתיים — מחוץ לחלון
    const viewerClient = fakeClient(server);
    let refreshes = 0;
    subscribeToGroup(viewerClient, "kupa", () => refreshes++);
    const viewerChannel = viewerClient.channels[0];
    expect(refreshes).toBe(0); // הצטרפות ראשונה: אין שחזור ואין גיבוי (ה־boot קורא מצב)
    viewerChannel.simulateDrop();
    viewerChannel.simulateRejoin();
    expect(refreshes).toBe(1); // רק רענון־הגיבוי — והוא קורא את המצב המלא
  });

  it("דלוק: יותר מ־100 הודעות חסרות — השחזור נחתך למגבלה, והמיזוג+הגיבוי משלימים מהמצב המלא", () => {
    process.env[ENV_KEY] = "1";
    const server = new FakeRealtimeServer();
    const send = rawSender(server);
    const t0 = Date.now();
    for (let i = 0; i < 120; i++) send(t0 + i);
    let refreshes = 0;
    subscribeToGroup(fakeClient(server), "kupa", () => refreshes++);
    // 100 נמסרו בשחזור (המגבלה), התמזגו לרענון אחד שקורא את המצב המלא —
    // כך שגם 20 ההודעות שמעבר למגבלה מכוסות, כי הרענון אינו תלוי־הודעה.
    expect(refreshes).toBe(1);
  });

  it("דלוק: שחזור גולמי מכבד את מגבלת 100 ואת חלון השעה", () => {
    const server = new FakeRealtimeServer();
    const send = rawSender(server);
    const now = Date.now();
    send(now - 2 * 60 * 60 * 1000); // מחוץ לחלון
    for (let i = 0; i < 120; i++) send(now + i);
    const received = [];
    const viewer = fakeClient(server)
      .channel("group:kupa", groupChannelOptions({ enabled: true, now }))
      .on("broadcast", { event: "update" }, (m) => received.push(m));
    viewer.subscribe(() => {});
    expect(received).toHaveLength(REPLAY_LIMIT); // 100 — לא 121 ולא 120
    expect(received.every((m) => isReplayedMessage(m))).toBe(true);
  });

  it("דלוק: גם צד הבעלים עובר דרך השער — כפילויות נזרקות, מבול מתמזג, גיבוי בחיבור־מחדש", () => {
    process.env[ENV_KEY] = "1";
    const server = new FakeRealtimeServer();
    const send = rawSender(server); // פינגים מהשרת (הבוט), כמו בייצור
    const t0 = Date.now();
    const ownerClient = fakeClient(server);
    let refreshes = 0;
    createBroadcaster(ownerClient, "kupa", () => refreshes++);
    const ownerChannel = ownerClient.channels[0];

    send(t0);
    send(t0 + 1);
    expect(refreshes).toBe(2); // שני פינגי שרת חיים

    ownerChannel.simulateDrop();
    send(t0 + 2);
    send(t0 + 3);
    expect(refreshes).toBe(2);

    ownerChannel.simulateRejoin();
    // כמו בצד הצופה: t0/t0+1 נזרקו ככפילויות, t0+2 מיזג את המבול, + גיבוי
    expect(refreshes).toBe(4);
  });

  it("דלוק: סדר הפוך בחיבור־מחדש (SUBSCRIBED לפני מסירת השחזור) מתכנס לאותה ספירה", () => {
    process.env[ENV_KEY] = "1";
    const server = new FakeRealtimeServer();
    const send = rawSender(server);
    const t0 = Date.now();
    const viewerClient = fakeClient(server);
    let refreshes = 0;
    subscribeToGroup(viewerClient, "kupa", () => refreshes++);
    const viewerChannel = viewerClient.channels[0];

    send(t0);
    expect(refreshes).toBe(1);

    viewerChannel.simulateDrop();
    send(t0 + 1);
    send(t0 + 2);
    viewerChannel.simulateRejoinSubscribeFirst();
    // SUBSCRIBED ירה קודם את רענון־הגיבוי, ואז הגיע המבול: t0 נזרק
    // ככפילות, t0+1 הפעיל רענון אחד, t0+2 נבלע בתפס. סך הכול בחיבור־מחדש: 2.
    expect(refreshes).toBe(3);
  });

  it("דלוק: הודעה שמגיעה ל־handler אחרי dispose לא מפעילה רענון", () => {
    process.env[ENV_KEY] = "1";
    const server = new FakeRealtimeServer();
    const viewerClient = fakeClient(server);
    let refreshes = 0;
    const unsub = subscribeToGroup(viewerClient, "kupa", () => refreshes++);
    const viewerChannel = viewerClient.channels[0];
    const handler = viewerChannel.handlers[0];
    unsub(); // dispose — הערוץ הוסר, אבל handler שכבר נמסר עלול עוד לרוץ
    handler({ payload: { at: Date.now() }, meta: {} });
    handler({ payload: { at: Date.now() + 1 }, meta: { replayed: true } });
    expect(refreshes).toBe(0);
  });
});
