#!/usr/bin/env python3
"""Generate GitHub step summaries from Semgrep/Trivy JSON reports.

PR Guard steps capture stdout as an integer count, so blocking modes must
print that count and nothing else.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


def safe_text(value: str | None, max_len: int = 180) -> str:
    text = (value or "").replace("\n", " ").replace("|", "\\|").strip()
    if len(text) > max_len:
        return text[: max_len - 3] + "..."
    return text


def semgrep_findings(report: dict) -> list:
    return (report or {}).get("results", [])


def finding_severity(finding: dict) -> str:
    # Semgrep JSON nests severity under extra.severity
    return ((finding.get("extra") or {}).get("severity") or "").upper()


def append_semgrep_guard(report_path: Path, summary_path: Path) -> None:
    with report_path.open(encoding="utf-8") as fh:
        report = json.load(fh)

    errors = [
        finding
        for finding in semgrep_findings(report)
        if finding_severity(finding) == "ERROR"
    ]

    with summary_path.open("a", encoding="utf-8") as out:
        out.write("## Semgrep PR Guard\n")
        out.write(f"- ERROR findings: {len(errors)}\n")
        if errors:
            out.write("\nTop ERROR findings (up to 20):\n\n")
            out.write("| Severity | Rule | File | Message |\n")
            out.write("|---|---|---|---|\n")
            for finding in errors[:20]:
                extra = finding.get("extra") or {}
                severity = finding_severity(finding) or "UNKNOWN"
                rule = finding.get("check_id") or "unknown-rule"
                path = finding.get("path") or "unknown-path"
                message = safe_text(extra.get("message") or "")
                out.write(f"| {severity} | {rule} | {path} | {message} |\n")

    # Workflow captures this as ERROR_COUNT — must be the only stdout line.
    print(len(errors))


def append_semgrep_summary(
    report_path: Path, summary_path: Path, header: str, mode: str
) -> None:
    with report_path.open(encoding="utf-8") as fh:
        report = json.load(fh)

    results = semgrep_findings(report)
    counts = {"ERROR": 0, "WARNING": 0, "INFO": 0}
    for finding in results:
        severity = finding_severity(finding)
        if severity in counts:
            counts[severity] += 1

    with summary_path.open("a", encoding="utf-8") as out:
        if mode == "quality":
            out.write("\n")
        out.write(f"## {header}\n")
        out.write(f"- Total findings: {len(results)}\n")
        out.write(f"- ERROR findings: {counts['ERROR']}\n")
        out.write(f"- WARNING findings: {counts['WARNING']}\n")
        out.write(f"- Report: {report_path}\n")

        if mode in {"blocking", "quality"}:
            rows = [
                finding
                for finding in results
                if finding_severity(finding) in {"ERROR", "WARNING"}
            ]
            if rows:
                label = "security" if mode == "blocking" else "quality"
                out.write(f"\nTop {label} findings (up to 20):\n\n")
                out.write("| Severity | Rule | File | Message |\n")
                out.write("|---|---|---|---|\n")
                for finding in rows[:20]:
                    extra = finding.get("extra") or {}
                    severity = finding_severity(finding) or "UNKNOWN"
                    rule = finding.get("check_id") or "unknown-rule"
                    path = finding.get("path") or "unknown-path"
                    message = safe_text(extra.get("message") or "")
                    out.write(f"| {severity} | {rule} | {path} | {message} |\n")


def append_trivy_summary(report_path: Path, summary_path: Path) -> None:
    with report_path.open(encoding="utf-8") as fh:
        report = json.load(fh)

    rows = []
    for result in report.get("Results", []):
        target = result.get("Target") or "unknown-target"

        for vuln in result.get("Vulnerabilities") or []:
            severity = (vuln.get("Severity") or "").upper()
            if severity in {"CRITICAL", "HIGH"}:
                rows.append(
                    {
                        "severity": severity,
                        "kind": "vulnerability",
                        "id": vuln.get("VulnerabilityID") or "unknown-id",
                        "target": target,
                        "package": vuln.get("PkgName") or "-",
                        "fixed": vuln.get("FixedVersion") or "-",
                        "title": vuln.get("Title") or "",
                    }
                )

        for misconfig in result.get("Misconfigurations") or []:
            severity = (misconfig.get("Severity") or "").upper()
            if severity in {"CRITICAL", "HIGH"}:
                rows.append(
                    {
                        "severity": severity,
                        "kind": "misconfiguration",
                        "id": misconfig.get("ID") or "unknown-id",
                        "target": target,
                        "package": "-",
                        "fixed": "-",
                        "title": misconfig.get("Title") or misconfig.get("Message") or "",
                    }
                )

    critical = sum(1 for row in rows if row["severity"] == "CRITICAL")
    high = sum(1 for row in rows if row["severity"] == "HIGH")
    rows.sort(key=lambda row: (0 if row["severity"] == "CRITICAL" else 1, row["kind"], row["id"]))

    with summary_path.open("a", encoding="utf-8") as out:
        out.write("\n## Trivy Summary\n")
        out.write(f"- CRITICAL: {critical}\n")
        out.write(f"- HIGH: {high}\n")
        out.write(f"- Report: {report_path}\n")

        if rows:
            out.write("\nTop Trivy findings (up to 25):\n\n")
            out.write("| Severity | Type | ID | Target | Package | Fixed Version | Title |\n")
            out.write("|---|---|---|---|---|---|---|\n")
            for row in rows[:25]:
                title = safe_text(row["title"])
                out.write(
                    f"| {row['severity']} | {row['kind']} | {row['id']} | {row['target']} | "
                    f"{row['package']} | {row['fixed']} | {title} |\n"
                )


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: security_summary.py <mode> <report_path> <summary_path> [title] [level]", file=sys.stderr)
        return 1

    mode = sys.argv[1]
    if mode == "semgrep-guard":
        append_semgrep_guard(Path(sys.argv[2]), Path(sys.argv[3]))
        return 0
    if mode == "semgrep-summary":
        if len(sys.argv) < 6:
            print(
                "Usage: security_summary.py semgrep-summary <report_path> <summary_path> <title> <quality|blocking>",
                file=sys.stderr,
            )
            return 1
        append_semgrep_summary(Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4], sys.argv[5])
        return 0
    if mode == "trivy-summary":
        append_trivy_summary(Path(sys.argv[2]), Path(sys.argv[3]))
        return 0

    print(f"Unknown mode: {mode}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
