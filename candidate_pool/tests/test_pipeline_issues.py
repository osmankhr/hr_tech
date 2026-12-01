"""Tests for structured pipeline issue classification, secret sanitization, and quota abort."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))

import llm_provider
import pipeline_issues
import pipeline_status


class TestIssueClassificationAndSanitization:
    def test_claude_session_limit_converts_utc_to_tr_time(self):
        issue = pipeline_issues.classify_error(
            "You've hit your session limit · resets 3:40pm (UTC)",
            provider="claude",
            phase="filter",
        )
        assert issue["code"] == "CLAUDE_SESSION_LIMIT"
        assert issue["severity"] == "error"
        assert issue["retry_at_tr"] == "18:40 (TR)"
        assert "18:40 (TR)" in issue["message_tr"]
        assert issue["phase"] == "filter"

    def test_claude_session_limit_handles_midnight_wraparound(self):
        issue = pipeline_issues.classify_error(
            "You've hit your session limit · resets 10:15pm (UTC)",
            provider="claude",
        )
        assert issue["retry_at_tr"] == "01:15 (TR)"
        assert "01:15 (TR)" in issue["message_tr"]

    def test_auth_openrouter_exa_timeout_classifications(self):
        auth = pipeline_issues.classify_error("Failed to authenticate. Please run /login", provider="claude")
        assert auth["code"] == "CLAUDE_AUTH_EXPIRED"
        assert auth["severity"] == "error"

        budget = pipeline_issues.classify_error(
            "OpenRouter spend guard: $5.00 spent this run (limit $5.00)",
            provider="openrouter",
        )
        assert budget["code"] == "OPENROUTER_BUDGET_EXCEEDED"

        exa = pipeline_issues.classify_error("Exa search failed: 429 quota exceeded", provider="exa")
        assert exa["code"] == "EXA_QUOTA_OR_AUTH"

        timeout = pipeline_issues.classify_error("claude CLI timed out after 120s", provider="claude")
        assert timeout["code"] == "LLM_TIMEOUT"
        assert timeout["severity"] == "warning"

    def test_sanitize_text_strips_secrets_and_server_paths(self):
        raw = (
            "Auth failed for Bearer eyJhbGciOi.12345 with key sk-ant-secret123456789 "
            "and ghp_abcdef123456789 at /home/osman/projects/hr_tech/secret.py "
            "or C:\\Users\\musta\\secret\\file.txt"
        )
        sanitized = pipeline_issues.sanitize_text(raw)
        assert "eyJhbGciOi" not in sanitized
        assert "sk-ant-secret123456789" not in sanitized
        assert "ghp_abcdef123456789" not in sanitized
        assert "/home/osman" not in sanitized
        assert "C:\\Users\\musta" not in sanitized
        assert "[REDACTED_KEY]" in sanitized
        assert "[REDACTED_GITHUB_TOKEN]" in sanitized
        assert "[SERVER_PATH]" in sanitized


class TestLiveIssuePersistenceAndQuotaAbort:
    def test_status_file_embeds_latest_issue_and_resets_cleanly(self, tmp_path: Path):
        campaign_dir = tmp_path / "camp"
        (campaign_dir / "data").mkdir(parents=True)

        pipeline_issues.reset(campaign_dir)
        pipeline_status.write(campaign_dir, "filter", current=1, total=10)

        pipeline_issues.record_issue(
            "You've hit your session limit · resets 3:40pm (UTC)",
            provider="claude",
        )
        pipeline_status.notify_issue_updated()

        status_data = json.loads((campaign_dir / "data" / "pipeline_status.json").read_text(encoding="utf-8"))
        assert status_data["issue_count"] == 1
        assert status_data["latest_issue"]["code"] == "CLAUDE_SESSION_LIMIT"
        assert status_data["latest_issue"]["retry_at_tr"] == "18:40 (TR)"

        # Second identical error deduplicates and increments count
        pipeline_issues.record_issue(
            "You've hit your session limit · resets 3:40pm (UTC)",
            provider="claude",
        )
        issues_data = json.loads((campaign_dir / "data" / "pipeline_issues.json").read_text(encoding="utf-8"))
        assert issues_data["issue_count"] == 2
        assert len(issues_data["issues"]) == 1
        assert issues_data["issues"][0]["count"] == 2

        pipeline_issues.reset(campaign_dir)
        assert not (campaign_dir / "data" / "pipeline_issues.json").exists()
        pipeline_status.clear(campaign_dir)

    def test_consecutive_session_limits_trip_quota_exhausted(self, tmp_path: Path, monkeypatch):
        campaign_dir = tmp_path / "camp_quota"
        (campaign_dir / "data").mkdir(parents=True)

        pipeline_issues.reset(campaign_dir)
        pipeline_status.write(campaign_dir, "filter", current=0, total=5)
        llm_provider.reset_usage_summary()

        monkeypatch.setenv("CANDIDATE_POOL_LLM_PROVIDER", "claude")
        monkeypatch.setenv("CANDIDATE_POOL_OPENROUTER_FALLBACK", "off")

        with patch("llm_provider._call_claude_chain") as mock_chain:
            def fake_fail(*args, **kwargs):
                llm_provider._note_cli_failure("richard", "You've hit your session limit · resets 3:40pm (UTC)")
                return None

            mock_chain.side_effect = fake_fail

            for _ in range(llm_provider._QUOTA_ABORT_THRESHOLD - 1):
                assert llm_provider.call_model_text(prompt="hi", model="sonnet", system=None, timeout=10) is None
                assert llm_provider.is_quota_exhausted() is False

            # Threshold failure trips exhaustion
            assert llm_provider.call_model_text(prompt="hi", model="sonnet", system=None, timeout=10) is None
            assert llm_provider.is_quota_exhausted() is True
            assert "18:40 (TR)" in llm_provider.get_quota_exhausted_message()

        pipeline_issues.reset(campaign_dir)
        pipeline_status.clear(campaign_dir)
        llm_provider.reset_usage_summary()
