#!/usr/bin/env python3
"""
Updates Otakufy's README.md MathJax color palette to match the active seasonal theme
from web/src/styles/themes.css (contrast-calibrated for GitHub Light & Dark).
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import re
from pathlib import Path

SEASONS = {
    "spring": {"primary": "#D94676", "secondary": "#FB7185", "anchor": "#10B981"},
    "early_summer": {"primary": "#0EA5E9", "secondary": "#38BDF8", "anchor": "#10B981"},
    "late_summer": {"primary": "#10B981", "secondary": "#34D399", "anchor": "#0EA5E9"},
    "autumn": {"primary": "#F59E0B", "secondary": "#FB923C", "anchor": "#10B981"},
    "winter": {"primary": "#8B5CF6", "secondary": "#A78BFA", "anchor": "#38BDF8"},
}


def detect_season(now: datetime | None = None) -> str:
    dt = now or datetime.now(timezone.utc)
    m, d = dt.month, dt.day
    if m in (3, 4, 5):
        return "spring"
    if m == 6 or (m == 7 and d < 15):
        return "early_summer"
    if (m == 7 and d >= 15) or m == 8:
        return "late_summer"
    if m in (9, 10, 11):
        return "autumn"
    return "winter"


def validate_mathjax(content: str) -> None:
    math_pattern = re.compile(r"(?<!\$)\$(?!\$)(.*?)(?<!\$)\$(?!\$)")
    for idx, line in enumerate(content.splitlines(), start=1):
        for match in math_pattern.finditer(line):
            expr = match.group(1)
            if expr.startswith(" ") or expr.endswith(" "):
                raise ValueError(f"Line {idx}: Boundary whitespace in math block")
            if "&" in expr or "%" in expr or "<" in expr or ">" in expr:
                raise ValueError(f"Line {idx}: Disallowed character in math block: {expr}")
            if "_" in expr and "\\_" not in expr:
                raise ValueError(f"Line {idx}: Unescaped underscore in math block: {expr}")


def apply_season(readme_path: Path, season: str) -> bool:
    palette = SEASONS[season]
    original = readme_path.read_text(encoding="utf-8")
    updated_lines = []

    color_rx = re.compile(r"(\\color\{)#[0-9A-Fa-f]{6}(\})")
    for line in original.splitlines():
        if line.startswith("## ") and "\\color{" in line:
            line = color_rx.sub(rf"\g<1>{palette['primary']}\g<2>", line)
        elif line.startswith("### ") and "\\color{" in line:
            line = color_rx.sub(rf"\g<1>{palette['secondary']}\g<2>", line)
        elif line.lstrip().startswith("- $\\color{"):
            line = color_rx.sub(rf"\g<1>{palette['anchor']}\g<2>", line)
        updated_lines.append(line)

    updated = "\n".join(updated_lines) + ("\n" if original.endswith("\n") else "")
    validate_mathjax(updated)
    if updated == original:
        return False
    readme_path.write_text(updated, encoding="utf-8")
    return True


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--season", choices=["auto", *SEASONS.keys()], default="auto")
    parser.add_argument("--readme", type=Path, default=Path("README.md"))
    args = parser.parse_args()

    season = detect_season() if args.season == "auto" else args.season
    changed = apply_season(args.readme, season)
    print(f"Season={season} palette={SEASONS[season]} changed={changed}")


if __name__ == "__main__":
    main()
