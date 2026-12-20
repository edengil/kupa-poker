"use client";

/* ============================================================================
   Error Boundary סביב PokerApp.

   שגיאת רינדור ב־PokerApp לא מפילה את כל הדף: המשתמש רואה מסך שגיאה
   עם כפתור ניסיון חוזר במקום מסך שחור/לבן מת. (במקור חלק מבילד האבחון
   הזמני fix/diag-capture; בילד האבחון הוסר ב־ג.3, גבול השגיאה וה־UX
   שלו נשארים.)
   ============================================================================ */

import React from "react";

export default class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main
        style={{
          minHeight: "60vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: 24,
          textAlign: "center",
          color: "#F3E9D2",
        }}
      >
        <p style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>
          משהו נשבר בטעינה
        </p>
        <button
          type="button"
          onClick={() => this.setState({ failed: false })}
          style={{
            background: "#D9A441",
            color: "#0A2B21",
            border: "none",
            borderRadius: 10,
            padding: "11px 26px",
            fontSize: 15,
            fontWeight: 800,
            cursor: "pointer",
          }}
        >
          נסה שוב
        </button>
      </main>
    );
  }
}
