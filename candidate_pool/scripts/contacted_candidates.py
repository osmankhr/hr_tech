"""Contacted candidates loader, normalizer, and matcher.

Eliminates previously contacted candidates based on an Excel or CSV file
tracked by recruiters (matching on Candidate Name with Turkish/English
diacritic tolerance, and/or URL if present).
"""
from __future__ import annotations

import logging
import os
import re
import unicodedata
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import pandas as pd

logger = logging.getLogger(__name__)

# Common titles and honorifics that may precede or follow candidate names
HONORIFICS = {
    "dr",
    "dr.",
    "prof",
    "prof.",
    "doc",
    "doc.",
    "doç",
    "doç.",
    "eng",
    "phd",
    "ph.d.",
    "msc",
    "m.sc.",
    "bsc",
    "b.sc.",
    "mr",
    "mr.",
    "ms",
    "ms.",
    "mrs",
    "mrs.",
    "av",
    "av.",
}

# Candidate name column aliases in recruiter spreadsheets
NAME_COLUMN_ALIASES = [
    "candidate name",
    "candidate_name",
    "candidatename",
    "candidate",
    "candidates",
    "candidate full name",
    "applicant",
    "applicant name",
    "talent",
    "talent name",
    "contact",
    "contact name",
    "person",
    "person name",
    "full name",
    "fullname",
    "name",
    "ad soyad",
    "ad_soyad",
    "ad soyadi",
    "adi soyadi",
    "ad ve soyad",
    "adi ve soyadi",
    "ad / soyad",
    "ad - soyad",
    "ad / soyadi",
    "aday adi",
    "aday adı",
    "aday ad soyad",
    "aday adi soyad",
    "aday adi soyadi",
    "aday adı soyadı",
    "adayin adi",
    "adayın adı",
    "adayin adi soyadi",
    "adayın adı soyadı",
    "aday",
    "adaylar",
    "isim",
    "isim soyad",
    "isim soyisim",
    "isim ve soyisim",
    "aday ismi",
    "aday bilgisi",
    "gorusulen aday",
    "görüşülen aday",
    "gorusulen kisi",
    "görüşülen kişi",
]

FIRST_NAME_ALIASES = [
    "first name",
    "first_name",
    "firstname",
    "ad",
    "adi",
    "adı",
    "isim",
]

LAST_NAME_ALIASES = [
    "last name",
    "last_name",
    "lastname",
    "soyad",
    "soyadi",
    "soyadı",
    "soyisim",
]

# Profile URL column aliases
URL_COLUMN_ALIASES = [
    "url",
    "urls",
    "link",
    "links",
    "baglanti",
    "bağlantı",
    "linkedin",
    "linkedin_url",
    "linkedin url",
    "linkedin profili",
    "linkedin profile",
    "linkedin link",
    "linkedin linki",
    "github",
    "github_url",
    "github url",
    "github profili",
    "github profile",
    "github link",
    "huggingface",
    "huggingface_url",
    "huggingface url",
    "huggingface profili",
    "kaggle",
    "kaggle_url",
    "kaggle url",
    "kaggle profili",
    "profile_url",
    "profile url",
    "profile link",
    "profile linki",
    "profile",
    "profiles",
    "profil",
    "profil_url",
    "profil url",
    "profil linki",
    "profil_linki",
    "profil baglantisi",
    "profil bağlantısı",
    "cv",
    "cv_link",
    "cv link",
    "ozgecmis",
    "özgeçmiş",
    "özgeçmiş linki",
]


def clean_header_text(val: Any) -> str:
    """Strip punctuation and normalize header names for resilient comparison."""
    if val is None:
        return ""
    norm = normalize_turkish_text(str(val)).strip()
    cleaned = re.sub(r"[^a-z0-9ğüşıöçâ\s]", " ", norm)
    return " ".join(cleaned.split())


