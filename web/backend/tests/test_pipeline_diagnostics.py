import json
import sqlite3
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import core.config
import core.database
from core.auth import get_current_user
from main import app
from pipeline_progress import read_pipeline_progress


def _setup_test_db(db_path: Path, campaign_dir: Path) -> None:
    conn = sqlite3.connect(db_path)
    conn.execute("""
        CREATE TABLE campaigns (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            campaign_code TEXT,
            campaign_name TEXT,
            location TEXT,
            position_name TEXT,
            experience TEXT,
            desired_skills TEXT,
            target_profiles INTEGER,
            status TEXT,
            owner TEXT,
            created_by_user_id INTEGER,
            updated_by_user_id INTEGER,
            sample_cv_filename TEXT,
            created_at TEXT,
            updated_at TEXT
        )
    """)
    conn.execute("""
        CREATE VIEW campaign_summary AS
        SELECT
            c.*,
            'System Admin' AS created_by_name,
            'System Admin' AS updated_by_name,
            0 AS candidate_count,
            0 AS shortlisted_count
        FROM campaigns c
    """)
    conn.execute("""
        CREATE TABLE pipeline_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            campaign_id INTEGER,
            run_type TEXT,
            status TEXT,
            command TEXT,
            campaign_dir TEXT,
            artifact_path TEXT,
            error_message TEXT,
            started_at TEXT,
            completed_at TEXT,
            created_by_user_id INTEGER,
            accepted_candidates INTEGER,
            ranked_candidates INTEGER
        )
    """)
    conn.execute(
        """
        INSERT INTO campaigns (
            id, campaign_code, campaign_name, location, position_name, experience,
            desired_skills, target_profiles, status, created_by_user_id, created_at
        ) VALUES (10, 'CMP-010', 'Test Quota Campaign', 'Turkey', 'ML Eng', '5+', 'Python', 25, 'Active', 2, '2026-12-01T10:00:00')
        """
    )
    conn.execute(
        """
        INSERT INTO pipeline_runs (
            id, campaign_id, run_type, status, command, campaign_dir,
            error_message, started_at, completed_at, created_by_user_id
        ) VALUES (
            55, 10, 'full', 'Failed', 'run_campaign.py', ?,
            'You''ve hit your session limit · resets 3:40pm (UTC) at /home/osman/secret/script.py sk-ant-secretkey123456',
            '2026-12-01T10:05:00', '2026-12-01T10:15:00', 2
        )
        """,
        (str(campaign_dir),),
    )
    conn.commit()
    conn.close()


