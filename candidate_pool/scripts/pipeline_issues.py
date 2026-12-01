"""Thread-safe structured pipeline error/warning recorder and classifier.

Captures runtime issues (Claude session limits, auth expirations, OpenRouter spend limits,
Exa/platform API errors, timeouts) during a campaign run, maps them to clear Turkish
user-facing messages (including UTC -> Turkey time conversion), redacts secrets/paths, and
writes a compact snapshot to `data/pipeline_issues.json` so the web backend and SSE UI can
display live diagnostics without exposing raw server details to non-admin users.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

ISSUES_FILENAME = "pipeline_issues.json"
MAX_SAMPLE_RAW_CHARS = 300

_TR_OFFSET = timedelta(hours=3)

_PHASE_LABELS_TR = {
    "queries": "Adım 1 (Arama Sorguları)",
    "search": "Adım 2 (Aday Arama)",
    "filter": "Adım 3 (AI İnceleme)",
    "ranking": "Adım 4 (Puanlama ve Sıralama)",
    "report": "Adım 5 (Kısa Liste Raporu)",
}

# Match e.g. "resets 3:40pm (UTC)", "resets 15:40 (UTC)", "resets 4pm (UTC)"
_RESET_TIME_RE = re.compile(
    r"resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(?(UTC|GMT|TR)\)?)?",
    re.IGNORECASE,
)

# Redact credentials, tokens, and absolute server paths before persisting/returning
_SECRET_PATTERNS = (
    (re.compile(r"\bsk-[A-Za-z0-9_-]{8,}\b"), "[REDACTED_KEY]"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9_]{8,}\b"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\bhf_[A-Za-z0-9]{8,}\b"), "[REDACTED_HF_TOKEN]"),
    (re.compile(r"\bBearer\s+[A-Za-z0-9._-]{8,}\b", re.IGNORECASE), "Bearer [REDACTED_TOKEN]"),
    (re.compile(r"([?&](?:api_?key|token|key|password|secret)=)[^&\s]+", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"(/(?:home|root|Users|var|opt|srv|etc|tmp)/[^\s:'\"]+)"), "[SERVER_PATH]"),
    (re.compile(r"([A-Za-z]:\\[^\s:'\"]+)"), "[LOCAL_PATH]"),
)

_lock = threading.Lock()
_active_campaign_dir: Path | None = None
_active_phase: str | None = None
_issues_by_key: dict[tuple[str, str], dict[str, Any]] = {}
_latest_issue_compact: dict[str, Any] | None = None


def sanitize_text(text: str) -> str:
    """Redact API keys, tokens, passwords, and absolute filesystem paths."""
    if not text:
        return ""
    cleaned = str(text)
    for pattern, replacement in _SECRET_PATTERNS:
        cleaned = pattern.sub(replacement, cleaned)
    return cleaned.strip()


def extract_retry_time_tr(raw_message: str) -> str | None:
    """Parse UTC reset time (e.g. 'resets 3:40pm (UTC)') and convert to 'HH:MM (TR)'."""
    if not raw_message:
        return None
    match = _RESET_TIME_RE.search(raw_message)
    if not match:
        return None

    hour = int(match.group(1))
    minute = int(match.group(2) or 0)
    ampm = (match.group(3) or "").lower()
    tz_label = (match.group(4) or "UTC").upper()

    if ampm == "pm" and hour < 12:
        hour += 12
    elif ampm == "am" and hour == 12:
        hour = 0

    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        return None

    if tz_label == "TR":
        return f"{hour:02d}:{minute:02d} (TR)"

    # Convert UTC/GMT -> UTC+3 with midnight wraparound
    total_minutes = (hour * 60 + minute + int(_TR_OFFSET.total_seconds() // 60)) % (24 * 60)
    tr_hour, tr_minute = divmod(total_minutes, 60)
    return f"{tr_hour:02d}:{tr_minute:02d} (TR)"


def classify_error(
    raw_message: str,
    provider: str | None = None,
    phase: str | None = None,
    *,
    code_override: str | None = None,
) -> dict[str, Any]:
    """Classify a raw technical error string into a sanitized Turkish issue dict."""
    text = str(raw_message or "").strip()
    lower = text.lower()
    prov = (provider or "").strip().lower() or None
    phase_clean = (phase or "").strip() or None
    phase_label = _PHASE_LABELS_TR.get(phase_clean or "", phase_clean)

    code = code_override
    if not code:
        if any(m in lower for m in ("session limit", "usage limit", "hit your limit", "resets ")) and (
            prov in (None, "claude") or "claude" in lower or "resets" in lower
        ):
            code = "CLAUDE_SESSION_LIMIT"
        elif any(
            m in lower
            for m in (
                "failed to authenticate",
                "oauth session expired",
                "not logged in",
                "please run /login",
            )
        ) or ("invalid api key" in lower and prov in (None, "claude")):
            code = "CLAUDE_AUTH_EXPIRED"
        elif "openrouter spend guard" in lower or (
            ("openrouter" in lower or prov == "openrouter")
            and any(k in lower for k in ("limit", "budget", "spend", "credit"))
        ):
            code = "OPENROUTER_BUDGET_EXCEEDED"
        elif ("exa" in lower or prov == "exa") and any(
            k in lower for k in ("401", "402", "403", "429", "quota", "api key", "unauthorized", "credit", "limit")
        ):
            code = "EXA_QUOTA_OR_AUTH"
        elif (
            any(p in lower for p in ("github", "kaggle", "huggingface", "hugging face"))
            or prov in ("github", "kaggle", "huggingface")
        ) and any(k in lower for k in ("401", "403", "429", "rate limit", "timeout", "timed out", "failed")):
            code = "PLATFORM_API_ERROR"
        elif "timed out" in lower or "timeout" in lower:
            code = "LLM_TIMEOUT"
        elif "cancelled:" in lower or "iptal edildi" in lower:
            code = "PIPELINE_CANCELLED"
        else:
            code = "PIPELINE_RUNTIME_ERROR"

    retry_at_tr = extract_retry_time_tr(text) if code == "CLAUDE_SESSION_LIMIT" else None

    if code == "CLAUDE_SESSION_LIMIT":
        title_tr = "Claude AI Oturum Limiti Aşıldı"
        if retry_at_tr:
            message_tr = (
                f"Claude AI oturum limiti aşıldı. Limit saat {retry_at_tr} itibarıyla "
                "sıfırlanacaktır; lütfen bu saatten sonra tekrar deneyin."
            )
            action_tr = f"Saat {retry_at_tr} sonrasında kampanyayı yeniden çalıştırın."
        else:
            message_tr = (
                "Claude AI oturum limiti aşıldı. Lütfen bir süre bekledikten sonra tekrar deneyin."
            )
            action_tr = "Kota sıfırlandıktan sonra kampanyayı yeniden başlatın."
        severity = "error"
    elif code == "CLAUDE_AUTH_EXPIRED":
        title_tr = "Claude AI Oturumu Sona Erdi"
        message_tr = (
            "Sunucudaki Claude AI oturum yetkisi sona erdi. Sistem yöneticisinin (Admin) "
            "oturumu yenilemesi gerekiyor."
        )
        action_tr = "Sistem yöneticisine (Admin) bilgi verin."
        severity = "error"
    elif code == "OPENROUTER_BUDGET_EXCEEDED":
        title_tr = "Yedek AI Harcama Limiti Doldu"
        message_tr = (
            "Yedek AI (OpenRouter) harcama limiti dolduğu için değerlendirme durduruldu. "
            "Lütfen sistem yöneticisiyle iletişime geçin."
        )
        action_tr = "OpenRouter bütçe/kredi limitini kontrol edin."
        severity = "error"
    elif code == "EXA_QUOTA_OR_AUTH":
        title_tr = "Exa Arama Servisi Hatası"
        message_tr = (
            "Exa arama servisi limiti doldu veya API anahtarı reddedildi. "
            "Ayarlar bölümünden Exa API anahtarını kontrol edin."
        )
        action_tr = "Platform Ayarları -> EXA_API_KEY alanını ve krediyi kontrol edin."
        severity = "error"
    elif code == "PLATFORM_API_ERROR":
        title_tr = "Platform Arama Bağlantı / Limit Uyarısı"
        message_tr = (
            "Platform arama servisinde (GitHub/Kaggle/HuggingFace) geçici bir limit "
            "veya bağlantı hatası oluştu; diğer kaynaklardan devam ediliyor."
        )
        action_tr = "Sorun devam ederse Platform Ayarları üzerinden ilgili token bilgisini kontrol edin."
        severity = "warning"
    elif code == "LLM_TIMEOUT":
        title_tr = "AI Yanıt Zaman Aşımı"
        message_tr = (
            "AI değerlendirme servisi yanıt vermekte gecikti (zaman aşımı). "
            "Yoğunluk azaldığında tekrar denenebilir."
        )
        action_tr = "Hata devam ederse maksimum aday sayısını düşürüp tekrar deneyin."
        severity = "warning"
    elif code == "PIPELINE_CANCELLED":
        title_tr = "Kampanya Durduruldu"
        message_tr = (
            "Kampanya çalıştırması yönetici veya sistem tarafından durduruldu. "
            "Dilerseniz yeniden çalıştırabilirsiniz."
        )
        action_tr = "Yeniden başlatmak için 'Run Campaign' butonunu kullanın."
        severity = "warning"
    else:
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
        "provider": prov,
        "phase": phase_clean,
        "phase_label_tr": phase_label,
    }


def _issues_path(campaign_dir: Path) -> Path:
    return Path(campaign_dir) / "data" / ISSUES_FILENAME


def _write_issues_file_unlocked(campaign_dir: Path) -> None:
    issues_list = sorted(
        _issues_by_key.values(),
        key=lambda item: item.get("last_seen", ""),
        reverse=True,
    )
    total_count = sum(int(item.get("count") or 1) for item in issues_list)
    payload = {
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "issue_count": total_count,
        "latest_issue": _latest_issue_compact,
        "issues": issues_list,
    }
    path = _issues_path(campaign_dir)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = path.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp_path, path)
    except Exception:
        logger.debug("Could not write pipeline issues file", exc_info=True)


def reset(campaign_dir: Path | None = None) -> None:
    """Clear in-memory issue state and remove any previous run's issues file."""
    global _active_campaign_dir, _active_phase, _latest_issue_compact
    with _lock:
        _issues_by_key.clear()
        _latest_issue_compact = None
        if campaign_dir is not None:
            _active_campaign_dir = Path(campaign_dir)
            _active_phase = None
            try:
                _issues_path(_active_campaign_dir).unlink(missing_ok=True)
            except Exception:
                logger.debug("Could not unlink previous pipeline issues file", exc_info=True)


