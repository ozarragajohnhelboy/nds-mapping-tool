#!/usr/bin/env python3
"""Generate simple GitHub step summaries from JSON security scan reports."""

import json
import sys
from pathlib import Path


def semgrep_guard(report_path: Path, summary_path: Path) -> int:
    with report_path.open("r", encoding="utf-8") as f:
        data = json.load(f)

    error_count = sum(
        1
        for item in data.get("results", [])
        if item.get("check_id") and item.get("severity") == "ERROR"
    )

    with summary_path.open("a", encoding="utf-8") as summary:
        summary.write("## Semgrep Guard\n")
        summary.write(f"- ERROR findings: {error_count}\n")
        summary.write(f"- Report: {report_path}\n")

    return error_count


def semgrep_summary(report_path: Path, summary_path: Path, title: str, mode: str) -> int:
    with report_path.open("r", encoding="utf-8") as f:
        data = json.load(f)

    results = data.get("results", [])
    total = len(results)
    errors = sum(1 for item in results if item.get("severity") == "ERROR")
    warnings = sum(1 for item in results if item.get("severity") == "WARNING")

    with summary_path.open("a", encoding="utf-8") as summary:
        summary.write(f"## {title}\n")
        summary.write(f"- Total findings: {total}\n")
        summary.write(f"- ERROR findings: {errors}\n")
        summary.write(f"- WARNING findings: {warnings}\n")
        summary.write(f"- Report: {report_path}\n")

    return 0


def trivy_summary(report_path: Path, summary_path: Path) -> int:
    with report_path.open("r", encoding="utf-8") as f:
        data = json.load(f)

    vulnerabilities = data.get("Results", [])
    count = 0
    for result in vulnerabilities:
        count += len(result.get("Vulnerabilities", []))

    with summary_path.open("a", encoding="utf-8") as summary:
        summary.write("## Trivy Summary\n")
        summary.write(f"- Vulnerabilities found: {count}\n")
        summary.write(f"- Report: {report_path}\n")

    return count


def main() -> int:
    if len(sys.argv) < 4:
        print("Usage: security_summary.py <mode> <report_path> <summary_path> [title] [level]")
        return 1

    mode = sys.argv[1]
    report_path = Path(sys.argv[2])
    summary_path = Path(sys.argv[3])

    if mode == "semgrep-guard":
        return semgrep_guard(report_path, summary_path)
    if mode == "semgrep-summary":
        if len(sys.argv) < 6:
            print("Usage: security_summary.py semgrep-summary <report_path> <summary_path> <title> <quality|blocking>")
            return 1
        title = sys.argv[4]
        return semgrep_summary(report_path, summary_path, title, sys.argv[5])
    if mode == "trivy-summary":
        return trivy_summary(report_path, summary_path)

    print(f"Unknown mode: {mode}")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