@pytest.fixture
def diagnostics_env(tmp_path: Path, monkeypatch):
    campaigns_root = tmp_path / "campaigns"
    campaign_dir = campaigns_root / "test-camp"
    (campaign_dir / "data").mkdir(parents=True)
    (campaign_dir / "logs").mkdir(parents=True)

    (campaign_dir / "data" / "pipeline_issues.json").write_text(
        json.dumps(
            {
                "updated_at": "2026-12-01T10:14:00+00:00",
                "issue_count": 3,
                "latest_issue": {
                    "code": "CLAUDE_SESSION_LIMIT",
                    "severity": "error",
                    "title_tr": "Claude AI Oturum Limiti Aşıldı",
                    "message_tr": "Claude AI oturum limiti aşıldı. Limit saat 18:40 (TR) itibarıyla sıfırlanacaktır; lütfen bu saatten sonra tekrar deneyin.",
                    "action_tr": "Saat 18:40 (TR) sonrasında kampanyayı yeniden çalıştırın.",
                    "retry_at_tr": "18:40 (TR)",
                    "phase": "filter",
                    "count": 3,
                    "last_seen": "2026-12-01T10:14:00+00:00",
                },
                "issues": [
                    {
                        "code": "CLAUDE_SESSION_LIMIT",
                        "severity": "error",
                        "title_tr": "Claude AI Oturum Limiti Aşıldı",
                        "message_tr": "Claude AI oturum limiti aşıldı. Limit saat 18:40 (TR) itibarıyla sıfırlanacaktır; lütfen bu saatten sonra tekrar deneyin.",
                        "action_tr": "Saat 18:40 (TR) sonrasında kampanyayı yeniden çalıştırın.",
                        "retry_at_tr": "18:40 (TR)",
                        "phase": "filter",
                        "phase_label_tr": "Adım 3 (AI İnceleme)",
                        "count": 3,
                        "last_seen": "2026-12-01T10:14:00+00:00",
                        "sample_raw": "You've hit your session limit · resets 3:40pm (UTC) Bearer secret_token_123456",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    (campaign_dir / "logs" / "run_20261201.log").write_text(
        "2026-12-01 10:10:00 INFO Start\n"
        "2026-12-01 10:14:00 WARNING llm_provider: You've hit your session limit · resets 3:40pm (UTC) /home/osman/projects/secret.py sk-ant-secret123456\n",
        encoding="utf-8",
    )

    db_path = tmp_path / "test_hr.db"
    _setup_test_db(db_path, campaign_dir)

    import main as main_mod
    monkeypatch.setattr(core.config, "CANDIDATE_POOL_CAMPAIGNS_DIR", campaigns_root)
    monkeypatch.setattr("routers.campaigns_routes.CANDIDATE_POOL_CAMPAIGNS_DIR", campaigns_root)
    monkeypatch.setattr("routers.pipeline_routes.CANDIDATE_POOL_CAMPAIGNS_DIR", campaigns_root)
    monkeypatch.setattr(core.config, "DB_PATH", db_path)
    monkeypatch.setattr(main_mod, "DB_PATH", db_path)

    client = TestClient(app)
    yield client, campaign_dir, campaigns_root
    app.dependency_overrides.clear()


def test_diagnostics_endpoint_hides_technical_logs_from_hr_and_sanitizes_for_admin(diagnostics_env):
    client, _, _ = diagnostics_env

    # 1. HR user sees Turkish summary and retry time, NO technical logs or sample_raw
    app.dependency_overrides[get_current_user] = lambda: {
        "id": 2,
        "email": "hr.demo@hrtech.local",
        "full_name": "HR Demo",
        "role": "hr",
    }
    res_hr = client.get("/api/campaigns/10/pipeline/runs/55/diagnostics")
    assert res_hr.status_code == 200
    body_hr = res_hr.json()
    assert body_hr["summary"]["code"] == "CLAUDE_SESSION_LIMIT"
    assert body_hr["summary"]["retry_at_tr"] == "18:40 (TR)"
    assert body_hr["technical_logs"] is None
    assert "sample_raw" not in body_hr["issues"][0]

    # Campaign list also surfaces latest_run_error for HR card badge button
    camps_res = client.get("/api/campaigns")
    assert camps_res.status_code == 200
    camps = camps_res.json()
    assert len(camps) == 1
    assert camps[0]["latest_run_id"] == 55
    assert camps[0]["latest_run_status"] == "Failed"
    assert camps[0]["latest_run_error"]["retry_at_tr"] == "18:40 (TR)"

    # 2. Admin user sees sanitized technical logs & sanitized sample_raw (paths & keys redacted)
    app.dependency_overrides[get_current_user] = lambda: {
        "id": 1,
        "email": "osman5411@gmail.com",
        "full_name": "System Admin",
        "role": "admin",
    }
    res_admin = client.get("/api/campaigns/10/pipeline/runs/55/diagnostics")
    assert res_admin.status_code == 200
    body_admin = res_admin.json()
    assert body_admin["technical_logs"] is not None
    assert "sk-ant-secret" not in body_admin["technical_logs"]["error_message"]
    assert "/home/osman" not in body_admin["technical_logs"]["error_message"]
    assert "[REDACTED_KEY]" in body_admin["technical_logs"]["error_message"]
    assert len(body_admin["technical_logs"]["log_lines"]) == 1
    assert "[SERVER_PATH]" in body_admin["technical_logs"]["log_lines"][0]
    assert "secret_token_123456" not in body_admin["issues"][0]["sample_raw"]


def test_read_pipeline_progress_validates_live_latest_issue(diagnostics_env):
    _, campaign_dir, campaigns_root = diagnostics_env
    status_path = campaign_dir / "data" / "pipeline_status.json"
    status_path.write_text(
        json.dumps(
            {
                "phase": "filter",
                "label": "AI reviewing candidates",
                "updated_at": "2026-12-01T10:14:00+00:00",
                "issue_count": 2,
                "latest_issue": {
                    "code": "CLAUDE_SESSION_LIMIT",
                    "severity": "error",
                    "title_tr": "Claude AI Oturum Limiti Aşıldı",
                    "message_tr": "Saat 18:40 (TR) sonrası tekrar deneyin.",
                    "retry_at_tr": "18:40 (TR)",
                    "ignored_field": "should_be_stripped",
                },
            }
        ),
        encoding="utf-8",
    )

    from datetime import datetime, timezone

    progress = read_pipeline_progress(
        campaign_dir,
        campaigns_root=campaigns_root,
        run_started_at="2026-12-01T10:05:00",
        now=datetime(2026, 12, 1, 10, 15, 0, tzinfo=timezone.utc),
    )
    assert progress is not None
    assert progress["issue_count"] == 2
    assert progress["latest_issue"]["code"] == "CLAUDE_SESSION_LIMIT"
    assert "ignored_field" not in progress["latest_issue"]
