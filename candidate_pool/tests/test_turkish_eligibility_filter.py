"""Unit tests for Turkish work authorization & Turkish language eligibility filtering."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))

from filter import CandidateFilter, _build_filter_text_excerpt
from generate_queries import QueryGenerator


class TestFilterTextExcerptPreservation:
    def test_preserves_education_and_languages_on_long_profiles(self):
        long_experience = "## Experience\n" + ("Java Spring Boot microservices work. " * 140)
        education_block = "\n## Education\n### B.S. Computer Engineering at ODTÜ / METU (2015-2019)"
        languages_block = "\n## Languages\nTurkish - Native or bilingual proficiency\nEnglish - Full professional proficiency"
        full_text = f"# Engineer Profile\n\n{long_experience}{education_block}{languages_block}"

        assert len(full_text) > 4500
        excerpt = _build_filter_text_excerpt(full_text, max_chars=3000)
        assert len(excerpt) <= 3000
        assert "ODTÜ / METU" in excerpt
        assert "Turkish - Native or bilingual proficiency" in excerpt


class TestTurkishEligibilityDeterministicGuard:
    def _make_filter(self, tmp_path: Path, require_turkish: bool) -> CandidateFilter:
        campaign_dir = tmp_path / "camp"
        (campaign_dir / "input").mkdir(parents=True)
        (campaign_dir / "data").mkdir(parents=True)
        (campaign_dir / "input" / "filter_criteria.md").write_text("# Filter Criteria", encoding="utf-8")
        config = {
            "filter": {
                "model": "claude-sonnet-5",
                "require_turkish_eligibility": require_turkish,
            }
        }
        return CandidateFilter(campaign_dir, config)

    def test_not_eligible_forces_reject_even_if_model_says_accept(self, tmp_path: Path, monkeypatch):
        monkeypatch.setattr("filter._TYPESAFE_ENGLISH_CHECK_DISABLED", True)
        monkeypatch.setattr("filter._TYPESAFE_ING_CHECK_DISABLED", True)
        cf = self._make_filter(tmp_path, require_turkish=True)

        candidate = {
            "title": "Omid Rahmani",
            "url": "https://linkedin.com/in/rahmani-omid",
            "location": "Istanbul, Türkiye",
            "text": "Senior Java Engineer. Education: Kharazmi University, Tehran, Iran. Persian - Native, Turkish - Professional working proficiency.",
        }

        mock_llm_response = {
            "recommendation": "ACCEPT",
            "confidence": "HIGH",
            "candidate_location": "Istanbul, Türkiye",
            "candidate_job_title": "Java Software Engineer",
            "candidate_current_employer": "Rahgozin Rayane",
            "english_confidence": "HIGH",
            "english_confidence_reason": "Fluent English profile",
            "key_strength": "10+ yrs Java & Spring Boot",
            "main_concern": None,
            "reasoning": "Strong technical profile in Istanbul.",
            "turkish_eligibility": "NOT_ELIGIBLE",
            "turkish_eligibility_reason": "Education at Kharazmi University in Iran; Persian native, non-native Turkish.",
        }

        with patch.object(cf, "_call_model", return_value=mock_llm_response):
            result = cf._review_candidate(candidate)

        assert result["ai_review"]["recommendation"] == "REJECT"
        assert result["turkish_eligibility"] == "NOT_ELIGIBLE"
        assert "Kharazmi University" in result["ai_review"]["main_concern"]

    def test_uncertain_forces_pending_when_model_says_accept(self, tmp_path: Path, monkeypatch):
        monkeypatch.setattr("filter._TYPESAFE_ENGLISH_CHECK_DISABLED", True)
        monkeypatch.setattr("filter._TYPESAFE_ING_CHECK_DISABLED", True)
        cf = self._make_filter(tmp_path, require_turkish=True)

        candidate = {
            "title": "Ali Kaya",
            "url": "https://linkedin.com/in/alikaya-sparse",
            "location": "Istanbul, Türkiye",
            "text": "Java Developer in Istanbul, Türkiye.",
        }

        mock_llm_response = {
            "recommendation": "ACCEPT",
            "confidence": "MEDIUM",
            "candidate_location": "Istanbul, Türkiye",
            "candidate_job_title": "Java Developer",
            "candidate_current_employer": None,
            "english_confidence": "MEDIUM",
            "english_confidence_reason": "Short English summary",
            "key_strength": "Java experience",
            "main_concern": None,
            "reasoning": "Located in Istanbul.",
            "turkish_eligibility": "UNCERTAIN",
            "turkish_eligibility_reason": "Profile lacks education, language, and employer country history.",
        }

        with patch.object(cf, "_call_model", return_value=mock_llm_response):
            result = cf._review_candidate(candidate)

        assert result["ai_review"]["recommendation"] == "PENDING"
        assert result["turkish_eligibility"] == "UNCERTAIN"
        assert "manual HR verification required" in result["ai_review"]["main_concern"]

    def test_eligible_foreign_sounding_name_remains_accept(self, tmp_path: Path, monkeypatch):
        monkeypatch.setattr("filter._TYPESAFE_ENGLISH_CHECK_DISABLED", True)
        monkeypatch.setattr("filter._TYPESAFE_ING_CHECK_DISABLED", True)
        cf = self._make_filter(tmp_path, require_turkish=True)

        candidate = {
            "title": "Darius Karimi",
            "url": "https://linkedin.com/in/dariuskarimi",
            "location": "Istanbul, Türkiye",
            "text": "Senior Java Engineer at Akbank. B.S. Computer Engineering, İTÜ (Istanbul Technical University). Languages: Turkish - Native or bilingual proficiency.",
        }

        mock_llm_response = {
            "recommendation": "ACCEPT",
            "confidence": "HIGH",
            "candidate_location": "Istanbul, Türkiye",
            "candidate_job_title": "Senior Java Engineer",
            "candidate_current_employer": "Akbank",
            "english_confidence": "HIGH",
            "english_confidence_reason": "Fluent English profile",
            "key_strength": "Java & banking experience at Akbank",
            "main_concern": None,
            "reasoning": "ITÜ graduate with native Turkish and Akbank experience.",
            "turkish_eligibility": "ELIGIBLE",
            "turkish_eligibility_reason": "ITÜ graduate, Akbank career, native Turkish proficiency.",
        }

        with patch.object(cf, "_call_model", return_value=mock_llm_response):
            result = cf._review_candidate(candidate)

        assert result["ai_review"]["recommendation"] == "ACCEPT"
        assert result["turkish_eligibility"] == "ELIGIBLE"

    def test_flag_disabled_preserves_legacy_behavior(self, tmp_path: Path, monkeypatch):
        monkeypatch.setattr("filter._TYPESAFE_ENGLISH_CHECK_DISABLED", True)
        monkeypatch.setattr("filter._TYPESAFE_ING_CHECK_DISABLED", True)
        cf = self._make_filter(tmp_path, require_turkish=False)

        mock_llm_response = {
            "recommendation": "ACCEPT",
            "confidence": "HIGH",
            "candidate_location": "Istanbul, Türkiye",
            "candidate_job_title": "Java Engineer",
            "candidate_current_employer": "Foreign Co",
            "english_confidence": "HIGH",
            "english_confidence_reason": "Fluent English",
            "key_strength": "Strong Java",
            "main_concern": None,
            "reasoning": "Good technical match.",
        }

        with patch.object(cf, "_call_model", return_value=mock_llm_response):
            result = cf._review_candidate({"title": "Test", "url": "https://linkedin.com/in/test", "text": "Java"})

        assert result["ai_review"]["recommendation"] == "ACCEPT"
        assert "turkish_eligibility" not in result


class TestQueryGeneratorTurkishEligibility:
    def test_query_prompt_includes_eligibility_guidance_only_when_enabled(self, tmp_path: Path):
        camp_dir = tmp_path / "camp_q"
        (camp_dir / "input").mkdir(parents=True)
        (camp_dir / "input" / "job_description.md").write_text("Java Engineer", encoding="utf-8")
        (camp_dir / "input" / "filter_criteria.md").write_text("Java 5+ years", encoding="utf-8")

        qgen_on = QueryGenerator(camp_dir, {"filter": {"require_turkish_eligibility": True}})
        prompt_on = qgen_on._build_prompt("turkey", "Focus on Turkey")
        assert "LOCAL ELIGIBILITY FOCUS" in prompt_on

        qgen_off = QueryGenerator(camp_dir, {"filter": {"require_turkish_eligibility": False}})
        prompt_off = qgen_off._build_prompt("turkey", "Focus on Turkey")
        assert "LOCAL ELIGIBILITY FOCUS" not in prompt_off
