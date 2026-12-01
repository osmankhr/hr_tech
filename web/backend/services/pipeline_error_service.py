"""User-facing Turkish pipeline diagnostics, secret sanitization, and log inspection."""
from __future__ import annotations

import json
import os
import re
import stat
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Mapping

from core.security import assert_safe_path

ISSUES_FILENAME = "pipeline_issues.json"
MAX_ISSUES_FILE_BYTES = 256 * 1024
MAX_LOG_FILE_BYTES = 2 * 1024 * 1024
MAX_TECHNICAL_LOG_LINES = 80

_TR_OFFSET = timedelta(hours=3)

_PHASE_LABELS_TR = {
    "queries": "Adım 1 (Arama Sorguları)",
    "search": "Adım 2 (Aday Arama)",
    "filter": "Adım 3 (AI İnceleme)",
    "ranking": "Adım 4 (Puanlama ve Sıralama)",
    "report": "Adım 5 (Kısa Liste Raporu)",
}

_RESET_TIME_RE = re.compile(
    r"resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(?(UTC|GMT|TR)\)?)?",
    re.IGNORECASE,
)

_SECRET_PATTERNS = (
    (re.compile(r"\bsk-[A-Za-z0-9_-]{8,}\b"), "[REDACTED_KEY]"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9_]{8,}\b"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\bhf_[A-Za-z0-9]{8,}\b"), "[REDACTED_HF_TOKEN]"),
    (re.compile(r"\bBearer\s+[A-Za-z0-9._-]{8,}\b", re.IGNORECASE), "Bearer [REDACTED_TOKEN]"),
    (re.compile(r"([?&](?:api_?key|token|key|password|secret)=)[^&\s]+", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"(/(?:home|root|Users|var|opt|srv|etc|tmp)/[^\s:'\"]+)"), "[SERVER_PATH]"),
    (re.compile(r"([A-Za-z]:\\[^\s:'\"]+)"), "[LOCAL_PATH]"),
)


def sanitize_log_text(text: str) -> str:
    """Scrub secrets, tokens, and server filesystem paths from diagnostic strings."""
    if not text:
        return ""
    cleaned = str(text)
    for pattern, replacement in _SECRET_PATTERNS:
        cleaned = pattern.sub(replacement, cleaned)
    return cleaned.strip()


