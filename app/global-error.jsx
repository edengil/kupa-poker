"use client";

/* ============================================================================
   מסך השגיאה הגלובלי של Next: מחליף את כל הלייאאוט כששגיאה לא נתפסת
   עולה משורש האפליקציה. עד החיווט הזה לא היה קובץ כזה, אז Next הציג
   את מסך ברירת־המחדל שלו; המסך כאן גנרי ובאותה שפה ויזואלית (רקע כהה),
   בלי שינוי UX מעבר לכך.
   הדיווח ל־Sentry מושער: captureException הוא no-op כשה־SDK לא אותחל
   (כלומר כשאין DSN), כך שבלי הגדרה ההתנהגות זהה להיום.
   ============================================================================ */

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function GlobalError({ error, reset }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="he" dir="rtl">
      <body
        style={{
          margin: 0,
          padding: "48px 24px",
          background: "#0A2B21",
          color: "#F5F1E6",
          fontFamily: "system-ui, -apple-system, Arial, sans-serif",
          textAlign: "center",
        }}
      >
        <h1 style={{ fontSize: "24px", marginBottom: "12px" }}>משהו השתבש</h1>
        <p style={{ opacity: 0.85, marginBottom: "24px" }}>
          אירעה שגיאה בלתי צפויה. אפשר לנסות שוב — הנתונים שלכם שמורים.
        </p>
        <button
          onClick={() => reset()}
          style={{
            padding: "12px 28px",
            fontSize: "16px",
            borderRadius: "999px",
            border: "none",
            cursor: "pointer",
            background: "#F5F1E6",
            color: "#0A2B21",
          }}
        >
          נסו שוב
        </button>
      </body>
    </html>
  );
}
