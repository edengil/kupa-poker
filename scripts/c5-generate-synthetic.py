#!/usr/bin/env python3
"""C5 PoC — יצירת צילומי דמה סינתטיים (PNG) + קובץ אמת־קרקע.
שימוש: python3 scripts/c5-generate-synthetic.py [outDir]
ברירת מחדל: .c5-synthetic/ בתוך העץ (לא נכנס לקומיט).
המקרים מוגדרים ב־lib/paymentProof/syntheticCases.js — נקראים כ־JSON
מתוך קובץ המקרים שמוטמע כאן ידנית? לא: נקראים בהרצת node קצרה כדי
לשמור מקור־אמת אחד. אם node לא זמין, מריצים עם --cases-json.
הרינדור: PIL עם מנוע RAQM (עימוד דו־כיווני תקין לעברית).
כל השמות/סכומים בדויים."""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / ".c5-synthetic"

# גופני Rubik המצורפים לפרויקט (כיסוי מלא: עברית + ספרות + ₪ + לטינית)
FONT_PATH = str(ROOT / "lib/cardFonts/Rubik-Regular.ttf")
FONT_BOLD = str(ROOT / "lib/cardFonts/Rubik-Bold.ttf")

THEMES = {
    "paybox": {"bg": (255, 255, 255), "head": (0, 194, 168), "title": "PayBox"},
    "bit": {"bg": (247, 247, 251), "head": (91, 45, 144), "title": "bit"},
    "bank": {"bg": (253, 253, 248), "head": (26, 79, 156), "title": "בנק"},
}


def load_cases():
    js = (
        "import {SYNTHETIC_CASES, caseLines} from './lib/paymentProof/syntheticCases.js';"
        "console.log(JSON.stringify(SYNTHETIC_CASES.map(c => ({...c, lines: caseLines(c)}))))"
    )
    out = subprocess.run(
        ["node", "--input-type=module", "-e", js],
        cwd=ROOT, capture_output=True, text=True, check=True,
    )
    return json.loads(out.stdout)


def render(case):
    theme = THEMES.get(case["app"], THEMES["paybox"])
    lines = case["lines"]
    w, row_h, head_h = 640, 54, 96
    h = head_h + 30 + row_h * len(lines) + 30
    img = Image.new("RGB", (w, h), theme["bg"])
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, head_h], fill=theme["head"])
    f_title = ImageFont.truetype(FONT_BOLD, 36)
    f_head = ImageFont.truetype(FONT_BOLD, 32)
    f_row = ImageFont.truetype(FONT_PATH, 30)
    d.text((w // 2, head_h // 2), theme["title"], font=f_title, fill=(255, 255, 255),
           anchor="mm", direction="rtl", language="he")
    y = head_h + 30
    for i, line in enumerate(lines):
        d.text((w - 36, y), line, font=f_head if i == 0 else f_row,
               fill=(23, 32, 42), anchor="ra", direction="rtl", language="he")
        y += row_h
    return img


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    truth = []
    for case in load_cases():
        name = f"{case['id']}-{case['app']}.png"
        render(case).save(OUT / name)
        truth.append({
            "id": case["id"], "app": case["app"], "file": name,
            "expected": {"name": case["payerName"], "amount": case["amount"],
                         "currency": "ILS", "date": case["expectedDate"]},
            "noise": case["noise"],
        })
        print("wrote", OUT / name)
    (OUT / "ground-truth.json").write_text(json.dumps(truth, ensure_ascii=False, indent=2))
    print(f"done: {len(truth)} synthetic screenshots in {OUT}")


if __name__ == "__main__":
    main()