def is_candidate_name_header(val: Any) -> bool:
    """Resiliently identify if a column represents a candidate's full name."""
    cleaned = clean_header_text(val)
    if not cleaned or len(cleaned) > 60:
        return False
    tokens = set(cleaned.split())
    # Guard against non-candidate names (interviewer, company, school)
    disallowed = {
        "interviewer",
        "mulakatci",
        "mülakatçı",
        "recruiter",
        "firm",
        "sirket",
        "şirket",
        "company",
        "school",
        "okul",
        "customer",
        "client",
        "pozisyon",
        "position",
        "role",
    }
    if any(d in tokens for d in disallowed):
        return False
    if cleaned in NAME_COLUMN_ALIASES or normalize_turkish_text(str(val)).strip() in NAME_COLUMN_ALIASES:
        return True
    if {"candidate", "name"}.issubset(tokens):
        return True
    if {"full", "name"}.issubset(tokens):
        return True
    if {"ad", "soyad"}.issubset(tokens) or {"adi", "soyadi"}.issubset(tokens) or {"ad", "soyisim"}.issubset(tokens):
        return True
    if {"aday", "ad"}.issubset(tokens) or {"aday", "adi"}.issubset(tokens) or {"aday", "soyad"}.issubset(tokens) or {"aday", "soyadi"}.issubset(tokens):
        return True
    if {"isim", "soyad"}.issubset(tokens) or {"isim", "soyisim"}.issubset(tokens):
        return True
    return False


def is_first_name_header(val: Any) -> bool:
    """Identify if a column represents a candidate's first name."""
    cleaned = clean_header_text(val)
    if not cleaned or len(cleaned) > 30:
        return False
    tokens = set(cleaned.split())
    disallowed = {"interviewer", "recruiter", "company", "firm", "school"}
    if any(d in tokens for d in disallowed):
        return False
    return cleaned in FIRST_NAME_ALIASES or {"first", "name"}.issubset(tokens) or cleaned in ("ad", "adi", "adı", "isim")


def is_last_name_header(val: Any) -> bool:
    """Identify if a column represents a candidate's last name / surname."""
    cleaned = clean_header_text(val)
    if not cleaned or len(cleaned) > 30:
        return False
    tokens = set(cleaned.split())
    disallowed = {"interviewer", "recruiter", "company", "firm", "school"}
    if any(d in tokens for d in disallowed):
        return False
    return cleaned in LAST_NAME_ALIASES or {"last", "name"}.issubset(tokens) or cleaned in ("soyad", "soyadi", "soyadı", "soyisim")


def is_url_header(val: Any) -> bool:
    """Identify if a column represents a candidate profile URL or link."""
    cleaned = clean_header_text(val)
    if not cleaned or len(cleaned) > 60:
        return False
    if cleaned in URL_COLUMN_ALIASES or normalize_turkish_text(str(val)).strip() in URL_COLUMN_ALIASES:
        return True
    tokens = set(cleaned.split())
    if "linkedin" in tokens or "github" in tokens or "kaggle" in tokens or "huggingface" in tokens:
        return True
    if "profile" in tokens and ("url" in tokens or "link" in tokens):
        return True
    if "profil" in tokens and ("url" in tokens or "link" in tokens or "linki" in tokens or "baglanti" in tokens or "bağlantı" in tokens):
        return True
    if "cv" in tokens and ("url" in tokens or "link" in tokens):
        return True
    return False

# Turkish to Latin character transliteration map
_TURKISH_CHAR_MAP = str.maketrans(
    {
        "I": "i",
        "İ": "i",
        "ı": "i",
        "i": "i",
        "Ğ": "g",
        "ğ": "g",
        "Ü": "u",
        "ü": "u",
        "Ş": "s",
        "ş": "s",
        "Ö": "o",
        "ö": "o",
        "Ç": "c",
        "ç": "c",
        "Â": "a",
        "â": "a",
        "Î": "i",
        "î": "i",
        "Û": "u",
        "û": "u",
    }
)


