"""Deterministic trilingual Form RC123 checklists and Fix Cards (F-06, F-18)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.domain.pii import redact_pii_in_text
from app.domain.verdict import VerdictResult, VerdictType

LanguageCode = Literal["en", "si", "ta"]


class ChecklistItem(BaseModel):
    """Single actionable item in the Form RC123 and Grama Niladhari checklist."""

    model_config = ConfigDict(frozen=True)

    step_number: int
    title: str
    detail: str
    responsible_office: str


class RC123Checklist(BaseModel):
    """Printable trilingual Form RC123 and Grama Niladhari confirmation package."""

    model_config = ConfigDict(frozen=True)

    form_code: Literal["RC123"] = "RC123"
    language: LanguageCode
    title: str
    subtitle: str
    prefilled_fields: dict[str, str | float | None]
    checklist_items: tuple[ChecklistItem, ...]
    printable_summary: str
    whatsapp_text: str
    disclaimer: str


class FixCard(BaseModel):
    """Plain-language trilingual action card for farmers and field officers."""

    model_config = ConfigDict(frozen=True)

    language: LanguageCode
    verdict: VerdictType
    rule_id: str
    headline: str
    summary: str
    steps: tuple[str, ...]
    whatsapp_text: str
    watermark_notice: str


_WATERMARK_BY_LANG: dict[LanguageCode, str] = {
    "en": "Pre-check only. Your buyer completes the EU export check.",
    "si": "පෙර පරීක්ෂාවක් පමණි. EU අපනයන පරීක්ෂාව ඔබේ ගැනුම්කරු සම්පූර්ණ කරයි.",
    "ta": "முன் சோதனை மட்டுமே. EU ஏற்றுமதி சோதனையை உங்கள் வாங்குநர் நிறைவு செய்வார்.",
}

_RC123_COPY: dict[LanguageCode, dict[str, object]] = {
    "en": {
        "title": "Form RC123 and Grama Niladhari Land Confirmation Checklist",
        "subtitle": "For family or undivided rubber land where no deed is registered in your name.",
        "disclaimer": (
            "Pre-check only. Your buyer completes the EU export check and verifies original "
            "ID and land confirmation documents in person."
        ),
        "items": [
            (
                1,
                "Collect Form RC123 from your local RDD Range Office",
                "Request Form RC123 (rubber cultivation land confirmation) for smallholder registration.",
                "Rubber Development Department (RDD) Range Office",
            ),
            (
                2,
                "Obtain Grama Niladhari cultivation and residency confirmation",
                "Ask your Grama Niladhari to confirm your long-term cultivation and boundary occupation on the plot.",
                "Grama Niladhari (GN) Office",
            ),
            (
                3,
                "Prepare family co-owner or heir consent letter",
                (
                    "For undivided or inherited family land, obtain signed consent "
                    "from co-owners confirming your tapping rights."
                ),
                "Family Co-Owners / Divisional Secretariat",
            ),
            (
                4,
                "Attach supporting ancestral or tax records if available",
                "Include an ancestral deed extract, assessment tax receipt, or land permit copy to support legality.",
                "Farmer / Pradeshiya Sabha",
            ),
            (
                5,
                "Present original NIC and signed checklist to your buyer",
                "Bring your original National Identity Card and signed Form RC123 to the collector or factory officer.",
                "Buyer / Factory Compliance Officer",
            ),
        ],
        "whatsapp_header": "Form RC123 Land Confirmation Checklist",
    },
    "si": {
        "title": "RC123 පෝරමය සහ ග්‍රාම නිලධාරී ඉඩම් තහවුරු කිරීමේ පිරික්සුම් ලැයිස්තුව",
        "subtitle": "ඔබේ නමින් ඔප්පුවක් නොමැති පවුලේ හෝ බෙදා නොගත් රබර් ඉඩම් සඳහා.",
        "disclaimer": (
            "පෙර පරීක්ෂාවක් පමණි. EU අපනයන පරීක්ෂාව ඔබේ ගැනුම්කරු සම්පූර්ණ කරන අතර මුල් හැඳුනුම්පත "
            "සහ ඉඩම් තහවුරු ලේඛන පරීක්ෂා කරයි."
        ),
        "items": [
            (
                1,
                "ප්‍රාදේශීය රබර් සංවර්ධන කාර්යාලයෙන් RC123 පෝරමය ලබා ගන්න",
                "කුඩා රබර් වගාකරුවන්ගේ ලියාපදිංචිය සඳහා RC123 පෝරමය ඉල්ලුම් කරන්න.",
                "රබර් සංවර්ධන දෙපාර්තමේන්තු (RDD) කලාප කාර්යාලය",
            ),
            (
                2,
                "ග්‍රාම නිලධාරී වගා සහ පදිංචි තහවුරු කිරීම ලබා ගන්න",
                "මෙම ඉඩමේ ඔබගේ දිගුකාලීන රබර් වගාව සහ සීමා තහවුරු කරන ලිපිය ග්‍රාම නිලධාරීගෙන් ලබා ගන්න.",
                "ග්‍රාම නිලධාරී (GN) කාර්යාලය",
            ),
            (
                3,
                "පවුලේ සම-හිමිකරුවන්ගේ කැමැත්ත ලිපිය සකස් කරන්න",
                "බෙදා නොගත් හෝ උරුම වූ පවුලේ ඉඩම් සඳහා සෙසු උරුමකරුවන්ගේ අත්සන් කළ කැමැත්ත ලබා ගන්න.",
                "පවුලේ උරුමකරුවන් / ප්‍රාදේශීය ලේකම් කාර්යාලය",
            ),
            (
                4,
                "තිබේ නම් පැරණි ඔප්පු හෝ බදු කුවිතාන්සි අමුණන්න",
                "පවුලේ පැරණි ඔප්පු පිටපතක් හෝ වරිපනම් බදු රිසිට්පතක් නීත්‍යානුකූල බව සනාථ කිරීමට එක් කරන්න.",
                "වගාකරු / ප්‍රාදේශීය සභාව",
            ),
            (
                5,
                "මුල් ජාතික හැඳුනුම්පත සහ අත්සන් කළ පෝරමය ගැනුම්කරුට පෙන්වන්න",
                "මුල් හැඳුනුම්පත සහ සම්පූර්ණ කළ RC123 ලේඛන එකතු කරන්නාට හෝ කර්මාන්තශාලා නිලධාරියාට ඉදිරිපත් කරන්න.",
                "ගැනුම්කරු / කර්මාන්තශාලා අනුකූලතා නිලධාරී",
            ),
        ],
        "whatsapp_header": "RC123 ඉඩම් තහවුරු කිරීමේ පියවර",
    },
    "ta": {
        "title": "படிவம் RC123 மற்றும் கிராம அலுவலர் நில உறுதிப்படுத்தல் சரிபார்ப்புப் பட்டியல்",
        "subtitle": "உங்கள் பெயரில் உறுதி இல்லாத குடும்ப அல்லது பிரிக்கப்படாத இறப்பர் நிலத்திற்கானது.",
        "disclaimer": (
            "முன் சோதனை மட்டுமே. EU ஏற்றுமதி சோதனையை உங்கள் வாங்குநர் நிறைவு செய்வார் மற்றும் அசல் "
            "அடையாள அட்டை மற்றும் நில ஆவணங்களை நேரில் சரிபார்ப்பார்."
        ),
        "items": [
            (
                1,
                "உள்ளூர் இறப்பர் அபிவிருத்தி அலுவலகத்தில் படிவம் RC123 பெறுங்கள்",
                "சிறு தோட்டப்பதிவுக்காக படிவம் RC123 (இறப்பர் சாகுபடி நில உறுதி) கோருங்கள்.",
                "இறப்பர் அபிவிருத்தி திணைக்கள (RDD) பிராந்திய அலுவலகம்",
            ),
            (
                2,
                "கிராம அலுவலரின் சாகுபடி மற்றும் வசிப்பிட உறுதிப்படுத்தலைப் பெறுங்கள்",
                "இந்த நிலத்தில் உங்கள் நீண்டகால சாகுபடி மற்றும் எல்லை உரிமையை கிராம அலுவலரிடம் உறுதிப்படுத்துங்கள்.",
                "கிராம அலுவலர் (GN) அலுவலகம்",
            ),
            (
                3,
                "குடும்ப இணை உரிமையாளர்களின் சம்மதக் கடிதத்தைத் தயாரிக்கவும்",
                "பிரிக்கப்படாத அல்லது பரம்பரை நிலத்திற்கு இணை உரிமையாளர்களின் கையொப்பமிட்ட சம்மதத்தைப் பெறுங்கள்.",
                "குடும்ப இணை உரிமையாளர்கள் / பிரதேச செயலகம்",
            ),
            (
                4,
                "கிடைத்தால் பழைய உறுதி நகல் அல்லது வரி ரசீதை இணைக்கவும்",
                "சட்டப்பூர்வ உரிமைக்கு ஆதாரமாக பழைய குடும்ப உறுதி நகல் அல்லது மதிப்பீட்டு வரி ரசீதைச் சேர்க்கவும்.",
                "விவசாயி / பிரதேச சபை",
            ),
            (
                5,
                "அசல் தேசிய அடையாள அட்டை மற்றும் படிவத்தை வாங்குநரிடம் காட்டுங்கள்",
                "உங்கள் அசல் அடையாள அட்டை மற்றும் கையொப்பமிட்ட RC123 பட்டியலை வாங்குநர் அல்லது தொழிற்சாலை அதிகாரியிடம் சமர்ப்பிக்கவும்.",
                "வாங்குநர் / தொழிற்சாலை இணக்க அதிகாரி",
            ),
        ],
        "whatsapp_header": "RC123 நில உறுதிப்படுத்தல் சரிபார்ப்புப் பட்டியல்",
    },
}


def _clean_text(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = redact_pii_in_text(str(value).strip())
    return cleaned or None


def build_rc123_checklist(
    *,
    language: LanguageCode = "en",
    owner_name: str | None = None,
    district: str | None = None,
    ds_division: str | None = None,
    gn_division: str | None = None,
    area_ha: float | None = None,
    area_arp: str | None = None,
    permit_code: str | None = None,
    app_name: str | None = None,
) -> RC123Checklist:
    """Generate deterministic trilingual Form RC123 and GN confirmation checklist (F-06)."""
    lang: LanguageCode = language if language in ("en", "si", "ta") else "en"
    copy = _RC123_COPY[lang]
    safe_app = _clean_text(app_name) or "Plot Pre-Check"

    prefilled: dict[str, str | float | None] = {
        "owner_name": _clean_text(owner_name),
        "district": _clean_text(district),
        "ds_division": _clean_text(ds_division),
        "gn_division": _clean_text(gn_division),
        "area_ha": round(float(area_ha), 6) if area_ha is not None else None,
        "area_arp": _clean_text(area_arp),
        "permit_code": _clean_text(permit_code),
    }

    raw_items = copy["items"]
    items = tuple(
        ChecklistItem(
            step_number=int(step_num),
            title=str(title),
            detail=str(detail),
            responsible_office=str(office),
        )
        for step_num, title, detail, office in raw_items  # type: ignore[misc]
    )

    location_parts = [p for p in (prefilled["gn_division"], prefilled["ds_division"], prefilled["district"]) if p]
    location_line = ", ".join(str(p) for p in location_parts) or "-"
    area_line = (
        f"{prefilled['area_arp']} ({prefilled['area_ha']} ha)"
        if prefilled["area_arp"] and prefilled["area_ha"] is not None
        else (f"{prefilled['area_ha']} ha" if prefilled["area_ha"] is not None else "-")
    )

    summary_lines = [
        f"{copy['title']} ({safe_app})",
        f"Plot location: {location_line}",
        f"Estimated area: {area_line}",
    ]
    if prefilled["owner_name"]:
        summary_lines.append(f"Cultivator: {prefilled['owner_name']}")
    summary_lines.append("")
    for item in items:
        summary_lines.append(f"{item.step_number}. {item.title} ({item.responsible_office})")
        summary_lines.append(f"   {item.detail}")
    summary_lines.append("")
    summary_lines.append(str(copy["disclaimer"]))
    printable_summary = "\n".join(summary_lines)

    wa_lines = [
        f"*{copy['whatsapp_header']}*",
        f"Location: {location_line} | Area: {area_line}",
    ]
    for item in items:
        wa_lines.append(f"{item.step_number}. {item.title}")
    wa_lines.append(str(copy["disclaimer"]))

    return RC123Checklist(
        language=lang,
        title=str(copy["title"]),
        subtitle=str(copy["subtitle"]),
        prefilled_fields=prefilled,
        checklist_items=items,
        printable_summary=printable_summary,
        whatsapp_text="\n".join(wa_lines),
        disclaimer=str(copy["disclaimer"]),
    )


def _fix_card_copy(
    *,
    rule_id: str,
    verdict: VerdictType,
    language: LanguageCode,
    legality_tier: Literal[1, 2, 3],
    nearest_reserve_name: str | None,
    area_diff_pct: float | None,
) -> tuple[str, str, tuple[str, ...]]:
    reserve = _clean_text(nearest_reserve_name) or "protected forest reserve"
    diff_txt = f"{area_diff_pct:.1f}%" if area_diff_pct is not None else "over 15%"

    if rule_id == "CASE_1_WDPA_OVERLAP":
        table = {
            "en": (
                "Not ready yet: inside protected forest",
                f"Your plot boundary overlaps {reserve}. Rubber inside protected forests cannot be exported to the EU.",
                (
                    "Re-check your GPS corners or boundary pin on the map if the pin slipped.",
                    "Confirm with your Grama Niladhari and Forest Department boundary map.",
                    "Keep rubber from inside protected reserves separate from export batches.",
                ),
            ),
            "si": (
                "තවම සූදානම් නැත: ආරක්ෂිත වනාන්තර සීමාව තුළ",
                f"ඔබේ ඉඩම් සීමාව {reserve} ආරක්ෂිත වනාන්තරය සමඟ ගැටෙයි. ආරක්ෂිත වනාන්තර තුළ රබර් EU වෙත අපනයනය කළ නොහැක.",
                (
                    "සිතියමේ GPS ලක්ෂ්‍ය වැරදී ඇත්දැයි නැවත පරීක්ෂා කරන්න.",
                    "ග්‍රාම නිලධාරී සහ වන සංරක්ෂණ සිතියම් සමඟ සීමාව තහවුරු කර ගන්න.",
                    "ආරක්ෂිත වනාන්තර ඉඩම් අපනයන තොගවලින් වෙන් කර තබන්න.",
                ),
            ),
            "ta": (
                "இன்னும் தயாராக இல்லை: பாதுகாக்கப்பட்ட காட்டுக்குள் உள்ளது",
                (
                    f"உங்கள் நில எல்லை {reserve} பாதுகாக்கப்பட்ட காட்டுடன் பொருந்துகிறது. "
                    "பாதுகாக்கப்பட்ட காட்டுக்குள் உள்ள இறப்பரை EU க்கு ஏற்றுமதி செய்ய முடியாது."
                ),
                (
                    "வரைபடத்தில் GPS புள்ளி தவறாக உள்ளதா என மீண்டும் சரிபார்க்கவும்.",
                    "கிராம அலுவலர் மற்றும் வனத்துறை வரைபடத்துடன் எல்லையை உறுதிப்படுத்தவும்.",
                    "பாதுகாக்கப்பட்ட காட்டுப் பகுதிகளை ஏற்றுமதி தொகுப்பிலிருந்து தனியாக வைக்கவும்.",
                ),
            ),
        }
        return table[language]

    if rule_id in {"CASE_2_2020_FOREST_CLEARED", "CASE_5_POST_2020_NP_ON_FOREST"}:
        table = {
            "en": (
                "Not ready yet: forest clearing after 2020",
                "Satellite records show 2020 forest cover where post-2020 clearing or new planting occurred.",
                (
                    "Verify your plot corners on the map so neighboring forest is not included.",
                    "Gather pre-2020 rubber cultivation proof (old receipts or RDD permit) for buyer review.",
                    "Do not mix rubber from post-2020 cleared forest land with compliant lots.",
                ),
            ),
            "si": (
                "තවම සූදානම් නැත: 2020න් පසු වනාන්තර එළි කිරීම",
                "2020 දෙසැම්බර් 31න් පසු වනාන්තර ඉඩමක එළි කිරීමක් හෝ නව වගාවක් චන්ද්‍රිකා දත්ත මගින් පෙන්වයි.",
                (
                    "අසල වනාන්තරය ඇතුළත් නොවන ලෙස ඔබේ ඉඩම් සීමා නිවැරදිව සිතියම්ගත කරන්න.",
                    "2020ට පෙර සිට රබර් වගා කළ බවට පැරණි ලේඛන හෝ RDD බලපත්‍රය රැස් කරන්න.",
                    "2020න් පසු එළි කළ ඉඩම්වල රබර් අනුකූල තොගවලට මිශ්‍ර නොකරන්න.",
                ),
            ),
            "ta": (
                "இன்னும் தயாராக இல்லை: 2020 க்குப் பிறகு காடு அழிக்கப்பட்டுள்ளது",
                "2020 டிசம்பர் 31 க்குப் பிறகு காட்டு நிலத்தில் அகற்றுதல் அல்லது புதிய நடவு இருந்ததாக செயற்கைக்கோள் காட்டுகிறது.",
                (
                    "அருகிலுள்ள காடு சேராதவாறு உங்கள் நில எல்லைகளை வரைபடத்தில் சரிபார்க்கவும்.",
                    "2020 க்கு முந்தைய இறப்பர் சாகுபடி ஆதாரம் அல்லது RDD அனுமதிப்பத்திரத்தை சேகரிக்கவும்.",
                    "2020 க்குப் பிறகு அழிக்கப்பட்ட நிலத்தின் இறப்பரை இணக்கமான தொகுப்புடன் கலக்காதீர்கள்.",
                ),
            ),
        }
        return table[language]

    if rule_id == "CASE_3_UNVERIFIED_POST_2020_LOSS":
        table = {
            "en": (
                "Not ready yet: permit needed for post-2020 clearing",
                "Post-2020 tree cover loss was detected without a matching RDD Replanting (RP) permit.",
                (
                    "Find your RDD Replanting (RP) permit showing rubber-to-rubber replanting.",
                    "If you do not have an RP permit yet, contact your local RDD Range Office.",
                    "Re-run the check once your RP permit number is entered.",
                ),
            ),
            "si": (
                "තවම සූදානම් නැත: 2020න් පසු එළි කිරීම සඳහා බලපත්‍රයක් අවශ්‍යයි",
                "ගැලපෙන RDD නැවත වගා කිරීමේ (RP) බලපත්‍රයක් නොමැතිව 2020න් පසු ගස් ආවරණ අඩුවීමක් හඳුනාගෙන ඇත.",
                (
                    "රබර් නැවත වගා කිරීම තහවුරු කරන RDD (RP) බලපත්‍රය සොයා ගන්න.",
                    "RP බලපත්‍රය නොමැති නම් ප්‍රාදේශීය රබර් සංවර්ධන කාර්යාලය අමතන්න.",
                    "RP බලපත්‍ර අංකය ඇතුළත් කර නැවත පරීක්ෂා කරන්න.",
                ),
            ),
            "ta": (
                "இன்னும் தயாராக இல்லை: 2020 க்குப் பிந்தைய அகற்றலுக்கு அனுமதிப்பத்திரம் தேவை",
                "பொருத்தமான RDD மறுநடவு (RP) அனுமதிப்பத்திரம் இல்லாமல் 2020 க்குப் பிந்தைய மர இழப்பு கண்டறியப்பட்டது.",
                (
                    "இறப்பர் மறுநடவை உறுதிப்படுத்தும் உங்கள் RDD (RP) அனுமதிப்பத்திரத்தைக் கண்டறியவும்.",
                    "RP அனுமதி இல்லாவிட்டால் உள்ளூர் RDD பிராந்திய அலுவலகத்தைத் தொடர்பு கொள்ளவும்.",
                    "RP அனுமதி எண்ணை உள்ளிட்டு மீண்டும் சோதனையை இயக்கவும்.",
                ),
            ),
        }
        return table[language]

    if rule_id == "CASE_4_RP_REPLANTING_REVIEW":
        table = {
            "en": (
                "Needs a quick review: replanting",
                (
                    "Tree cover change matches your RDD Replanting (RP) permit. "
                    "Your buyer will confirm 2020 vs today images."
                ),
                (
                    "Keep your original RDD Replanting (RP) permit and NIC ready for buyer inspection.",
                    "Take a clear field photo showing young rubber rows if requested by your buyer.",
                    "Share this pre-check report with your collector or factory compliance team.",
                ),
            ),
            "si": (
                "ඉක්මන් සමාලෝචනයක් අවශ්‍යයි: නැවත වගාව",
                "ගස් ආවරණ වෙනස ඔබේ RDD නැවත වගා (RP) බලපත්‍රයට ගැලපේ. ගැනුම්කරු 2020 සහ අද ඡායාරූප සසඳා තහවුරු කරයි.",
                (
                    "ඔබේ මුල් RDD (RP) බලපත්‍රය සහ හැඳුනුම්පත ගැනුම්කරුගේ පරීක්ෂාව සඳහා සූදානම්ව තබා ගන්න.",
                    "අවශ්‍ය නම් කුඩා රබර් පේළි පෙනෙන පැහැදිලි ක්ෂේත්‍ර ඡායාරූපයක් ගන්න.",
                    "මෙම පෙර පරීක්ෂණ වාර්තාව ගැනුම්කරු සමඟ බෙදා ගන්න.",
                ),
            ),
            "ta": (
                "விரைவான மதிப்பாய்வு தேவை: மறுநடவு",
                (
                    "மர மாற்றம் உங்கள் RDD மறுநடவு (RP) அனுமதிப்பத்திரத்துடன் பொருந்துகிறது. "
                    "வாங்குநர் 2020 மற்றும் இன்றைய படங்களை ஒப்பிட்டு உறுதிப்படுத்துவார்."
                ),
                (
                    "உங்கள் அசல் RDD (RP) அனுமதிப்பத்திரம் மற்றும் அடையாள அட்டையை தயாராக வைத்திருக்கவும்.",
                    "தேவைப்பட்டால் இளம் இறப்பர் வரிசைகள் தெரியும் தெளிவான தோட்டப் புகைப்படத்தை எடுக்கவும்.",
                    "இந்த முன் சோதனை அறிக்கையை உங்கள் வாங்குநருடன் பகிரவும்.",
                ),
            ),
        }
        return table[language]

    if rule_id in {"GEOMETRY_INVALID", "OUTSIDE_SRI_LANKA", "AREA_GAP_EXCEEDS_30_PCT"}:
        table = {
            "en": (
                "Not ready yet: fix map boundary or area",
                "Your map boundary has a coordinate, size, or deed area mismatch that needs correction before export.",
                (
                    "Make sure coordinates are inside Sri Lanka and the plot is at least 0.1 ha (40 perches).",
                    "If the plot is over 4 ha or missing area, draw all plot corners as a closed polygon.",
                    "Verify your deed extent (A-R-P) matches the drawn boundary on the map.",
                ),
            ),
            "si": (
                "තවම සූදානම් නැත: සිතියම් සීමාව හෝ ප්‍රමාණය නිවැරදි කරන්න",
                "සිතියම් සීමාවේ, ඛණ්ඩාංකවල හෝ ඔප්පු ප්‍රමාණයේ නොගැලපීමක් ඇත. අපනයනයට පෙර නිවැරදි කළ යුතුය.",
                (
                    "ඛණ්ඩාංක ශ්‍රී ලංකාව තුළ පවතින බවත් ඉඩම අවම හෙක්ටයාර 0.1 (පර්චස් 40) බවත් තහවුරු කරන්න.",
                    "හෙක්ටයාර 4ට වැඩි නම් හෝ ප්‍රමාණය සඳහන් නැතිනම් සම්පූර්ණ සීමාව සිතියමේ අඳින්න.",
                    "ඔප්පුවේ (අක්කර-රූඩ්-පර්චස්) ප්‍රමාණය සිතියම් සීමාවට ගැලපේදැයි පරීක්ෂා කරන්න.",
                ),
            ),
            "ta": (
                "இன்னும் தயாராக இல்லை: வரைபட எல்லை அல்லது பரப்பளவை சரிசெய்யவும்",
                "வரைபட எல்லை, ஆயத்தொலைவுகள் அல்லது உறுதிப் பரப்பளவில் பொருத்தமின்மை உள்ளது. ஏற்றுமதிக்கு முன் திருத்த வேண்டும்.",
                (
                    "ஆயத்தொலைவுகள் இலங்கைக்குள் இருப்பதையும் நிலம் குறைந்தது 0.1 ஹெக்டேயர் (40 பேர்ச்) என்பதையும் உறுதிப்படுத்தவும்.",
                    "4 ஹெக்டேயருக்கு மேல் இருந்தால் அல்லது பரப்பு இல்லாவிட்டால் முழு எல்லையையும் வரைபடத்தில் வரையவும்.",
                    "உங்கள் உறுதி அளவு (A-R-P) வரைபட எல்லையுடன் பொருந்துகிறதா எனச் சரிபார்க்கவும்.",
                ),
            ),
        }
        return table[language]

    if rule_id == "SATELLITE_UNVERIFIED_REVIEW":
        sat_table = {
            "en": (
                "Needs a quick review: verification incomplete",
                (
                    "Satellite or spatial verification was temporarily unavailable. "
                    "Your deterministic checks are saved; retry shortly or ask your buyer to review."
                ),
                (
                    "Retry the plot check once network and satellite services stabilize.",
                    "Keep your deed and RDD permit ready for buyer confirmation.",
                    "Do not treat this plot as forest-free until satellite verification completes.",
                ),
            ),
            "si": (
                "ඉක්මන් සමාලෝචනයක් අවශ්‍යයි: සත්‍යාපනය අසම්පූර්ණයි",
                (
                    "චන්ද්‍රිකා හෝ සිතියම් පරීක්ෂාව තාවකාලිකව ලබාගත නොහැකි විය. "
                    "මඳ වේලාවකින් නැවත උත්සාහ කරන්න හෝ ගැනුම්කරු සමඟ සමාලෝචනය කරන්න."
                ),
                (
                    "ජාලය සහ චන්ද්‍රිකා සේවාව යථා තත්ත්වයට පත් වූ පසු නැවත පරීක්ෂා කරන්න.",
                    "ගැනුම්කරුගේ තහවුරු කිරීම සඳහා ඔබේ ඔප්පුව සහ RDD බලපත්‍රය සූදානම්ව තබා ගන්න.",
                    "චන්ද්‍රිකා සත්‍යාපනය සම්පූර්ණ වන තුරු මෙම ඉඩම අවසන් ලෙස සනාථ කළ ලෙස නොසලකන්න.",
                ),
            ),
            "ta": (
                "விரைவான மதிப்பாய்வு தேவை: சரிபார்ப்பு முழுமையடையவில்லை",
                (
                    "செயற்கைக்கோள் அல்லது வரைபட சரிபார்ப்பு தற்காலிகமாக கிடைக்கவில்லை. "
                    "சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும் அல்லது வாங்குநரிடம் மதிப்பாய்வு செய்யவும்."
                ),
                (
                    "செயற்கைக்கோள் சேவை சீரானதும் நிலச் சோதனையை மீண்டும் இயக்கவும்.",
                    "வாங்குநர் உறுதிப்படுத்த உங்கள் உறுதி மற்றும் RDD அனுமதிப்பத்திரத்தை தயாராக வைத்திருக்கவும்.",
                    "செயற்கைக்கோள் சரிபார்ப்பு முடியும் வரை இந்த நிலத்தை இறுதியாக உறுதிப்படுத்தப்பட்டதாகக் கருதாதீர்கள்.",
                ),
            ),
        }
        return sat_table[language]

    if rule_id == "CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW":
        if legality_tier == 3:
            table = {
                "en": (
                    "Needs a quick review: paperwork or boundary",
                    (
                        "No forest clearing was found, and your family land needs "
                        "Form RC123 plus Grama Niladhari confirmation."
                    ),
                    (
                        "Download or share the Form RC123 checklist generated with this result.",
                        "Get Grama Niladhari and family co-owner confirmation signatures.",
                        "Present your original NIC and signed Form RC123 to your buyer.",
                    ),
                ),
                "si": (
                    "ඉක්මන් සමාලෝචනයක් අවශ්‍යයි: ලේඛන හෝ සීමාව",
                    "වනාන්තර එළි කිරීමක් හමු නොවීය. පවුලේ ඉඩම සඳහා RC123 පෝරමය සහ ග්‍රාම නිලධාරී තහවුරු කිරීම සම්පූර්ණ කරන්න.",
                    (
                        "මෙම ප්‍රතිඵලය සමඟ ලැබුණු RC123 පිරික්සුම් ලැයිස්තුව බාගත හෝ බෙදා ගන්න.",
                        "ග්‍රාම නිලධාරී සහ පවුලේ සම-හිමිකරුවන්ගේ අත්සන් ලබා ගන්න.",
                        "මුල් හැඳුනුම්පත සහ සම්පූර්ණ කළ RC123 ලේඛන ගැනුම්කරුට ඉදිරිපත් කරන්න.",
                    ),
                ),
                "ta": (
                    "விரைவான மதிப்பாய்வு தேவை: ஆவணம் அல்லது எல்லை",
                    (
                        "காடு அழிப்பு காணப்படவில்லை. குடும்ப நிலத்திற்கு படிவம் RC123 மற்றும் "
                        "கிராம அலுவலர் உறுதிப்படுத்தலை நிறைவு செய்யவும்."
                    ),
                    (
                        "இத்துடன் வழங்கப்பட்ட RC123 சரிபார்ப்புப் பட்டியலைப் பதிவிறக்கவும் அல்லது பகிரவும்.",
                        "கிராம அலுவலர் மற்றும் குடும்ப இணை உரிமையாளர்களின் கையொப்பங்களைப் பெறவும்.",
                        "அசல் அடையாள அட்டை மற்றும் கையொப்பமிட்ட RC123 ஆவணங்களை வாங்குநரிடம் காட்டவும்.",
                    ),
                ),
            }
            return table[language]

        table = {
            "en": (
                "Needs a quick review: paperwork or boundary",
                (
                    f"Check your deed extent vs GPS boundary ({diff_txt} difference) "
                    "or retry satellite check if signal timed out."
                ),
                (
                    "Re-trace the plot corners carefully on the satellite map.",
                    "Confirm your deed extent (Acres, Roods, Perches) and permit number.",
                    "Share this pre-check note with your buyer for quick verification.",
                ),
            ),
            "si": (
                "ඉක්මන් සමාලෝචනයක් අවශ්‍යයි: ලේඛන හෝ සීමාව",
                f"ඔප්පු ප්‍රමාණය සහ GPS සීමාව අතර ({diff_txt}) වෙනස පරීක්ෂා කරන්න හෝ චන්ද්‍රිකා පරීක්ෂාව නැවත උත්සාහ කරන්න.",
                (
                    "සිතියමේ ඉඩම් කොන් නිවැරදිව නැවත සලකුණු කරන්න.",
                    "ඔප්පු ප්‍රමාණය (A-R-P) සහ බලපත්‍ර අංකය තහවුරු කරන්න.",
                    "ඉක්මන් තහවුරු කිරීම සඳහා මෙම පෙර පරීක්ෂණ සටහන ගැනුම්කරු සමඟ බෙදා ගන්න.",
                ),
            ),
            "ta": (
                "விரைவான மதிப்பாய்வு தேவை: ஆவணம் அல்லது எல்லை",
                (
                    f"உறுதி அளவுக்கும் GPS எல்லைக்கும் இடையிலான ({diff_txt}) வேறுபாட்டைச் "
                    "சரிபார்க்கவும் அல்லது செயற்கைக்கோள் சோதனையை மீண்டும் இயக்கவும்."
                ),
                (
                    "செயற்கைக்கோள் வரைபடத்தில் நில மூலைகளை கவனமாக மீண்டும் வரையவும்.",
                    "உங்கள் உறுதி அளவு (A-R-P) மற்றும் அனுமதி எண்ணை உறுதிப்படுத்தவும்.",
                    "விரைவான சரிபார்ப்புக்காக இந்த முன் சோதனைக் குறிப்பை வாங்குநருடன் பகிரவும்.",
                ),
            ),
        }
        return table[language]

    # Default GREEN cases (CASE_6_POST_2020_NP_NON_FOREST, CASE_7_PRE_CUTOFF_CLEAN)
    green_table = {
        "en": (
            "Forest-free. Ready to keep selling.",
            "Zero post-2020 deforestation found and plot sits outside protected forest reserves.",
            (
                "Download your Land Report to share with your collector or factory buyer.",
                "Keep your original deed or RDD permit and NIC ready for buyer sighting.",
                "Ask your buyer to include this plot in their EU export batch.",
            ),
        ),
        "si": (
            "වනාන්තර හානියකින් තොරයි. විකිණීම දිගටම කරගෙන යා හැක.",
            "2020න් පසු වනාන්තර එළි කිරීමක් නොමැති අතර ඉඩම ආරක්ෂිත වනාන්තරවලින් පිටත පිහිටයි.",
            (
                "ඔබේ ගැනුම්කරු සමඟ බෙදා ගැනීමට ඉඩම් වාර්තාව බාගත කර ගන්න.",
                "ගැනුම්කරුගේ පරීක්ෂාව සඳහා මුල් ඔප්පුව හෝ RDD බලපත්‍රය සහ හැඳුනුම්පත ළඟ තබා ගන්න.",
                "EU අපනයන කණ්ඩායමට මෙම ඉඩම ඇතුළත් කරන ලෙස ගැනුම්කරුගෙන් ඉල්ලන්න.",
            ),
        ),
        "ta": (
            "காடழிப்பு இல்லாத நிலம். தொடர்ந்து விற்பனை செய்யத் தயார்.",
            "2020 க்குப் பின் காடழிப்பு எதுவும் இல்லை மற்றும் நிலம் பாதுகாக்கப்பட்ட காடுகளுக்கு வெளியே உள்ளது.",
            (
                "உங்கள் வாங்குநருடன் பகிர நில அறிக்கையைப் பதிவிறக்கவும்.",
                "வாங்குநர் சரிபார்ப்பதற்காக உங்கள் அசல் உறுதி அல்லது RDD அனுமதி மற்றும் அடையாள அட்டையை வைத்திருக்கவும்.",
                "EU ஏற்றுமதி தொகுப்பில் இந்த நிலத்தைச் சேர்க்க உங்கள் வாங்குநரிடம் கேளுங்கள்.",
            ),
        ),
    }
    _ = verdict  # Explicit parameter acknowledged; routing is driven by deterministic rule_id.
    return green_table[language]


def build_fix_card(
    *,
    verdict_result: VerdictResult,
    language: LanguageCode = "en",
    legality_tier: Literal[1, 2, 3] = 1,
    nearest_reserve_name: str | None = None,
    area_diff_pct: float | None = None,
    app_name: str | None = None,
) -> FixCard:
    """Build deterministic trilingual Fix Card for a locked VerdictResult (F-06, F-18)."""
    lang: LanguageCode = language if language in ("en", "si", "ta") else "en"
    safe_app = _clean_text(app_name) or "Plot Pre-Check"
    headline, summary, steps = _fix_card_copy(
        rule_id=verdict_result.rule_id,
        verdict=verdict_result.verdict,
        language=lang,
        legality_tier=legality_tier,
        nearest_reserve_name=nearest_reserve_name,
        area_diff_pct=area_diff_pct,
    )
    watermark = _WATERMARK_BY_LANG[lang]

    wa_lines = [
        f"*{safe_app} - {headline}*",
        summary,
        "",
        *[f"{idx}. {step}" for idx, step in enumerate(steps, start=1)],
        "",
        watermark,
    ]
    return FixCard(
        language=lang,
        verdict=verdict_result.verdict,
        rule_id=verdict_result.rule_id,
        headline=headline,
        summary=summary,
        steps=steps,
        whatsapp_text="\n".join(wa_lines),
        watermark_notice=watermark,
    )