def set_active_run_context(campaign_dir: Path, phase: str | None = None) -> None:
    """Track which campaign directory and phase are currently active in this process."""
    global _active_campaign_dir, _active_phase
    with _lock:
        _active_campaign_dir = Path(campaign_dir)
        if phase is not None:
            _active_phase = str(phase).strip() or _active_phase


def get_active_campaign_dir() -> Path | None:
    with _lock:
        return _active_campaign_dir


def record_issue(
    raw_message: str,
    *,
    code: str | None = None,
    provider: str | None = None,
    phase: str | None = None,
    campaign_dir: Path | None = None,
) -> dict[str, Any]:
    """Classify, deduplicate, and persist an issue observed during the active run."""
    global _latest_issue_compact
    with _lock:
        target_dir = Path(campaign_dir) if campaign_dir is not None else _active_campaign_dir
        effective_phase = (phase or _active_phase or "").strip() or None
        classified = classify_error(
            raw_message,
            provider=provider,
            phase=effective_phase,
            code_override=code,
        )
        now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
        sample_raw = sanitize_text(str(raw_message or ""))[:MAX_SAMPLE_RAW_CHARS]
        dedup_key = (classified["code"], effective_phase or "")

        existing = _issues_by_key.get(dedup_key)
        if existing:
            existing["count"] = int(existing.get("count") or 1) + 1
            existing["last_seen"] = now_iso
            if classified.get("retry_at_tr"):
                existing["retry_at_tr"] = classified["retry_at_tr"]
                existing["message_tr"] = classified["message_tr"]
                existing["action_tr"] = classified["action_tr"]
            if sample_raw:
                existing["sample_raw"] = sample_raw
            entry = existing
        else:
            entry = {
                **classified,
                "count": 1,
                "first_seen": now_iso,
                "last_seen": now_iso,
                "sample_raw": sample_raw,
            }
            _issues_by_key[dedup_key] = entry

        _latest_issue_compact = {
            "code": entry["code"],
            "severity": entry["severity"],
            "title_tr": entry["title_tr"],
            "message_tr": entry["message_tr"],
            "action_tr": entry["action_tr"],
            "retry_at_tr": entry.get("retry_at_tr"),
            "phase": entry.get("phase"),
            "count": entry["count"],
            "last_seen": entry["last_seen"],
        }

        if target_dir is not None:
            _write_issues_file_unlocked(target_dir)

        return dict(entry)


def get_latest_issue_summary() -> tuple[dict[str, Any] | None, int]:
    """Return a copy of the latest compact issue and total issue count for status snapshots."""
    with _lock:
        if not _latest_issue_compact:
            return None, 0
        total_count = sum(int(item.get("count") or 1) for item in _issues_by_key.values())
        return dict(_latest_issue_compact), total_count