def normalize_turkish_text(text: str) -> str:
    """Normalize Turkish and English strings to lowercase ASCII tokens."""
    if not text or not isinstance(text, str):
        return ""
    translated = text.translate(_TURKISH_CHAR_MAP).lower()
    decomposed = unicodedata.normalize("NFKD", translated)
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    cleaned = re.sub(r"[^a-z0-9\s]", " ", stripped)
    return re.sub(r"\s+", " ", cleaned).strip()


def clean_candidate_name(name: str) -> str:
    """Normalize name and strip known honorifics/prefixes/suffixes."""
    tokens = normalize_turkish_text(name).split()
    while tokens and tokens[0] in HONORIFICS:
        tokens.pop(0)
    while tokens and tokens[-1] in HONORIFICS:
        tokens.pop()
    return " ".join(tokens)


def normalize_url(url: str) -> str:
    """Normalize a candidate URL for reliable comparison."""
    if not url or not isinstance(url, str):
        return ""
    raw = url.strip()
    if not raw:
        return ""
    if not raw.startswith("http://") and not raw.startswith("https://"):
        raw = "https://" + raw
    try:
        parsed = urlparse(raw)
        netloc = parsed.netloc.lower()
        if netloc.startswith("www."):
            netloc = netloc[4:]
        # Normalize regional linkedin subdomains: tr.linkedin.com -> linkedin.com
        if "linkedin.com" in netloc:
            netloc = "linkedin.com"
        path = parsed.path.rstrip("/")
        return f"{netloc}{path}".lower()
    except Exception:
        return ""


def extract_name_from_title(title: str) -> str:
    """Extract candidate name from search result title (e.g. LinkedIn headline)."""
    if not title:
        return ""
    # Split by standard title delimiters like " - ", " | ", " – ", " — ", ": ", " • "
    parts = re.split(r"\s*[-–—|:•]\s+", title.strip())
    name_part = parts[0].strip() if parts else title.strip()
    name_part = re.sub(r"\s*\|\s*LinkedIn.*$", "", name_part, flags=re.IGNORECASE).strip()
    return clean_candidate_name(name_part)



_LINKEDIN_SEGMENT_RE = re.compile(r"/(?:in|pub)/([^/?#]+)")
_LINKEDIN_SUFFIX_RE = re.compile(r"-[0-9a-z]+$")
_PLATFORM_SEGMENT_RE = re.compile(r"(?:github\.com|huggingface\.co|kaggle\.com)/([^/?#]+)")