def _extract_retry_time_tr(raw_text: str) -> str | None:
    if not raw_text:
        return None
    # Handle already-converted message like "18:40 (TR)" or UTC like "resets 3:40pm (UTC)"
    match = _RESET_TIME_RE.search(raw_text)
    if match:
        hour = int(match.group(1))
        minute = int(match.group(2) or 0)
        ampm = (match.group(3) or "").lower()
        tz_label = (match.group(4) or "UTC").upper()

        if ampm == "pm" and hour < 12:
            hour += 12
        elif ampm == "am" and hour == 12:
            hour = 0

        if 0 <= hour <= 23 and 0 <= minute <= 59:
            if tz_label == "TR":
                return f"{hour:02d}:{minute:02d} (TR)"
            total_minutes = (hour * 60 + minute + int(_TR_OFFSET.total_seconds() // 60)) % (24 * 60)
            tr_hour, tr_minute = divmod(total_minutes, 60)
            return f"{tr_hour:02d}:{tr_minute:02d} (TR)"

    tr_match = re.search(r"(\d{1,2}:\d{2})\s*\(TR\)", raw_text)
    if tr_match:
        return f"{tr_match.group(1)} (TR)"
    return None


def classify_error_text(raw_text: str | None, phase: str | None = None) -> dict[str, Any]:
    """Convert raw backend/subprocess errors into structured Turkish diagnostics."""
    text = str(raw_text or "").strip()
    lower = text.lower()
    phase_clean = (phase or "").strip() or None
    phase_label = _PHASE_LABELS_TR.get(phase_clean or "", phase_clean)

    if any(
        m in lower
        for m in ("session limit", "usage limit", "hit your limit", "resets ", "oturum limiti")
    ):
        code = "CLAUDE_SESSION_LIMIT"
        retry_at_tr = _extract_retry_time_tr(text)
        title_tr = "Claude AI Oturum Limiti Aşıldı"
        if retry_at_tr:
            message_tr = (
                f"Claude AI oturum limiti aşıldı. Limit saat {retry_at_tr} itibarıyla "
                "sıfırlanacaktır; lütfen bu saatten sonra tekrar deneyin."
            )
            action_tr = f"Saat {retry_at_tr} sonrasında kampanyayı yeniden çalıştırın."
        else:
            message_tr = "Claude AI oturum limiti aşıldı. Lütfen bir süre bekledikten sonra tekrar deneyin."
            action_tr = "Kota sıfırlandıktan sonra kampanyayı yeniden başlatın."
        severity = "error"
    elif any(
        m in lower
        for m in (
            "failed to authenticate",
            "oauth session expired",
            "not logged in",
            "please run /login",
            "oturum yetkisi sona erdi",
        )
    ):
        code = "CLAUDE_AUTH_EXPIRED"
        retry_at_tr = None
        title_tr = "Claude AI Oturumu Sona Erdi"
        message_tr = (
            "Sunucudaki Claude AI oturum yetkisi sona erdi. Sistem yöneticisinin (Admin) "
            "oturumu yenilemesi gerekiyor."
        )
        action_tr = "Sistem yöneticisine (Admin) bilgi verin."
        severity = "error"
    elif "openrouter spend guard" in lower or (
        "openrouter" in lower and any(k in lower for k in ("limit", "budget", "spend", "credit"))
    ):
        code = "OPENROUTER_BUDGET_EXCEEDED"
        retry_at_tr = None
        title_tr = "Yedek AI Harcama Limiti Doldu"
        message_tr = (
            "Yedek AI (OpenRouter) harcama limiti dolduğu için değerlendirme durduruldu. "
            "Lütfen sistem yöneticisiyle iletişime geçin."
        )
        action_tr = "OpenRouter bütçe/kredi limitini kontrol edin."
        severity = "error"
    elif "exa" in lower and any(
        k in lower for k in ("401", "402", "403", "429", "quota", "api key", "unauthorized", "credit", "limit")
    ):
        code = "EXA_QUOTA_OR_AUTH"
        retry_at_tr = None
        title_tr = "Exa Arama Servisi Hatası"
        message_tr = (
            "Exa arama servisi limiti doldu veya API anahtarı reddedildi. "
            "Ayarlar bölümünden Exa API anahtarını kontrol edin."
        )
        action_tr = "Platform Ayarları -> EXA_API_KEY alanını ve krediyi kontrol edin."
        severity = "error"
    elif any(p in lower for p in ("github", "kaggle", "huggingface")) and any(
        k in lower for k in ("401", "403", "429", "rate limit", "timeout", "timed out", "failed")
    ):
        code = "PLATFORM_API_ERROR"
        retry_at_tr = None
        title_tr = "Platform Arama Bağlantı / Limit Uyarısı"
        message_tr = (
            "Platform arama servisinde (GitHub/Kaggle/HuggingFace) geçici limit "
            "veya bağlantı hatası oluştu."
        )
        action_tr = "Sorun devam ederse Platform Ayarları üzerinden ilgili token bilgisini kontrol edin."
        severity = "warning"
    elif "timed out" in lower or "timeout" in lower:
        code = "LLM_TIMEOUT"
        retry_at_tr = None
        title_tr = "AI Yanıt Zaman Aşımı"
        message_tr = "AI değerlendirme servisi yanıt vermekte gecikti (zaman aşımı)."
        action_tr = "Yoğunluk azaldığında tekrar deneyin."
        severity = "warning"
    elif lower.startswith("cancelled:") or "cancelled:" in lower:
        code = "PIPELINE_CANCELLED"
        retry_at_tr = _extract_retry_time_tr(text)
        title_tr = "Kampanya Durduruldu"
        if retry_at_tr:
            message_tr = (
                f"Önceki çalıştırma durduruldu. Lütfen saat {retry_at_tr} sonrasında kampanyayı yeniden başlatın."
            )
            action_tr = f"Saat {retry_at_tr} sonrasında 'Run Campaign' ile tekrar çalıştırın."
        else:
            message_tr = "Kampanya çalıştırması durduruldu. Dilerseniz yeniden başlatabilirsiniz."
            action_tr = "Yeniden başlatmak için 'Run Campaign' butonunu kullanın."
        severity = "warning"
    else:
        code = "PIPELINE_RUNTIME_ERROR"
        retry_at_tr = None
        title_tr = "Kampanya Çalışma Hatası"
        message_tr = (
            "Kampanya çalışırken beklenmeyen bir sistem hatası oluştu. "
            "Detayları inceleyip tekrar deneyebilirsiniz."
        )
        action_tr = "Hata detayını inceleyin ve kampanyayı yeniden çalıştırın."
        severity = "error"

    return {
        "code": code,
        "severity": severity,
        "title_tr": title_tr,
        "message_tr": message_tr,
        "action_tr": action_tr,
        "retry_at_tr": retry_at_tr,
        "phase": phase_clean,
        "phase_label_tr": phase_label,
    }


def _parse_iso(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    normalized = value.strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(normalized)
    except (ValueError, OverflowError):
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def read_campaign_issues_file(
    campaign_dir: str | Path | None,
    *,
    campaigns_root: str | Path,
) -> dict[str, Any] | None:
    """Safely read `data/pipeline_issues.json` without trusting paths or symlinks."""
    if not campaign_dir:
        return None
    try:
        safe_campaign = assert_safe_path(
            Path(campaign_dir),
            Path(campaigns_root),
            error_msg="Invalid campaign path",
        )
        data_dir = safe_campaign / "data"
        if data_dir.is_symlink() or not data_dir.is_dir():
            return None
        issues_path = data_dir / ISSUES_FILENAME
        if issues_path.is_symlink() or not issues_path.is_file():
            return None
        st = issues_path.stat()
        if st.st_size > MAX_ISSUES_FILE_BYTES:
            return None
        payload = json.loads(issues_path.read_text(encoding="utf-8"))
        return payload if isinstance(payload, dict) else None
    except Exception:
        return None


def _is_issues_payload_for_run(issues_payload: dict[str, Any] | None, run_started_at: str | None) -> bool:
    if not issues_payload:
        return False
    run_start = _parse_iso(run_started_at)
    updated_at = _parse_iso(issues_payload.get("updated_at"))
    if run_start and updated_at and updated_at < run_start - timedelta(seconds=5):
        return False
    return True


def build_run_error_summary(
    run: Mapping[str, Any],
    *,
    campaigns_root: str | Path,
) -> dict[str, Any] | None:
    """Build concise, sanitized error/warning summary for UI badges, banners, and timelines."""
    status = str(run.get("status") or "")
    progress = run.get("progress") if isinstance(run.get("progress"), dict) else None

    if status == "Running":
        if progress and isinstance(progress.get("latest_issue"), dict):
            summary = dict(progress["latest_issue"])
            summary["issue_count"] = int(progress.get("issue_count") or summary.get("count") or 1)
            return summary
        return None

    issues_payload = read_campaign_issues_file(
        run.get("campaign_dir"),
        campaigns_root=campaigns_root,
    )
    if not _is_issues_payload_for_run(issues_payload, run.get("started_at")):
        issues_payload = None

    if status == "Failed":
        if issues_payload and isinstance(issues_payload.get("latest_issue"), dict):
            summary = dict(issues_payload["latest_issue"])
            summary["issue_count"] = int(issues_payload.get("issue_count") or summary.get("count") or 1)
            return summary
        raw_err = run.get("error_message") or "Pipeline run failed"
        summary = classify_error_text(str(raw_err))
        summary["issue_count"] = 1
        return summary

    if status == "Completed" and issues_payload and int(issues_payload.get("issue_count") or 0) > 0:
        latest = issues_payload.get("latest_issue")
        if isinstance(latest, dict):
            summary = dict(latest)
            summary["severity"] = "warning"
            summary["issue_count"] = int(issues_payload.get("issue_count") or 1)
            return summary

    return None


def _read_sanitized_log_tail(
    campaign_dir: str | Path | None,
    *,
    campaigns_root: str | Path,
) -> list[str]:
    """Read tail WARNING/ERROR lines from the latest run log (admin-only, sanitized)."""
    if not campaign_dir:
        return []
    try:
        safe_campaign = assert_safe_path(
            Path(campaign_dir),
            Path(campaigns_root),
            error_msg="Invalid campaign path",
        )
        logs_dir = safe_campaign / "logs"
        if logs_dir.is_symlink() or not logs_dir.is_dir():
            return []
        log_files = sorted(
            (p for p in logs_dir.glob("run_*.log") if p.is_file() and not p.is_symlink()),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        if not log_files:
            return []
        target = log_files[0]
        if target.stat().st_size > MAX_LOG_FILE_BYTES:
            with open(target, "rb") as fh:
                fh.seek(-MAX_LOG_FILE_BYTES, os.SEEK_END)
                raw_text = fh.read().decode("utf-8", errors="replace")
        else:
            raw_text = target.read_text(encoding="utf-8", errors="replace")

        important_lines = [
            sanitize_log_text(line)
            for line in raw_text.splitlines()
            if any(marker in line for marker in ("WARNING", "ERROR", "Traceback", "Exception", "session limit", "timed out"))
        ]
        if not important_lines:
            important_lines = [sanitize_log_text(line) for line in raw_text.splitlines()[-30:]]
        return [line for line in important_lines if line][-MAX_TECHNICAL_LOG_LINES:]
    except Exception:
        return []


def load_run_diagnostics(
    run: Mapping[str, Any],
    *,
    campaigns_root: str | Path,
    include_technical_logs: bool = False,
) -> dict[str, Any]:
    """Return full diagnostics payload for the 'Hata Detayını Gör' modal."""
    issues_payload = read_campaign_issues_file(
        run.get("campaign_dir"),
        campaigns_root=campaigns_root,
    )
    if not _is_issues_payload_for_run(issues_payload, run.get("started_at")):
        issues_payload = None

    summary = build_run_error_summary(run, campaigns_root=campaigns_root)

    raw_issues = (
        list(issues_payload.get("issues") or [])
        if issues_payload and isinstance(issues_payload.get("issues"), list)
        else []
    )
    sanitized_issues: list[dict[str, Any]] = []
    for item in raw_issues:
        if not isinstance(item, dict):
            continue
        cleaned_item = dict(item)
        if not include_technical_logs:
            cleaned_item.pop("sample_raw", None)
        else:
            cleaned_item["sample_raw"] = sanitize_log_text(cleaned_item.get("sample_raw") or "")
        sanitized_issues.append(cleaned_item)

    if not sanitized_issues and summary:
        fallback_item = dict(summary)
        fallback_item.setdefault("count", int(summary.get("issue_count") or 1))
        fallback_item.setdefault("last_seen", run.get("completed_at") or run.get("started_at"))
        sanitized_issues.append(fallback_item)

    technical_logs = None
    if include_technical_logs:
        log_lines = _read_sanitized_log_tail(run.get("campaign_dir"), campaigns_root=campaigns_root)
        err_msg = sanitize_log_text(str(run.get("error_message") or ""))
        technical_logs = {
            "error_message": err_msg or None,
            "log_lines": log_lines,
        }

    return {
        "run_id": run.get("id"),
        "campaign_id": run.get("campaign_id"),
        "run_type": run.get("run_type"),
        "status": run.get("status"),
        "started_at": run.get("started_at"),
        "completed_at": run.get("completed_at"),
        "summary": summary,
        "issues": sanitized_issues,
        "technical_logs": technical_logs,
    }
