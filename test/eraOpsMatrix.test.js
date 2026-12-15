// @vitest-environment jsdom
/* ============================================================================
   C1 מנה 2 — טסט מטריצה למתאם eraOps (בידוד המודל הכפול potEra/לגאסי).
   אותם קלטי מדגם רצים בשני המסלולים (unit5Era=true/false) דרך ה־hook
   האמיתי, והפלט המלא מושווה מול goldens שצולמו מההתנהגות שלפני הריכוז
   (ערב 5.12 האמיתי, ערב קטן עם מפת חוסר שמורה ותשלום חורג, וערב קופה
   בסגנון 24.10 עם הפקדה בפועל) — נעילה בייטית של ההתנהגות הקיימת:
   יתרות פתיחה (raw + עבודה), winnerNames, יתרות שוטפות, תשלומים מזורעים
   (אחרי אפקט הזריעה), derived, טקסט החלוקה ועיגול סכום ידני
   (eraOps.roundManualAmount — ceil5 בעידן־הקופה, Math.round בלגאסי).
   שינוי כלשהו בפלט = שינוי התנהגות = כשל מכוון של המנה.
   ============================================================================ */
import { describe, it, expect, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

vi.mock("../lib/postToGroup", () => ({ postToGroup: async () => {} }));

import { useSettlementEditorState } from "../components/poker/useSettlementEditorState.js";

const PLAYERS_512 = [
  { name: "עדן גיל", buyin: 200, cashout: "500" },
  { name: "אורן גיל", buyin: 250, cashout: "270" },
  { name: "דוד בני גיל", buyin: 350, cashout: "240" },
  { name: "איציק תפילין", buyin: 100, cashout: "600" },
  { name: "ירין מלאך", buyin: 50, cashout: "620" },
  { name: "קובי סעדה", buyin: 200, cashout: "1000" },
  { name: "דן ינקלויץ", buyin: 150, cashout: "0" },
  { name: "דור לירז", buyin: 200, cashout: "0" },
  { name: "עדן לירז", buyin: 150, cashout: "0" },
];
const FOUR = [
  { id: "m1", from: "אורן גיל", to: "עדן גיל", amount: 50 },
  { id: "m2", from: "אורן גיל", to: "ירין מלאך", amount: 65 },
  { id: "m3", from: "דן ינקלויץ", to: "קובי סעדה", amount: 150 },
  { id: "m4", from: "דוד בני גיל", to: "קובי סעדה", amount: 40 },
];
const PLAYERS_SMALL = [
  { name: "אבי", buyin: 100, cashout: "260" },
  { name: "בני", buyin: 200, cashout: "40" },
  { name: "גדי", buyin: 150, cashout: "300" },
  { name: "דני", buyin: 100, cashout: "0" },
];

const SCENARIOS = {
  potNight512: {
    players: PLAYERS_512,
    cps: 2,
    endedAt: Date.UTC(2026, 11, 5, 22, 48),
    title: "חלוקה 5.12.2026",
    initialPayments: FOUR,
    initialPreferCreditors: ["עדן גיל"],
    initialRoundingDirs: { "דן ינקלויץ": "up" },
    initialShortfall: {},
    potAmount: 83,
    edenName: "עדן גיל",
  },
  smallWithShortfall: {
    players: PLAYERS_SMALL,
    cps: 2,
    endedAt: Date.UTC(2026, 9, 24, 21, 0),
    title: "ערב קטן",
    initialPayments: [
      { id: "p1", from: "בני", to: "אבי", amount: 40 },
      { id: "p2", from: "דני", to: "גדי", amount: 9999 },
      { id: "p3", from: "בני", to: "גדי", amount: 10 },
    ],
    initialPreferCreditors: ["אבי"],
    initialShortfall: { "גדי": 25 },
    potAmount: 0,
    edenName: "אבי",
  },
  potLegacyStyle: {
    players: PLAYERS_512,
    cps: 2,
    endedAt: Date.UTC(2026, 9, 24, 22, 30),
    title: "ערב קופה 24.10",
    initialPayments: [FOUR[0], FOUR[2]],
    initialPreferCreditors: ["עדן גיל"],
    initialShortfall: { "אופיר סנה": 0, "קובי סעדה": 30 },
    potAmount: 93,
    potDepositAmount: 70,
    edenName: "עדן גיל",
  },
};

const ROUND_SAMPLES = [0, 1, 3, 5, 7, 100, 182.4, 183, -2, 0.4];

const EXPECTED = {
  "potNight512": {
    "pot": {
      "rawOpening": {
        "balances": {
          "עדן גיל": 50,
          "אורן גיל": -115,
          "דוד בני גיל": -230,
          "איציק תפילין": 200,
          "ירין מלאך": 260,
          "קובי סעדה": 300,
          "דן ינקלויץ": -150,
          "דור לירז": -200,
          "עדן לירז": -150,
          "קופת חיסכון": 83
        },
        "shortfall": 48,
        "surplus": 0
      },
      "opening": {
        "balances": {
          "עדן גיל": 50,
          "אורן גיל": -115,
          "דוד בני גיל": -230,
          "איציק תפילין": 185,
          "ירין מלאך": 245,
          "קובי סעדה": 280,
          "דן ינקלויץ": -150,
          "דור לירז": -200,
          "עדן לירז": -150,
          "קופת חיסכון": 80
        },
        "shortfall": 45,
        "surplus": 0
      },
      "winnerNames": [
        "איציק תפילין",
        "ירין מלאך",
        "עדן גיל",
        "קובי סעדה"
      ],
      "balances": {
        "עדן גיל": 0,
        "אורן גיל": 0,
        "דוד בני גיל": -190,
        "איציק תפילין": 185,
        "ירין מלאך": 180,
        "קובי סעדה": 90,
        "דן ינקלויץ": 0,
        "דור לירז": -200,
        "עדן לירז": -150,
        "קופת חיסכון": 80
      },
      "manualPayments": [
        {
          "id": "m1",
          "from": "אורן גיל",
          "to": "עדן גיל",
          "amount": 50
        },
        {
          "id": "m2",
          "from": "אורן גיל",
          "to": "ירין מלאך",
          "amount": 65
        },
        {
          "id": "m3",
          "from": "דן ינקלויץ",
          "to": "קובי סעדה",
          "amount": 150
        },
        {
          "id": "m4",
          "from": "דוד בני גיל",
          "to": "קובי סעדה",
          "amount": 40
        }
      ],
      "derived": {
        "transfers": [
          {
            "from": "אורן גיל",
            "to": "עדן גיל",
            "amount": 50,
            "manual": true
          },
          {
            "from": "אורן גיל",
            "to": "ירין מלאך",
            "amount": 65,
            "manual": true
          },
          {
            "from": "דן ינקלויץ",
            "to": "קובי סעדה",
            "amount": 150,
            "manual": true
          },
          {
            "from": "דוד בני גיל",
            "to": "קובי סעדה",
            "amount": 40,
            "manual": true
          },
          {
            "from": "דור לירז ועדן לירז",
            "to": "קובי סעדה",
            "amount": 90,
            "joint": true,
            "fromSplit": {
              "דור לירז": 50,
              "עדן לירז": 40
            }
          },
          {
            "from": "דור לירז ועדן לירז",
            "to": "ירין מלאך",
            "amount": 180,
            "joint": true,
            "fromSplit": {
              "דור לירז": 105,
              "עדן לירז": 75
            }
          },
          {
            "from": "דוד בני גיל",
            "to": "איציק תפילין",
            "amount": 185
          },
          {
            "from": "דור לירז ועדן לירז",
            "to": "קופת חיסכון",
            "amount": 80,
            "joint": true,
            "fromSplit": {
              "דור לירז": 45,
              "עדן לירז": 35
            },
            "pot": true
          },
          {
            "from": "דוד בני גיל",
            "to": "עדן גיל",
            "amount": 5,
            "residual": true
          }
        ],
        "shortfall": {},
        "nets": [
          {
            "name": "עדן גיל",
            "net": 0,
            "raw": 0
          },
          {
            "name": "אורן גיל",
            "net": 0,
            "raw": 0
          },
          {
            "name": "דוד בני גיל",
            "net": -190,
            "raw": -190
          },
          {
            "name": "איציק תפילין",
            "net": 185,
            "raw": 185
          },
          {
            "name": "ירין מלאך",
            "net": 180,
            "raw": 180
          },
          {
            "name": "קובי סעדה",
            "net": 90,
            "raw": 90
          },
          {
            "name": "דן ינקלויץ",
            "net": 0,
            "raw": 0
          },
          {
            "name": "דור לירז",
            "net": -200,
            "raw": -200
          },
          {
            "name": "עדן לירז",
            "net": -150,
            "raw": -150
          }
        ],
        "basis": "[2,[{\"name\":\"עדן גיל\",\"buyin\":200,\"cashout\":\"500\"},{\"name\":\"אורן גיל\",\"buyin\":250,\"cashout\":\"270\"},{\"name\":\"דוד בני גיל\",\"buyin\":350,\"cashout\":\"240\"},{\"name\":\"איציק תפילין\",\"buyin\":100,\"cashout\":\"600\"},{\"name\":\"ירין מלאך\",\"buyin\":50,\"cashout\":\"620\"},{\"name\":\"קובי סעדה\",\"buyin\":200,\"cashout\":\"1000\"},{\"name\":\"דן ינקלויץ\",\"buyin\":150,\"cashout\":\"0\"},{\"name\":\"דור לירז\",\"buyin\":200,\"cashout\":\"0\"},{\"name\":\"עדן לירז\",\"buyin\":150,\"cashout\":\"0\"}]]",
        "manualPayments": [
          {
            "id": "m1",
            "from": "אורן גיל",
            "to": "עדן גיל",
            "amount": 50
          },
          {
            "id": "m2",
            "from": "אורן גיל",
            "to": "ירין מלאך",
            "amount": 65
          },
          {
            "id": "m3",
            "from": "דן ינקלויץ",
            "to": "קובי סעדה",
            "amount": 150
          },
          {
            "id": "m4",
            "from": "דוד בני גיל",
            "to": "קובי סעדה",
            "amount": 40
          }
        ],
        "preferCreditors": [
          "עדן גיל"
        ],
        "roundingDirs": {
          "דן ינקלויץ": "up"
        },
        "shortfallTotal": 0,
        "balances": {
          "עדן גיל": 0,
          "אורן גיל": 0,
          "דוד בני גיל": -190,
          "איציק תפילין": 185,
          "ירין מלאך": 180,
          "קובי סעדה": 90,
          "דן ינקלויץ": 0,
          "דור לירז": -200,
          "עדן לירז": -150,
          "קופת חיסכון": 80
        },
        "remaining": {
          "transfers": [
            {
              "from": "דור לירז ועדן לירז",
              "to": "קובי סעדה",
              "amount": 90,
              "joint": true,
              "fromSplit": {
                "דור לירז": 50,
                "עדן לירז": 40
              }
            },
            {
              "from": "דור לירז ועדן לירז",
              "to": "ירין מלאך",
              "amount": 180,
              "joint": true,
              "fromSplit": {
                "דור לירז": 105,
                "עדן לירז": 75
              }
            },
            {
              "from": "דוד בני גיל",
              "to": "איציק תפילין",
              "amount": 185
            },
            {
              "from": "דור לירז ועדן לירז",
              "to": "קופת חיסכון",
              "amount": 80,
              "joint": true,
              "fromSplit": {
                "דור לירז": 45,
                "עדן לירז": 35
              },
              "pot": true
            },
            {
              "from": "דוד בני גיל",
              "to": "עדן גיל",
              "amount": 5,
              "residual": true
            }
          ],
          "shortfall": 0,
          "nets": [
            {
              "name": "עדן גיל",
              "net": 0,
              "raw": 0
            },
            {
              "name": "אורן גיל",
              "net": 0,
              "raw": 0
            },
            {
              "name": "דוד בני גיל",
              "net": -190,
              "raw": -190
            },
            {
              "name": "איציק תפילין",
              "net": 185,
              "raw": 185
            },
            {
              "name": "ירין מלאך",
              "net": 180,
              "raw": 180
            },
            {
              "name": "קובי סעדה",
              "net": 90,
              "raw": 90
            },
            {
              "name": "דן ינקלויץ",
              "net": 0,
              "raw": 0
            },
            {
              "name": "דור לירז",
              "net": -200,
              "raw": -200
            },
            {
              "name": "עדן לירז",
              "net": -150,
              "raw": -150
            }
          ]
        },
        "opening": [
          {
            "name": "עדן גיל",
            "net": 55
          },
          {
            "name": "אורן גיל",
            "net": -115
          },
          {
            "name": "דוד בני גיל",
            "net": -230
          },
          {
            "name": "איציק תפילין",
            "net": 185
          },
          {
            "name": "ירין מלאך",
            "net": 245
          },
          {
            "name": "קובי סעדה",
            "net": 280
          },
          {
            "name": "דן ינקלויץ",
            "net": -150
          },
          {
            "name": "דור לירז",
            "net": -200
          },
          {
            "name": "עדן לירז",
            "net": -150
          },
          {
            "name": "קופת חיסכון",
            "net": 80
          }
        ],
        "potFunded": 80,
        "potPlanned": 80,
        "potFraction": 3,
        "hiddenResidualCredit": 0
      },
      "settlementText": "06/12/2026 · חלוקה\n\nאורן גיל מעבירה 50 לעדן גיל\nאורן גיל מעבירה 65 לירין מלאך\nדן ינקלויץ מעביר 150 לקובי סעדה\nדוד בני גיל מעביר 40 לקובי סעדה\nדור לירז ועדן לירז מעבירים 90 לקובי סעדה\nדור לירז ועדן לירז מעבירים 180 לירין מלאך\nדוד בני גיל מעביר 185 לאיציק תפילין\nדוד בני גיל מעביר 5 לעדן גיל\n\n💵 עדן גיל מקבל פייבוקס או מזומן בלבד",
      "roundSamples": [
        0,
        5,
        5,
        5,
        10,
        100,
        185,
        185,
        0,
        5
      ]
    },
    "legacy": {
      "rawOpening": {
        "balances": {
          "עדן גיל": 50,
          "אורן גיל": -115,
          "דוד בני גיל": -230,
          "איציק תפילין": 200,
          "ירין מלאך": 260,
          "קובי סעדה": 300,
          "דן ינקלויץ": -150,
          "דור לירז": -200,
          "עדן לירז": -150
        },
        "shortfall": 0,
        "surplus": 35
      },
      "opening": {
        "balances": {
          "עדן גיל": 50,
          "אורן גיל": -115,
          "דוד בני גיל": -230,
          "איציק תפילין": 187,
          "ירין מלאך": 244,
          "קובי סעדה": 281,
          "דן ינקלויץ": -150,
          "דור לירז": -200,
          "עדן לירז": -150,
          "קופת חיסכון": 83
        },
        "shortfall": 48,
        "surplus": 0
      },
      "winnerNames": [
        "איציק תפילין",
        "ירין מלאך",
        "עדן גיל",
        "קובי סעדה"
      ],
      "balances": {
        "עדן גיל": 0,
        "אורן גיל": 0,
        "דוד בני גיל": -190,
        "איציק תפילין": 187,
        "ירין מלאך": 179,
        "קובי סעדה": 91,
        "דן ינקלויץ": 0,
        "דור לירז": -200,
        "עדן לירז": -150,
        "קופת חיסכון": 83
      },
      "manualPayments": [
        {
          "id": "m1",
          "from": "אורן גיל",
          "to": "עדן גיל",
          "amount": 50
        },
        {
          "id": "m2",
          "from": "אורן גיל",
          "to": "ירין מלאך",
          "amount": 65
        },
        {
          "id": "m3",
          "from": "דן ינקלויץ",
          "to": "קובי סעדה",
          "amount": 150
        },
        {
          "id": "m4",
          "from": "דוד בני גיל",
          "to": "קובי סעדה",
          "amount": 40
        }
      ],
      "derived": null,
      "settlementText": "06/12/2026 · חלוקה\n\nאורן גיל מעבירה 50 לעדן גיל\nאורן גיל מעבירה 65 לירין מלאך\nדן ינקלויץ מעביר 150 לקובי סעדה\nדוד בני גיל מעביר 40 לקובי סעדה\nדור לירז ועדן לירז מעבירים 91 לקובי סעדה\nדור לירז ועדן לירז מעבירים 176 לירין מלאך\nדוד בני גיל מעביר 187 לאיציק תפילין\nדוד בני גיל מעביר 3 לירין מלאך\n\n💵 עדן גיל מקבל פייבוקס או מזומן בלבד",
      "roundSamples": [
        0,
        1,
        3,
        5,
        7,
        100,
        182,
        183,
        -2,
        0
      ]
    }
  },
  "smallWithShortfall": {
    "pot": {
      "rawOpening": {
        "balances": {
          "אבי": 30,
          "בני": -180,
          "גדי": 0,
          "דני": -100
        },
        "shortfall": 0,
        "surplus": 250
      },
      "opening": {
        "balances": {
          "אבי": 30,
          "בני": -180,
          "גדי": 0,
          "דני": -100
        },
        "shortfall": 0,
        "surplus": 250
      },
      "winnerNames": [
        "אבי"
      ],
      "balances": {
        "אבי": 30,
        "בני": -180,
        "גדי": 0,
        "דני": -100
      },
      "manualPayments": [],
      "derived": {
        "transfers": [
          {
            "from": "בני",
            "to": "אבי",
            "amount": 30
          },
          {
            "from": "בני",
            "to": "עודף ערב",
            "amount": 150,
            "residual": true
          },
          {
            "from": "דני",
            "to": "עודף ערב",
            "amount": 100,
            "residual": true
          }
        ],
        "shortfall": {
          "גדי": 25
        },
        "nets": [
          {
            "name": "אבי",
            "net": 30,
            "raw": 30
          },
          {
            "name": "בני",
            "net": -180,
            "raw": -180
          },
          {
            "name": "גדי",
            "net": 0,
            "raw": 0
          },
          {
            "name": "דני",
            "net": -100,
            "raw": -100
          }
        ],
        "basis": "[2,[{\"name\":\"אבי\",\"buyin\":100,\"cashout\":\"260\"},{\"name\":\"בני\",\"buyin\":200,\"cashout\":\"40\"},{\"name\":\"גדי\",\"buyin\":150,\"cashout\":\"300\"},{\"name\":\"דני\",\"buyin\":100,\"cashout\":\"0\"}]]",
        "manualPayments": [],
        "preferCreditors": [
          "אבי"
        ],
        "roundingDirs": {},
        "shortfallTotal": 25,
        "balances": {
          "אבי": 30,
          "בני": -180,
          "גדי": 0,
          "דני": -100
        },
        "remaining": {
          "transfers": [
            {
              "from": "בני",
              "to": "אבי",
              "amount": 30
            },
            {
              "from": "בני",
              "to": "עודף ערב",
              "amount": 150,
              "residual": true
            },
            {
              "from": "דני",
              "to": "עודף ערב",
              "amount": 100,
              "residual": true
            }
          ],
          "shortfall": 0,
          "nets": [
            {
              "name": "אבי",
              "net": 30,
              "raw": 30
            },
            {
              "name": "בני",
              "net": -180,
              "raw": -180
            },
            {
              "name": "גדי",
              "net": 0,
              "raw": 0
            },
            {
              "name": "דני",
              "net": -100,
              "raw": -100
            }
          ]
        },
        "opening": [
          {
            "name": "אבי",
            "net": 30
          },
          {
            "name": "בני",
            "net": -180
          },
          {
            "name": "גדי",
            "net": 0
          },
          {
            "name": "דני",
            "net": -100
          }
        ],
        "potFunded": 0,
        "potPlanned": 0,
        "potFraction": 0,
        "hiddenResidualCredit": 0
      },
      "settlementText": "25/10/2026 · חלוקה\n\nבני מעביר 30 לאבי",
      "roundSamples": [
        0,
        5,
        5,
        5,
        10,
        100,
        185,
        185,
        0,
        5
      ]
    },
    "legacy": {
      "rawOpening": {
        "balances": {
          "אבי": 30,
          "בני": -180,
          "גדי": 0,
          "דני": -100
        },
        "shortfall": 0,
        "surplus": 250
      },
      "opening": {
        "balances": {
          "אבי": 30,
          "בני": -180,
          "גדי": 0,
          "דני": -100
        },
        "shortfall": 0,
        "surplus": 250
      },
      "winnerNames": [
        "אבי"
      ],
      "balances": {
        "אבי": 30,
        "בני": -180,
        "גדי": 0,
        "דני": -100
      },
      "manualPayments": [],
      "derived": null,
      "settlementText": "25/10/2026 · חלוקה\n\nבני מעביר 30 לאבי",
      "roundSamples": [
        0,
        1,
        3,
        5,
        7,
        100,
        182,
        183,
        -2,
        0
      ]
    }
  },
  "potLegacyStyle": {
    "pot": {
      "rawOpening": {
        "balances": {
          "עדן גיל": 50,
          "אורן גיל": -115,
          "דוד בני גיל": -230,
          "איציק תפילין": 200,
          "ירין מלאך": 260,
          "קובי סעדה": 300,
          "דן ינקלויץ": -150,
          "דור לירז": -200,
          "עדן לירז": -150,
          "קופת חיסכון": 93
        },
        "shortfall": 58,
        "surplus": 0
      },
      "opening": {
        "balances": {
          "עדן גיל": 50,
          "אורן גיל": -115,
          "דוד בני גיל": -230,
          "איציק תפילין": 200,
          "ירין מלאך": 260,
          "קובי סעדה": 270,
          "דן ינקלויץ": -150,
          "דור לירז": -200,
          "עדן לירז": -150,
          "קופת חיסכון": 70
        },
        "shortfall": 35,
        "surplus": 0
      },
      "winnerNames": [
        "איציק תפילין",
        "ירין מלאך",
        "עדן גיל",
        "קובי סעדה"
      ],
      "balances": {
        "עדן גיל": 0,
        "אורן גיל": -65,
        "דוד בני גיל": -230,
        "איציק תפילין": 200,
        "ירין מלאך": 260,
        "קובי סעדה": 120,
        "דן ינקלויץ": 0,
        "דור לירז": -200,
        "עדן לירז": -150,
        "קופת חיסכון": 70
      },
      "manualPayments": [
        {
          "id": "m1",
          "from": "אורן גיל",
          "to": "עדן גיל",
          "amount": 50
        },
        {
          "id": "m3",
          "from": "דן ינקלויץ",
          "to": "קובי סעדה",
          "amount": 150
        }
      ],
      "derived": {
        "transfers": [
          {
            "from": "אורן גיל",
            "to": "עדן גיל",
            "amount": 50,
            "manual": true
          },
          {
            "from": "דן ינקלויץ",
            "to": "קובי סעדה",
            "amount": 150,
            "manual": true
          },
          {
            "from": "דור לירז ועדן לירז",
            "to": "קובי סעדה",
            "amount": 120,
            "joint": true,
            "fromSplit": {
              "דור לירז": 70,
              "עדן לירז": 50
            }
          },
          {
            "from": "דור לירז ועדן לירז",
            "to": "איציק תפילין",
            "amount": 160,
            "joint": true,
            "fromSplit": {
              "דור לירז": 90,
              "עדן לירז": 70
            }
          },
          {
            "from": "דוד בני גיל",
            "to": "ירין מלאך",
            "amount": 230
          },
          {
            "from": "אורן גיל",
            "to": "איציק תפילין",
            "amount": 40
          },
          {
            "from": "אורן גיל",
            "to": "ירין מלאך",
            "amount": 25
          },
          {
            "from": "דור לירז ועדן לירז",
            "to": "קופת חיסכון",
            "amount": 70,
            "joint": true,
            "fromSplit": {
              "דור לירז": 40,
              "עדן לירז": 30
            },
            "pot": true
          }
        ],
        "shortfall": {
          "קובי סעדה": 30
        },
        "nets": [
          {
            "name": "עדן גיל",
            "net": 0,
            "raw": 0
          },
          {
            "name": "אורן גיל",
            "net": -65,
            "raw": -65
          },
          {
            "name": "דוד בני גיל",
            "net": -230,
            "raw": -230
          },
          {
            "name": "איציק תפילין",
            "net": 200,
            "raw": 200
          },
          {
            "name": "ירין מלאך",
            "net": 255,
            "raw": 260
          },
          {
            "name": "קובי סעדה",
            "net": 120,
            "raw": 120
          },
          {
            "name": "דן ינקלויץ",
            "net": 0,
            "raw": 0
          },
          {
            "name": "דור לירז",
            "net": -200,
            "raw": -200
          },
          {
            "name": "עדן לירז",
            "net": -150,
            "raw": -150
          },
          {
            "name": "קופת חיסכון",
            "net": 70,
            "raw": 70
          }
        ],
        "basis": "[2,[{\"name\":\"עדן גיל\",\"buyin\":200,\"cashout\":\"500\"},{\"name\":\"אורן גיל\",\"buyin\":250,\"cashout\":\"270\"},{\"name\":\"דוד בני גיל\",\"buyin\":350,\"cashout\":\"240\"},{\"name\":\"איציק תפילין\",\"buyin\":100,\"cashout\":\"600\"},{\"name\":\"ירין מלאך\",\"buyin\":50,\"cashout\":\"620\"},{\"name\":\"קובי סעדה\",\"buyin\":200,\"cashout\":\"1000\"},{\"name\":\"דן ינקלויץ\",\"buyin\":150,\"cashout\":\"0\"},{\"name\":\"דור לירז\",\"buyin\":200,\"cashout\":\"0\"},{\"name\":\"עדן לירז\",\"buyin\":150,\"cashout\":\"0\"}]]",
        "manualPayments": [
          {
            "id": "m1",
            "from": "אורן גיל",
            "to": "עדן גיל",
            "amount": 50
          },
          {
            "id": "m3",
            "from": "דן ינקלויץ",
            "to": "קובי סעדה",
            "amount": 150
          }
        ],
        "preferCreditors": [
          "עדן גיל"
        ],
        "roundingDirs": {},
        "shortfallTotal": 30,
        "balances": {
          "עדן גיל": 0,
          "אורן גיל": -65,
          "דוד בני גיל": -230,
          "איציק תפילין": 200,
          "ירין מלאך": 260,
          "קובי סעדה": 120,
          "דן ינקלויץ": 0,
          "דור לירז": -200,
          "עדן לירז": -150,
          "קופת חיסכון": 70
        },
        "remaining": {
          "transfers": [
            {
              "from": "דור לירז ועדן לירז",
              "to": "קובי סעדה",
              "amount": 120,
              "joint": true,
              "fromSplit": {
                "דור לירז": 70,
                "עדן לירז": 50
              }
            },
            {
              "from": "דור לירז ועדן לירז",
              "to": "איציק תפילין",
              "amount": 160,
              "joint": true,
              "fromSplit": {
                "דור לירז": 90,
                "עדן לירז": 70
              }
            },
            {
              "from": "דוד בני גיל",
              "to": "ירין מלאך",
              "amount": 230
            },
            {
              "from": "אורן גיל",
              "to": "איציק תפילין",
              "amount": 40
            },
            {
              "from": "אורן גיל",
              "to": "ירין מלאך",
              "amount": 25
            },
            {
              "from": "דור לירז ועדן לירז",
              "to": "קופת חיסכון",
              "amount": 70,
              "joint": true,
              "fromSplit": {
                "דור לירז": 40,
                "עדן לירז": 30
              },
              "pot": true
            }
          ],
          "shortfall": 5,
          "nets": [
            {
              "name": "עדן גיל",
              "net": 0,
              "raw": 0
            },
            {
              "name": "אורן גיל",
              "net": -65,
              "raw": -65
            },
            {
              "name": "דוד בני גיל",
              "net": -230,
              "raw": -230
            },
            {
              "name": "איציק תפילין",
              "net": 200,
              "raw": 200
            },
            {
              "name": "ירין מלאך",
              "net": 255,
              "raw": 260
            },
            {
              "name": "קובי סעדה",
              "net": 120,
              "raw": 120
            },
            {
              "name": "דן ינקלויץ",
              "net": 0,
              "raw": 0
            },
            {
              "name": "דור לירז",
              "net": -200,
              "raw": -200
            },
            {
              "name": "עדן לירז",
              "net": -150,
              "raw": -150
            },
            {
              "name": "קופת חיסכון",
              "net": 70,
              "raw": 70
            }
          ]
        },
        "opening": [
          {
            "name": "עדן גיל",
            "net": 50
          },
          {
            "name": "אורן גיל",
            "net": -115
          },
          {
            "name": "דוד בני גיל",
            "net": -230
          },
          {
            "name": "איציק תפילין",
            "net": 200
          },
          {
            "name": "ירין מלאך",
            "net": 255
          },
          {
            "name": "קובי סעדה",
            "net": 270
          },
          {
            "name": "דן ינקלויץ",
            "net": -150
          },
          {
            "name": "דור לירז",
            "net": -200
          },
          {
            "name": "עדן לירז",
            "net": -150
          },
          {
            "name": "קופת חיסכון",
            "net": 70
          }
        ],
        "potFunded": 70,
        "potPlanned": 70,
        "potFraction": 0,
        "hiddenResidualCredit": 0
      },
      "settlementText": "25/10/2026 · חלוקה\n\nאורן גיל מעבירה 50 לעדן גיל\nדן ינקלויץ מעביר 150 לקובי סעדה\nדור לירז ועדן לירז מעבירים 120 לקובי סעדה\nדור לירז ועדן לירז מעבירים 160 לאיציק תפילין\nדוד בני גיל מעביר 230 לירין מלאך\nאורן גיל מעבירה 40 לאיציק תפילין\nאורן גיל מעבירה 25 לירין מלאך\n\n⚠️ חסרו 5₪ · חולקו בין המרוויחים לפי גודל הזכייה\n\n💵 עדן גיל מקבל פייבוקס או מזומן בלבד",
      "roundSamples": [
        0,
        5,
        5,
        5,
        10,
        100,
        185,
        185,
        0,
        5
      ]
    },
    "legacy": {
      "rawOpening": {
        "balances": {
          "עדן גיל": 50,
          "אורן גיל": -115,
          "דוד בני גיל": -230,
          "איציק תפילין": 200,
          "ירין מלאך": 260,
          "קובי סעדה": 300,
          "דן ינקלויץ": -150,
          "דור לירז": -200,
          "עדן לירז": -150
        },
        "shortfall": 0,
        "surplus": 35
      },
      "opening": {
        "balances": {
          "עדן גיל": 50,
          "אורן גיל": -115,
          "דוד בני גיל": -230,
          "איציק תפילין": 200,
          "ירין מלאך": 260,
          "קובי סעדה": 270,
          "דן ינקלויץ": -150,
          "דור לירז": -200,
          "עדן לירז": -150,
          "קופת חיסכון": 70
        },
        "shortfall": 35,
        "surplus": 0
      },
      "winnerNames": [
        "איציק תפילין",
        "ירין מלאך",
        "עדן גיל",
        "קובי סעדה"
      ],
      "balances": {
        "עדן גיל": 0,
        "אורן גיל": -65,
        "דוד בני גיל": -230,
        "איציק תפילין": 200,
        "ירין מלאך": 260,
        "קובי סעדה": 120,
        "דן ינקלויץ": 0,
        "דור לירז": -200,
        "עדן לירז": -150,
        "קופת חיסכון": 70
      },
      "manualPayments": [
        {
          "id": "m1",
          "from": "אורן גיל",
          "to": "עדן גיל",
          "amount": 50
        },
        {
          "id": "m3",
          "from": "דן ינקלויץ",
          "to": "קובי סעדה",
          "amount": 150
        }
      ],
      "derived": null,
      "settlementText": "25/10/2026 · חלוקה\n\nאורן גיל מעבירה 50 לעדן גיל\nדן ינקלויץ מעביר 150 לקובי סעדה\nדור לירז ועדן לירז מעבירים 119 לקובי סעדה\nדור לירז ועדן לירז מעבירים 161 לאיציק תפילין\nדוד בני גיל מעביר 230 לירין מלאך\nאורן גיל מעבירה 37 לאיציק תפילין\nאורן גיל מעבירה 28 לירין מלאך\n\n⚠️ חסרו 5₪ · חולקו בין המרוויחים לפי גודל הזכייה\n\n💵 עדן גיל מקבל פייבוקס או מזומן בלבד",
      "roundSamples": [
        0,
        1,
        3,
        5,
        7,
        100,
        182,
        183,
        -2,
        0
      ]
    }
  }
};

let captured;
function Probe(props) {
  captured = useSettlementEditorState(props);
  return null;
}

async function runHook(props) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Probe, { ...props, onChange: () => {} }));
  });
  const out = captured;
  await act(async () => root.unmount());
  container.remove();
  return out;
}

