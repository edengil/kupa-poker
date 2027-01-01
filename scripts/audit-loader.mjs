/**
 * מטען רזולוציה לסקריפט ביקורת־הערב (scripts/audit-night.mjs) בלבד.
 *
 * קוד ה־lib של הריפו כתוב בסגנון bundler: ייבואים יחסיים בלי סיומת
 * ("./paymentValidation", "./poker/helpers") וקובץ TS אחד בשרשרת
 * (lib/settlement.ts). ‏Node לא פותר אותם לבד — ההוק הזה מנסה את
 * הסיומות .js/.ts/.mjs כשיש קובץ כזה על הדיסק. לא משנה שום התנהגות:
 * רק מאתר את אותו קובץ שה־bundler היה מאתר.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    try {
      return await nextResolve(specifier, context);
    } catch {
      for (const ext of [".js", ".ts", ".mjs"]) {
        const url = new URL(specifier + ext, context.parentURL);
        if (existsSync(fileURLToPath(url))) {
          return { url: url.href, shortCircuit: true };
        }
      }
      throw new Error(`audit-loader: cannot resolve ${specifier}`);
    }
  }
  return nextResolve(specifier, context);
}
