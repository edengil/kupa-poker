"use client";

import { useEffect } from "react";
import { initHoneybadgerClient } from "@/lib/honeybadgerClient";

/* מאתחל את Honeybadger בדפדפן פעם אחת בטעינת האפליקציה — אותו דפוס
   כמו AnalyticsInit. בלי מפתח ציבורי מוגדר זה no-op גמור. */
export default function HoneybadgerInit() {
  useEffect(() => {
    initHoneybadgerClient();
  }, []);
  return null;
}
