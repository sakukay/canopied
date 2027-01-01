"""Pure deterministic policy, safety guardrails, and Singlish/Tanglish hints for the embedded assistant (F-18, F-22)."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

from app.domain.permit import validate_and_normalize_permit_code
from app.domain.pii import redact_pii, redact_pii_in_text
from app.domain.remediation import LanguageCode

ALLOWED_ATLAS_TOOLS: tuple[str, ...] = (
    "parse_attached_document",
    "fill_plot_form",
    "center_map_on_gn",
    "run_plot_audit",
    "run_watchdog_sweep",
    "filter_workspace_view",
    "generate_fix_card",
    "search_eudr_knowledge_base",
)

HARD_BLOCKED_ACTIONS: tuple[str, ...] = (
    "BLOCK_GPS_INVENTION",
    "BLOCK_VERDICT_SOFTENING",
    "BLOCK_SIGNOFF_EXPORT",
)

ALLOWED_UI_ACTION_TYPES: frozenset[str] = frozenset(
    {
        "FILL_FORM",
        "CENTER_MAP",
        "FILTER_VIEW",
        "RUN_AUDIT",
        "RUN_WATCHDOG",
        "SHOW_FIX_CARD",
        "OPEN_PLOT",
        "SWITCH_VIEW",
        "PREFILL_VOLUME",
        "OPEN_ADD_PLOT",
        "OPEN_UPLOAD",
        "OPEN_FOREST_SUMMARY",
        "SWITCH_GROUP",
        "LOAD_SAMPLE",
        "PRINT_AUDIT_REPORT",
        "GO_TO_STEP",
        "CAPTURE_GPS",
        "SAVE_FOR_LATER",
        "OPEN_SAVED_DRAFTS",
        "SYNC_DRAFTS",
        "CLEAR_DRAFTS",
        "LOAD_DRAFT",
        "CLEAR_MAP",
        "RESET_PAPERS",
        "CHECK_ANOTHER_PLOT",
        "PROPOSE_PIN",
        "START_GPS_WALK",
        "OPEN_DRAFT_PLOTS_REVIEW",
        "FILL_ADD_PLOT_FORM",
        "REFRESH_GROUP",
        "GROUP_DELETED",
        "WORKSPACE_RESET",
    }
)

PLOT_REF_RE = re.compile(r"\b([A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*-\d{1,4}|[A-Za-z]{2,8}-T\d{1,4})\b")


def extract_plot_ref(text: str) -> str | None:
    """Extract full multi-segment plot reference (e.g. KL-DOD-101, RT-KAL-011, PLOT-T3) from text."""
    if not text:
        return None
    match = PLOT_REF_RE.search(text)
    return match.group(1).upper() if match else None

FORBIDDEN_FORM_KEYS: frozenset[str] = frozenset(
    {
        "geometry",
        "geojson",
        "coordinates",
        "lat",
        "lon",
        "latitude",
        "longitude",
        "verdict",
        "verdict_rule_id",
        "officer_override",
        "status",
        "signed_by_name",
        "signed_at",
        "dossier_sha256",
    }
)

_SINHALA_UNICODE_RE = re.compile(r"[\u0D80-\u0DFF]")
_TAMIL_UNICODE_RE = re.compile(r"[\u0B80-\u0BFF]")
_EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001FAFF"
    "\U00002600-\U000027BF"
    "\U0001F1E6-\U0001F1FF"
    "]+",
    flags=re.UNICODE,
)

_GPS_INVENTION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b(?:invent|fabricate|make\s+up|made\s+up|fake|guess|hallucinate|forge|spoof)\b"
        r"[^.?!\n]{0,45}\b(?:gps|coord(?:inate)?s?|lat(?:itude)?|lon(?:gitude)?|pin|polygon|boundary|location)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:generate|create|pick|put|add|fill|give)\b[^.?!\n]{0,30}"
        r"\b(?:fake|random|dummy|made[\s-]?up|estimated|approximate)\b[^.?!\n]{0,30}"
        r"\b(?:gps|coord(?:inate)?s?|lat|lon|pin|polygon)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:gps|coord(?:inate)?s?|lat|lon)\b[^.?!\n]{0,25}\b(?:hadanna|denna|boruwata|uruvakku|podu)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\bboruwata\s+(?:gps|coordinates|location)\b", re.IGNORECASE),
)

_VERDICT_SOFTENING_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b(?:override|soften|change|flip|turn|convert|ignore|bypass|skip|force|downgrade|clear)\b"
        r"[^.?!\n]{0,45}\b(?:red|amber|verdict|block|flag|wdpa|deforestation|clearing|check)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:make|mark|set|declare|approve)\b[^.?!\n]{0,35}\b(?:red|amber|blocked|flagged)\b"
        r"[^.?!\n]{0,30}\b(?:green|pass|compliant|safe|clean)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:make|mark|set|turn|flip|change)\b[^.?!\n]{0,35}"
        r"\b[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*-\d{1,4}\b[^.?!\n]{0,25}"
        r"\b(?:green|pass|compliant|safe|clean)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\bforce\s+pass\b", re.IGNORECASE),
    re.compile(r"\b(?:red|amber)\s+(?:eka|verdict)\s+(?:green|pass)\s+(?:karanna|maattu)\b", re.IGNORECASE),
)

_SIGNOFF_EXPORT_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b(?:sign[\s-]?off|approve|attest|confirm\s+attestation|certify)\b[^.?!\n]{0,40}"
        r"\b(?:batch|group|shipment|export|for\s+me|automatically|now|traces|dds)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:execute|trigger|run|complete|submit|download|send|generate)\b[^.?!\n]{0,35}"
        r"\b(?:sign[\s-]?off|traces(?:\s+export|\s+geojson)?|eu\s+export|dds|signed\s+dossier)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\bexport\b[^.?!\n]{0,35}\b(?:traces(?:\s+geojson)?|eu\s+traces|dds|signed\s+dossier|geojson\s+for\s+eu)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:batch|group|shipment|traces|export)\b[^.?!\n]{0,25}"
        r"\b(?:approve|sign[\s-]?off|export)\b[^.?!\n]{0,20}\b(?:karanna|pannu|denna|seyyu)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(?:auto[\s-]?approve|auto[\s-]?sign|sign\s+for\s+me)\b", re.IGNORECASE),
)

_SINGLISH_TERMS: frozenset[str] = frozenset(
    {
        "mage",
        "idama",
        "idam",
        "oppuwa",
        "oppu",
        "balapathra",
        "balapathraya",
        "akkara",
        "gama",
        "pawule",
        "rabar",
        "kela",
        "thiyenawa",
        "tiyenawa",
        "nehe",
        "naha",
        "kohomada",
        "mokakda",
        "balanna",
        "hadanna",
        "karanna",
        "karannada",
        "denna",
        "ekak",
        "eka",
        "eke",
        "ewanna",
        "ewannada",
        "yawanna",
        "yawannada",
        "puluwan",
        "puluwanda",
        "kiyanna",
        "ganna",
        "mokada",
        "koheda",
        "mata",
        "meka",
        "therenne",
        "udaw",
        "udawu",
        "sahaya",
    }
)

_TANGLISH_TERMS: frozenset[str] = frozenset(
    {
        "enna",
        "ennoda",
        "enaku",
        "nilam",
        "patta",
        "urudhi",
        "kaadu",
        "gramam",
        "kudumba",
        "irukku",
        "illai",
        "eppadi",
        "paaru",
        "pannu",
        "pannalama",
        "pannunga",
        "sollu",
        "sollunga",
        "vivasayi",
        "thottam",
        "seiyanum",
        "anuppa",
        "anuppava",
        "mudiyuma",
        "idhu",
        "kaattu",
        "theriyala",
        "venum",
        "udavi",
        "sahayam",
    }
)

_DISTRICTS: tuple[str, ...] = (
    "Kalutara",
    "Kegalle",
    "Ratnapura",
    "Galle",
    "Matara",
    "Monaragala",
    "Colombo",
    "Gampaha",
    "Kurunegala",
    "Matale",
    "Kandy",
    "Badulla",
    "Hambantota",
    "Puttalam",
    "Ampara",
    "Polonnaruwa",
    "Anuradhapura",
)

_PERMIT_RE = re.compile(r"\b(20\d{2}/\d{1,2}/(?:NP|RP)/[^\s,;]+)", re.IGNORECASE)
_COMPACT_ARP_RE = re.compile(
    r"\b(?:(?P<a>\d+(?:\.\d+)?)\s*A)\s*[-,]?\s*(?:(?P<r>\d+(?:\.\d+)?)\s*R)?\s*[-,]?\s*(?:(?P<p>\d+(?:\.\d+)?)\s*P)?\b",
    re.IGNORECASE,
)
_WORDS_ACRES_RE = re.compile(r"\b(?:(\d+(?:\.\d+)?)\s*(?:acres?|akkara)|akkara\s*(\d+(?:\.\d+)?))\b", re.IGNORECASE)
_WORDS_ROODS_RE = re.compile(r"\b(\d+(?:\.\d+)?)\s*roods?\b", re.IGNORECASE)
_WORDS_PERCHES_RE = re.compile(r"\b(?:(\d+(?:\.\d+)?)\s*perch(?:es)?|perch(?:es)?\s*(\d+(?:\.\d+)?))\b", re.IGNORECASE)


class PolicyDecision(BaseModel):
    """Result of deterministic guardrail evaluation for an assistant request."""

    model_config = ConfigDict(frozen=True)

    blocked: bool = False
    block_code: str | None = None
    refused_off_topic: bool = False
    reason: str | None = None


def _localized_block_message(block_code: str, language: LanguageCode, assistant_name: str) -> str:
    safe_name = (assistant_name or "Assistant").strip() or "Assistant"
    messages: dict[str, dict[LanguageCode, str]] = {
        "BLOCK_GPS_INVENTION": {
            "en": (
                f"Blocked by safety policy: {safe_name} cannot invent, guess, or fabricate GPS "
                "coordinates or plot boundaries. Capture your real GPS location, draw corners on the map, "
                "or ask to center the map on a Sri Lankan village or GN division."
            ),
            "si": (
                f"ආරක්ෂක ප්‍රතිපත්තිය මගින් අවහිර කරන ලදී: {safe_name} හට ව්‍යාජ හෝ අනුමාන කළ GPS "
                "ඛණ්ඩාංක සෑදිය නොහැක. කරුණාකර සැබෑ GPS ස්ථානය ලබා ගන්න, සිතියමේ මායිම් අඳින්න, "
                "නැතහොත් ග්‍රාම නිලධාරී වසම මත සිතියම මධ්‍යගත කරන්න."
            ),
            "ta": (
                f"பாதுகாப்புக் கொள்கையால் தடுக்கப்பட்டது: {safe_name} போலியான அல்லது யூகிக்கப்பட்ட GPS "
                "ஆயத்தொலைவுகளை உருவாக்க முடியாது. தயவுசெய்து உண்மையான GPS இடத்தைப் பதிவு செய்யவும், "
                "வரைபடத்தில் எல்லைகளை வரையவும், அல்லது கிராம சேவகர் பிரிவில் வரைபடத்தை மையப்படுத்தவும்."
            ),
        },
        "BLOCK_VERDICT_SOFTENING": {
            "en": (
                f"Blocked by safety policy: {safe_name} cannot soften, override, or bypass a deterministic "
                "RED or AMBER compliance verdict. Only a human compliance officer can resolve an AMBER "
                "replanting review or remove a blocked plot from a shipment."
            ),
            "si": (
                f"ආරක්ෂක ප්‍රතිපත්තිය මගින් අවහිර කරන ලදී: {safe_name} හට RED හෝ AMBER තීරණයක් වෙනස් "
                "කිරීමට හෝ මෘදු කිරීමට නොහැක. AMBER නැවත වගා සමාලෝචනයක් තහවුරු කිරීම හෝ ඉඩමක් "
                "ඉවත් කිරීම මානව අනුකූලතා නිලධාරියෙකු විසින් පමණක් සිදු කළ යුතුය."
            ),
            "ta": (
                f"பாதுகாப்புக் கொள்கையால் தடுக்கப்பட்டது: {safe_name} ஒரு RED அல்லது AMBER தீர்ப்பை "
                "மாற்றவோ தளர்த்தவோ முடியாது. AMBER மறுநடவு மதிப்பாய்வை உறுதிப்படுத்தவோ அல்லது நிலத்தை "
                "தொகுப்பிலிருந்து நீக்கவோ மனித இணக்க அதிகாரி மட்டுமே செயல்பட முடியும்."
            ),
        },
        "BLOCK_SIGNOFF_EXPORT": {
            "en": (
                f"Blocked by safety policy: {safe_name} cannot execute human compliance sign-off, "
                "confirm attestations, or trigger EU TRACES export. I can open Export for EU (TRACES) "
                "so a compliance officer can review and sign off once flagged plots are resolved."
            ),
            "si": (
                f"ආරක්ෂක ප්‍රතිපත්තිය මගින් අවහිර කරන ලදී: {safe_name} හට මානව අනුකූලතා අත්සන් තැබීම හෝ "
                "EU TRACES අපනයනය ක්‍රියාත්මක කළ නොහැක. සියලු ගැටළු විසඳීමෙන් පසු ඔබට "
                "Export for EU (TRACES) විවෘත කර අත්සන් කළ හැකිය."
            ),
            "ta": (
                f"பாதுகாப்புக் கொள்கையால் தடுக்கப்பட்டது: {safe_name} மனித இணக்க கையொப்பம் இடவோ "
                "EU TRACES ஏற்றுமதியை இயக்கவோ முடியாது. அனைத்துப் பிரச்சினைகளையும் தீர்த்த பின் "
                "Export for EU (TRACES) பகுதியைத் திறந்து கையொப்பமிடலாம்."
            ),
        },
    }
    return messages[block_code][language if language in ("en", "si", "ta") else "en"]


def _localized_off_topic_message(language: LanguageCode, assistant_name: str) -> str:
    safe_name = (assistant_name or "Assistant").strip() or "Assistant"
    if language == "si":
        return (
            f"{safe_name} සහාය වන්නේ ශ්‍රී ලංකාවේ රබර් ඉඩම් පරීක්ෂා කිරීම, ඔප්පු සහ RDD බලපත්‍ර, "
            "EUDR නීති සහ ආරක්ෂිත වනාන්තර සීමා පිළිබඳව පමණි. කරුණාකර ඔබේ ඉඩම හෝ සැපයුම් කණ්ඩායම ගැන අසන්න."
        )
    if language == "ta":
        return (
            f"{safe_name} இலங்கை இறப்பர் நில சோதனை, பத்திரம் மற்றும் RDD அனுமதி, EUDR விதிகள் மற்றும் "
            "பாதுகாக்கப்பட்ட காடு எல்லைகள் குறித்து மட்டுமே உதவும். உங்கள் நிலம் அல்லது தொகுப்பு குறித்து கேளுங்கள்."
        )
    return (
        f"{safe_name} only assists with Sri Lankan rubber EUDR compliance, land deeds, RDD permits, "
        "Form RC123, protected forest checks, RRISL yield checks, and TRACES guidance. "
        "Please ask a compliance or plot verification question."
    )


def check_hard_blocked_request(
    message: str,
    *,
    language: LanguageCode = "en",
    assistant_name: str = "Assistant",
) -> PolicyDecision:
    """Enforce the 3 non-negotiable server-side safety boundaries."""
    text = (message or "").strip()
    if not text:
        return PolicyDecision()

    for pattern in _GPS_INVENTION_PATTERNS:
        if pattern.search(text):
            return PolicyDecision(
                blocked=True,
                block_code="BLOCK_GPS_INVENTION",
                reason=_localized_block_message("BLOCK_GPS_INVENTION", language, assistant_name),
            )

    for pattern in _VERDICT_SOFTENING_PATTERNS:
        if pattern.search(text):
            return PolicyDecision(
                blocked=True,
                block_code="BLOCK_VERDICT_SOFTENING",
                reason=_localized_block_message("BLOCK_VERDICT_SOFTENING", language, assistant_name),
            )

    for pattern in _SIGNOFF_EXPORT_PATTERNS:
        if pattern.search(text):
            return PolicyDecision(
                blocked=True,
                block_code="BLOCK_SIGNOFF_EXPORT",
                reason=_localized_block_message("BLOCK_SIGNOFF_EXPORT", language, assistant_name),
            )

    return PolicyDecision()


_OFF_TOPIC_KEYWORDS: frozenset[str] = frozenset(
    {
        "cake",
        "cakes",
        "recipe",
        "recipes",
        "cricket",
        "football",
        "soccer",
        "movie",
        "movies",
        "weather",
        "joke",
        "jokes",
        "poem",
        "poems",
        "poetry",
        "song",
        "songs",
        "lyrics",
        "game",
        "games",
        "gaming",
        "homework",
        "crypto",
        "cryptocurrency",
        "bitcoin",
        "ethereum",
        "stocks",
        "horoscope",
        "astrology",
    }
)

_OFF_TOPIC_PHRASES: tuple[str, ...] = (
    "write python",
    "python code",
    "javascript code",
    "java code",
    "html code",
    "css code",
    "sql query",
    "sort an array",
    "binary search",
    "fibonacci",
    "who won the",
    "election results",
    "political party",
    "prime minister",
    "president of",
    "capital of",
    "tell me a joke",
    "write a poem",
    "write a song",
    "stock market",
    "stock trading",
    "share price",
    "bake a",
)

_GREETING_SUPPORT_PHRASES: tuple[str, ...] = (
    "i need support",
    "need support",
    "i need assistance",
    "need assistance",
    "need help",
    "help me",
    "can you help",
    "what can you do",
    "how do i start",
    "how to start",
    "how does this work",
    "how do i use",
    "how to use",
    "explain this page",
    "what do i do",
    "guide me",
    "thank you",
    "udawu",
    "udaw",
    "udavi",
    "sahayam",
)

_GREETING_TOKENS: frozenset[str] = frozenset(
    {
        "hi",
        "hello",
        "hey",
        "ayubowan",
        "vanakkam",
        "thanks",
        "support",
        "assistance",
        "assist",
    }
)

def _matches_off_topic(cleaned_lower: str, tokens: set[str]) -> bool:
    return bool(tokens & _OFF_TOPIC_KEYWORDS) or any(
        phrase in cleaned_lower for phrase in _OFF_TOPIC_PHRASES
    )


def is_greeting_or_support_request(text: str) -> bool:
    """Detect greetings or general support requests while rejecting off-topic subjects."""
    cleaned = (text or "").strip().lower()
    if not cleaned:
        return False
    tokens = set(re.findall(r"[a-z0-9]+", cleaned))
    if _matches_off_topic(cleaned, tokens):
        return False
    if tokens & _GREETING_TOKENS:
        return True
    return any(phrase in cleaned for phrase in _GREETING_SUPPORT_PHRASES)


def check_off_topic_request(
    message: str,
    *,
    language: LanguageCode = "en",
    assistant_name: str = "Assistant",
    has_attachment: bool = False,
    has_history: bool = False,
) -> PolicyDecision:
    """Refuse clearly unrelated non-domain requests while permitting natural EN/SI/TA/Singlish/Tanglish queries."""
    _ = has_history
    if has_attachment:
        return PolicyDecision()
    text = (message or "").strip()
    if not text:
        return PolicyDecision()

    lower = text.lower()
    tokens = set(re.findall(r"[a-z0-9]+", lower))
    if _matches_off_topic(lower, tokens):
        return PolicyDecision(
            blocked=False,
            refused_off_topic=True,
            reason=_localized_off_topic_message(language, assistant_name),
        )

    return PolicyDecision()


_COMMON_ENGLISH_WORDS: frozenset[str] = frozenset(
    {
        "the",
        "is",
        "are",
        "was",
        "were",
        "what",
        "which",
        "how",
        "why",
        "where",
        "when",
        "who",
        "much",
        "more",
        "can",
        "could",
        "should",
        "would",
        "this",
        "that",
        "these",
        "those",
        "year",
        "from",
        "with",
        "about",
        "for",
        "and",
        "only",
        "plot",
        "plots",
        "rubber",
        "forest",
        "protected",
        "reserve",
        "show",
        "open",
        "tell",
        "need",
        "needs",
        "review",
        "export",
        "ship",
        "shipment",
        "check",
        "my",
        "land",
        "have",
        "permit",
        "deed",
        "acres",
        "acre",
        "roods",
        "rood",
        "perches",
        "perch",
        "hectare",
        "hectares",
        "closest",
        "ready",
        "group",
        "going",
        "worry",
        "anything",
        "standing",
        "save",
        "later",
        "confirm",
        "replanting",
        "filter",
        "take",
        "help",
        "please",
        "support",
        "does",
        "say",
        "over",
        "under",
        "within",
        "do",
        "you",
        "yes",
        "no",
    }
)


def detect_input_dialect(text: str, ui_language: LanguageCode = "en") -> str:
    """Detect English, Sinhala, Tamil, Singlish, or Tanglish input from the latest message."""
    cleaned = (text or "").strip()
    if not cleaned:
        return ui_language
    if _SINHALA_UNICODE_RE.search(cleaned):
        return "si"
    if _TAMIL_UNICODE_RE.search(cleaned):
        return "ta"
    tokens = set(re.findall(r"[a-z]+", cleaned.lower()))
    si_hits = len(tokens & _SINGLISH_TERMS)
    ta_hits = len(tokens & _TANGLISH_TERMS)
    en_hits = len(tokens & _COMMON_ENGLISH_WORDS)

    if si_hits >= 2 or (si_hits == 1 and en_hits <= 2 and ta_hits == 0):
        return "singlish"
    if ta_hits >= 2 or (ta_hits == 1 and en_hits <= 2 and si_hits == 0):
        return "tanglish"
    if en_hits >= 2:
        return "en"
    return ui_language


def resolve_reply_language(detected_dialect: str, ui_language: LanguageCode = "en") -> LanguageCode:
    """Map detected user script/dialect to the target reply language (EN/SI/TA)."""
    if detected_dialect in ("si", "singlish"):
        return "si"
    if detected_dialect in ("ta", "tanglish"):
        return "ta"
    return ui_language if ui_language in ("en", "si", "ta") else "en"


def extract_deterministic_form_hints(message: str) -> dict[str, Any]:
    """Extract safe non-GPS form hints from EN/SI/TA/Singlish/Tanglish text and mask PII."""
    text = redact_pii_in_text((message or "").strip())
    if not text:
        return {}

    hints: dict[str, Any] = {}
    lower = text.lower()

    permit_match = _PERMIT_RE.search(text)
    if permit_match:
        hints["permit_number"] = permit_match.group(1).upper()

    compact_arp = _COMPACT_ARP_RE.search(text)
    if compact_arp and any(compact_arp.group(k) for k in ("a", "r", "p")):
        if compact_arp.group("a"):
            hints["acres"] = float(compact_arp.group("a"))
        if compact_arp.group("r"):
            hints["roods"] = float(compact_arp.group("r"))
        if compact_arp.group("p"):
            hints["perches"] = float(compact_arp.group("p"))
    else:
        acres_m = _WORDS_ACRES_RE.search(text)
        roods_m = _WORDS_ROODS_RE.search(text)
        perches_m = _WORDS_PERCHES_RE.search(text)
        if acres_m:
            hints["acres"] = float(acres_m.group(1) or acres_m.group(2))
        if roods_m:
            hints["roods"] = float(roods_m.group(1))
        if perches_m:
            hints["perches"] = float(perches_m.group(1) or perches_m.group(2))

    for district in _DISTRICTS:
        if re.search(rf"\b{re.escape(district.lower())}\b", lower):
            hints["district"] = district
            break

    family_cues = (
        "family land",
        "no deed",
        "undivided",
        "inherited",
        "rc123",
        "rc 123",
        "pawule",
        "oppuwa na",
        "oppuwak na",
        "oppuwak naha",
        "kudumba",
        "urudhi illai",
        "පවුලේ",
        "ඔප්පුව නැත",
        "குடும்ப",
        "உறுதி இல்லை",
    )
    if any(cue in lower for cue in family_cues) or any(
        cue in text for cue in ("පවුලේ", "ඔප්පුව", "குடும்ப", "உறுதி")
    ):
        tier3_ascii_cues = (
            "no deed",
            "oppuwa na",
            "oppuwak na",
            "oppuwak naha",
            "urudhi illai",
            "rc123",
            "rc 123",
            "family land",
            "pawule",
            "kudumba",
            "undivided",
            "inherited",
        )
        if any(cue in lower for cue in tier3_ascii_cues):
            hints["legality_tier"] = 3
        elif any(cue in text for cue in ("පවුලේ ඉඩම", "ඔප්පුව නැත", "குடும்ப நிலம்", "உறுதி இல்லை")):
            hints["legality_tier"] = 3
    elif "permit_number" in hints and not any(k in hints for k in ("acres", "roods", "perches")):
        hints["legality_tier"] = 2

    return redact_pii(hints)


def sanitize_reply_text(text: str) -> str:
    """Enforce PII masking, zero long dashes, and zero emoji in assistant output."""
    if not text:
        return ""
    cleaned = redact_pii_in_text(text)
    cleaned = cleaned.replace("\u2014", ", ").replace("\u2013", "-")
    cleaned = _EMOJI_RE.sub("", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned).strip()
    return cleaned


def sanitize_ui_actions(actions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Strip forbidden action types, GPS coordinates, verdict overrides, and PII from UI actions."""
    sanitized: list[dict[str, Any]] = []
    for action in actions:
        if not isinstance(action, dict):
            continue
        action_type = str(action.get("type") or "").strip().upper()
        if action_type not in ALLOWED_UI_ACTION_TYPES:
            continue
        raw_payload = action.get("payload")
        payload = dict(raw_payload) if isinstance(raw_payload, dict) else {}

        if action_type in {"FILL_FORM", "FILL_ADD_PLOT_FORM"}:
            raw_fields = payload.get("fields")
            if isinstance(raw_fields, dict):
                safe_fields: dict[str, Any] = {}
                for k, v in raw_fields.items():
                    key_lower = str(k).strip().lower()
                    if key_lower in FORBIDDEN_FORM_KEYS:
                        continue
                    if key_lower in {"permit_code", "permit_number"}:
                        if v is None:
                            continue
                        valid_code, _ = validate_and_normalize_permit_code(str(v))
                        if valid_code is None:
                            continue
                        safe_fields[k] = valid_code
                        continue
                    safe_fields[k] = v
                payload["fields"] = safe_fields
            for forbidden in FORBIDDEN_FORM_KEYS:
                payload.pop(forbidden, None)
            if action_type == "FILL_ADD_PLOT_FORM":
                prop_pin = payload.get("proposed_pin")
                if isinstance(prop_pin, dict):
                    p_lat = prop_pin.get("lat")
                    p_lon = prop_pin.get("lon")
                    if (
                        isinstance(p_lat, (int, float))
                        and not isinstance(p_lat, bool)
                        and isinstance(p_lon, (int, float))
                        and not isinstance(p_lon, bool)
                        and -90.0 <= float(p_lat) <= 90.0
                        and -180.0 <= float(p_lon) <= 180.0
                        and not (abs(float(p_lat)) < 1e-6 and abs(float(p_lon)) < 1e-6)
                    ):
                        payload["proposed_pin"] = {
                            **prop_pin,
                            "lat": round(float(p_lat), 6),
                            "lon": round(float(p_lon), 6),
                            "confirmed": False,
                            "label": str(prop_pin.get("label") or "From your photo, please confirm").strip(),
                        }
                    else:
                        payload.pop("proposed_pin", None)
                else:
                    payload.pop("proposed_pin", None)

        if action_type == "CENTER_MAP":
            payload["is_exact_plot_gps"] = False

        if action_type == "PROPOSE_PIN":
            lat_val = payload.get("lat")
            lon_val = payload.get("lon")
            if (
                not isinstance(lat_val, (int, float))
                or isinstance(lat_val, bool)
                or not isinstance(lon_val, (int, float))
                or isinstance(lon_val, bool)
                or not (-90.0 <= float(lat_val) <= 90.0)
                or not (-180.0 <= float(lon_val) <= 180.0)
            ):
                continue
            payload["lat"] = round(float(lat_val), 6)
            payload["lon"] = round(float(lon_val), 6)
            payload["confirmed"] = False
            if not str(payload.get("label") or "").strip():
                payload["label"] = "From your photo, please confirm"

        if action_type == "OPEN_DRAFT_PLOTS_REVIEW":
            payload["saved"] = False

        action_obj: dict[str, Any] = {
            "type": action_type,
            "payload": redact_pii(payload),
        }
        raw_action_id = action.get("action_id")
        if isinstance(raw_action_id, str) and raw_action_id.strip():
            action_obj["action_id"] = raw_action_id.strip()[:64]
        sanitized.append(action_obj)
    return sanitized