class ContactedCandidatesStore:
    """In-memory index of previously contacted candidates."""

    def __init__(self, file_path: Path | str | None = None) -> None:
        self.file_path: Path | None = Path(file_path).resolve() if file_path else None
        self.contacted_names: set[str] = set()
        self.contacted_urls: set[str] = set()
        self.contacted_slugs: dict[str, str] = {}
        self._max_name_words: int = 2
        self.contacted_records_by_name: dict[str, dict[str, Any]] = {}
        self.contacted_records_by_url: dict[str, dict[str, Any]] = {}
        if self.file_path:
            self.load(self.file_path)

    def is_empty(self) -> bool:
        return len(self.contacted_names) == 0 and len(self.contacted_urls) == 0

    def load(self, path: Path | str) -> None:
        file_path = Path(path).resolve()
        if not file_path.exists():
            logger.warning("Contacted candidates file not found: %s", file_path)
            return

        self.file_path = file_path
        dfs: list[pd.DataFrame] = []
        suffix = file_path.suffix.lower()

        try:
            if suffix in (".xlsx", ".xls"):
                excel_file = pd.ExcelFile(file_path)
                for sheet_name in excel_file.sheet_names:
                    try:
                        df = excel_file.parse(sheet_name)
                        if not df.empty:
                            dfs.append(df)
                    except Exception as sheet_err:
                        logger.warning("Could not parse sheet %s in %s: %s", sheet_name, file_path.name, sheet_err)
            elif suffix == ".csv":
                try:
                    df = pd.read_csv(file_path)
                    # If single column with semicolon or tab headers, re-read with detected delimiter
                    if len(df.columns) == 1 and any(delim in str(df.columns[0]) for delim in (";", "\t")):
                        delim = ";" if ";" in str(df.columns[0]) else "\t"
                        df = pd.read_csv(file_path, sep=delim)
                    if not df.empty:
                        dfs.append(df)
                except Exception as csv_err:
                    logger.warning("Failed to parse CSV %s: %s", file_path.name, csv_err)
            else:
                logger.warning("Unsupported contacted candidates file extension: %s", suffix)
                return
        except Exception as e:
            logger.exception("Failed to read contacted candidates file %s: %s", file_path, e)
            return

        for df in dfs:
            self._extract_from_df(df)

        logger.info(
            "Loaded %d contacted candidate names and %d URLs from %s",
            len(self.contacted_names),
            len(self.contacted_urls),
            file_path.name,
        )

    def _promote_header_if_needed(self, df: pd.DataFrame) -> pd.DataFrame:
        """If the initial DataFrame has dummy or unaligned headers (e.g. Unnamed: 0), inspect top rows for true header."""
        if df.empty:
            return df

        def is_header_name(val):
            return (
                is_candidate_name_header(val)
                or is_url_header(val)
                or is_first_name_header(val)
                or is_last_name_header(val)
            )

        def has_recognized_col(cols):
            return any(is_header_name(c) for c in cols)

        if has_recognized_col(df.columns):
            return df

        for idx in range(min(15, len(df))):
            row_vals = df.iloc[idx].tolist()
            if has_recognized_col(row_vals):
                new_header = [str(v).strip() for v in row_vals]
                new_df = df.iloc[idx + 1:].copy()
                new_df.columns = new_header
                return new_df

        return df

    def _extract_from_df(self, df: pd.DataFrame) -> None:
        df = self._promote_header_if_needed(df)

        # Normalize column header names: raw lower, Turkish normalized, and clean punctuation-stripped
        col_map = {}
        col_clean_map = {}
        for col in df.columns:
            raw_key = str(col).strip().lower()
            norm_key = normalize_turkish_text(str(col)).strip()
            clean_key = clean_header_text(col)
            col_map[raw_key] = col
            col_map[norm_key] = col
            col_clean_map[clean_key] = col

        # Look for candidate name column
        name_col = None
        for col in df.columns:
            if is_candidate_name_header(col):
                name_col = col
                break

        if name_col is None:
            for alias in NAME_COLUMN_ALIASES:
                norm_alias = normalize_turkish_text(alias).strip()
                clean_alias = clean_header_text(alias)
                if alias in col_map:
                    name_col = col_map[alias]
                    break
                if norm_alias in col_map:
                    name_col = col_map[norm_alias]
                    break
                if clean_alias in col_clean_map:
                    name_col = col_clean_map[clean_alias]
                    break

        # Look for split first name and last name columns
        first_col = None
        last_col = None
        if name_col is None:
            for col in df.columns:
                if is_first_name_header(col) and first_col is None:
                    first_col = col
                elif is_last_name_header(col) and last_col is None:
                    last_col = col

            if first_col is None:
                for alias in FIRST_NAME_ALIASES:
                    norm_alias = normalize_turkish_text(alias).strip()
                    clean_alias = clean_header_text(alias)
                    if alias in col_map:
                        first_col = col_map[alias]
                        break
                    if norm_alias in col_map:
                        first_col = col_map[norm_alias]
                        break
                    if clean_alias in col_clean_map:
                        first_col = col_clean_map[clean_alias]
                        break

            if last_col is None:
                for alias in LAST_NAME_ALIASES:
                    norm_alias = normalize_turkish_text(alias).strip()
                    clean_alias = clean_header_text(alias)
                    if alias in col_map:
                        last_col = col_map[alias]
                        break
                    if norm_alias in col_map:
                        last_col = col_map[norm_alias]
                        break
                    if clean_alias in col_clean_map:
                        last_col = col_clean_map[clean_alias]
                        break

        # Identify ALL URL columns
        url_cols = []
        for col in df.columns:
            if is_url_header(col):
                url_cols.append(col)

        for alias in URL_COLUMN_ALIASES:
            norm_alias = normalize_turkish_text(alias).strip()
            clean_alias = clean_header_text(alias)
            if alias in col_map and col_map[alias] not in url_cols:
                url_cols.append(col_map[alias])
            if norm_alias in col_map and col_map[norm_alias] not in url_cols:
                url_cols.append(col_map[norm_alias])
            if clean_alias in col_clean_map and col_clean_map[clean_alias] not in url_cols:
                url_cols.append(col_clean_map[clean_alias])

        url_pattern = re.compile(
            r"(https?://[^\s\"'<>]+|linkedin\.com/[^\s\"'<>]+|github\.com/[^\s\"'<>]+|huggingface\.co/[^\s\"'<>]+|kaggle\.com/[^\s\"'<>]+)",
            re.IGNORECASE,
        )

        for _, row in df.iterrows():
            row_dict: dict[str, Any] = {}
            for col_name, val in row.items():
                if pd.notna(val):
                    val_str = str(val).strip()
                    if val_str:
                        row_dict[str(col_name)] = val_str

            # 1. Candidate Name
            cand_name = None
            if name_col is not None and name_col in row and pd.notna(row[name_col]):
                cand_name = str(row[name_col]).strip()
            elif first_col is not None and last_col is not None and first_col in row and last_col in row:
                fn = str(row[first_col]).strip() if pd.notna(row[first_col]) else ""
                ln = str(row[last_col]).strip() if pd.notna(row[last_col]) else ""
                if fn or ln:
                    cand_name = f"{fn} {ln}".strip()

            if cand_name:
                cleaned = clean_candidate_name(cand_name)
                if cleaned and len(cleaned) >= 2:
                    self.contacted_names.add(cleaned)
                    if cleaned not in self.contacted_records_by_name:
                        self.contacted_records_by_name[cleaned] = row_dict
                    words = cleaned.split()
                    if len(words) >= 2:
                        self._max_name_words = max(self._max_name_words, min(len(words), 5))
                        self.contacted_slugs.setdefault("-".join(words), cleaned)
                        self.contacted_slugs.setdefault("".join(words), cleaned)

            # 2. Extract URLs from identified URL columns
            found_urls = set()
            for u_col in url_cols:
                if u_col in row and pd.notna(row[u_col]):
                    val_str = str(row[u_col]).strip()
                    norm = normalize_url(val_str)
                    if norm:
                        found_urls.add(norm)

            # 3. Fallback: scan all cells in row for URLs
            for val in row_dict.values():
                for match in url_pattern.findall(val):
                    norm = normalize_url(match)
                    if norm:
                        found_urls.add(norm)

            for norm in found_urls:
                self.contacted_urls.add(norm)
                if norm not in self.contacted_records_by_url:
                    self.contacted_records_by_url[norm] = row_dict

    def _build_name_match(self, match_type: str, contacted: str) -> dict[str, Any]:
        return {
            "match_type": match_type,
            "matched_key": contacted,
            "recruiter_record": dict(self.contacted_records_by_name.get(contacted, {})),
        }

    def get_contacted_match(self, candidate: dict[str, Any]) -> dict[str, Any] | None:
        """Return match details and recruiter metadata if candidate matches contacted store in O(1)."""
        if self.is_empty():
            return None

        # 1. Direct URL match
        cand_url = candidate.get("url") or ""
        cand_url_norm = normalize_url(cand_url)
        if cand_url_norm and cand_url_norm in self.contacted_urls:
            return {
                "match_type": "url",
                "matched_key": cand_url_norm,
                "recruiter_record": dict(self.contacted_records_by_url.get(cand_url_norm, {})),
            }

        # 2. Direct candidate name field match
        direct_name = clean_candidate_name(candidate.get("name") or "")
        if direct_name and direct_name in self.contacted_names:
            return self._build_name_match("direct_name", direct_name)

        # 3. Extracted title name match
        title = candidate.get("title") or ""
        title_name = extract_name_from_title(title)
        if title_name and title_name in self.contacted_names:
            return self._build_name_match("title_name", title_name)

        # 4. Contiguous multi-word phrase match in normalized title
        norm_title = normalize_turkish_text(title)
        if norm_title:
            title_words = norm_title.split()
            max_n = min(self._max_name_words, len(title_words))
            for n in range(2, max_n + 1):
                for i in range(len(title_words) - n + 1):
                    phrase = " ".join(title_words[i : i + n])
                    if phrase in self.contacted_names:
                        return self._build_name_match("title_phrase", phrase)

        # 5. LinkedIn & community platform URL slug match
        cand_url_lower = cand_url.lower()
        if cand_url_lower and self.contacted_slugs:
            li_match = _LINKEDIN_SEGMENT_RE.search(cand_url_lower)
            if li_match:
                seg = li_match.group(1)
                if seg in self.contacted_slugs:
                    return self._build_name_match("linkedin_slug", self.contacted_slugs[seg])
                base_seg = _LINKEDIN_SUFFIX_RE.sub("", seg)
                if base_seg and base_seg in self.contacted_slugs:
                    return self._build_name_match("linkedin_slug", self.contacted_slugs[base_seg])

            plat_match = _PLATFORM_SEGMENT_RE.search(cand_url_lower)
            if plat_match:
                seg = plat_match.group(1)
                if seg in self.contacted_slugs:
                    return self._build_name_match("platform_slug", self.contacted_slugs[seg])

        return None

    def is_contacted(self, candidate: dict[str, Any]) -> bool:
        """Check if candidate matches any contacted candidate by URL or name."""
        return self.get_contacted_match(candidate) is not None