const snap = (v) => JSON.parse(JSON.stringify(v ?? null));

describe("eraOps — מטריצת potEra × לגאסי (נעילת התנהגות מנה 2)", () => {
  for (const [name, base] of Object.entries(SCENARIOS)) {
    for (const era of ["pot", "legacy"]) {
      it(`${name} / ${era}: פלט מלא זהה ל־golden שלפני הריכוז`, async () => {
        const out = await runHook({ ...base, unit5Era: era === "pot" });
        expect(out.potEra).toBe(era === "pot");
        expect(typeof out.eraOps?.roundManualAmount).toBe("function");
        const actual = {
          rawOpening: snap(out.rawOpening),
          opening: snap(out.opening),
          winnerNames: snap(out.winnerNames),
          balances: snap(out.balances),
          manualPayments: snap(out.manualPayments),
          derived: snap(out.derived),
          settlementText: out.settlementText,
          /* snap מנרמל גם ‎-0 ← 0, כמו לכידת ה־golden (JSON לא מייצג ‎-0;
             ceil5(-2) הוא ‎-0 בשני המימושים, לפני הריכוז ואחריו) */
          roundSamples: snap(ROUND_SAMPLES.map((n) => out.eraOps.roundManualAmount(n))),
        };
        expect(actual).toEqual(EXPECTED[name][era]);
      });
    }
  }
});