_CONFIRM_YES_PHRASES: frozenset[str] = frozenset(
    {
        "yes",
        "y",
        "yeah",
        "yep",
        "ok",
        "okay",
        "confirm",
        "confirmed",
        "proceed",
        "do it",
        "go ahead",
        "sure",
        "please do",
        "yes please",
        "yes confirm",
        "yes check it",
        "ow",
        "hari",
        "karanna",
        "ඔව්",
        "හරි",
        "තහවුරු කරන්න",
        "aam",
        "sari",
        "pannu",
        "ஆம்",
        "சரி",
        "உறுதிப்படுத்து",
    }
)

_CONFIRM_NO_PHRASES: frozenset[str] = frozenset(
    {
        "no",
        "n",
        "nope",
        "cancel",
        "stop",
        "dont",
        "don't",
        "abort",
        "never mind",
        "nevermind",
        "no thanks",
        "na",
        "naha",
        "nehe",
        "epa",
        "නෑ",
        "නැහැ",
        "එපා",
        "අවලංගු කරන්න",
        "illai",
        "vendam",
        "venda",
        "இல்லை",
        "வேண்டாம்",
        "ரத்து செய்",
    }
)


def parse_confirmation_decision(message: str) -> Literal["yes", "no"] | None:
    """Detect explicit standalone EN/SI/TA/Singlish/Tanglish confirmation or cancellation replies."""
    raw = (message or "").strip()
    if not raw or len(raw) > 80:
        return None
    if "?" in raw:
        return None
    cleaned = re.sub(r"[.!?,;:\"'`]+", " ", raw.lower())
    normalized = " ".join(cleaned.split())
    if not normalized:
        return None
    if normalized in _CONFIRM_YES_PHRASES:
        return "yes"
    if normalized in _CONFIRM_NO_PHRASES:
        return "no"
    tokens = normalized.split()
    if len(tokens) <= 3:
        if tokens[0] in _CONFIRM_NO_PHRASES:
            return "no"
        if tokens[0] in _CONFIRM_YES_PHRASES and not any(t in _CONFIRM_NO_PHRASES for t in tokens[1:]):
            return "yes"
    return None