def resolve_contacted_candidates_path(campaign_dir: Path, config: dict[str, Any]) -> Path | None:
    """Find the configured or default contacted candidates file path."""
    # 1. Configured path in campaign.yaml (under dedup or search)
    configured = (
        config.get("dedup", {}).get("contacted_candidates_path")
        or config.get("search", {}).get("contacted_candidates_path")
    )
    if configured:
        p = Path(configured)
        if not p.is_absolute():
            p = (campaign_dir / p).resolve()
        if p.exists():
            return p
        logger.warning("Configured contacted_candidates_path not found: %s", p)

    # 2. Ambient environment variable
    env_path = os.environ.get("CONTACTED_CANDIDATES_PATH")
    if env_path:
        p = Path(env_path).resolve()
        if p.exists():
            return p
        logger.warning("Environment CONTACTED_CANDIDATES_PATH not found: %s", p)

    # 3. Standard fallback locations inside campaign directory
    candidates = [
        campaign_dir / "input" / "contacted_candidates.xlsx",
        campaign_dir / "input" / "contacted_candidates.xls",
        campaign_dir / "input" / "contacted_candidates.csv",
        campaign_dir / "input" / "contacted.xlsx",
        campaign_dir / "input" / "contacted.csv",
    ]
    for p in candidates:
        if p.exists():
            return p

    # 4. Global shared fallback locations across all campaigns
    global_dir = Path(__file__).resolve().parent.parent / "data"
    global_candidates = [
        global_dir / "contacted_candidates.xlsx",
        global_dir / "contacted_candidates.xls",
        global_dir / "contacted_candidates.csv",
        global_dir / "contacted.xlsx",
        global_dir / "contacted.csv",
    ]
    for p in global_candidates:
        if p.exists():
            return p

    return None
