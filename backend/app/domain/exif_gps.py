"""Pure-Python RAM-only EXIF GPS and explicit coordinate extraction helpers."""

from __future__ import annotations

import re
import struct
from typing import Any

_EXIF_HEADER = b"Exif\x00\x00"
_GPS_IFD_TAG = 0x8825
_TAG_GPS_LAT_REF = 1
_TAG_GPS_LAT = 2
_TAG_GPS_LON_REF = 3
_TAG_GPS_LON = 4

_GMAPS_COORD_RE = re.compile(
    r"(?:@|[?&](?:q|ll|query|center)=)\s*(-?\d{1,2}\.\d{3,8})\s*,\s*(-?\d{1,3}\.\d{3,8})",
    re.IGNORECASE,
)
_LABELED_COORD_RE = re.compile(
    r"\b(?:lat(?:itude)?)\s*[:=]?\s*(-?\d{1,2}\.\d{3,8})\s*[,;\s]+\s*"
    r"(?:lon(?:gitude)?|lng)\s*[:=]?\s*(-?\d{1,3}\.\d{3,8})\b",
    re.IGNORECASE,
)
_BARE_PAIR_RE = re.compile(
    r"(?<![A-Za-z0-9_.-])(-?\d{1,2}\.\d{4,8})\s*,\s*(-?\d{1,3}\.\d{4,8})(?![A-Za-z0-9_.-])"
)


def _valid_wgs84_pair(lat: float, lon: float) -> bool:
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return False
    if abs(lat) < 1e-6 and abs(lon) < 1e-6:
        return False
    return True


def _read_u16(buf: bytes, offset: int, endian: str) -> int:
    return struct.unpack_from(f"{endian}H", buf, offset)[0]


def _read_u32(buf: bytes, offset: int, endian: str) -> int:
    return struct.unpack_from(f"{endian}I", buf, offset)[0]


def _read_rational(buf: bytes, offset: int, endian: str) -> float | None:
    if offset < 0 or offset + 8 > len(buf):
        return None
    num, den = struct.unpack_from(f"{endian}II", buf, offset)
    if den == 0:
        return None
    return float(num) / float(den)


def _read_ascii_tag(tiff: bytes, count: int, value_or_offset: bytes, endian: str) -> str:
    if count <= 0:
        return ""
    if count <= 4:
        raw = value_or_offset[:count]
    else:
        ptr = struct.unpack_from(f"{endian}I", value_or_offset, 0)[0]
        if ptr < 0 or ptr + count > len(tiff):
            return ""
        raw = tiff[ptr : ptr + count]
    return raw.split(b"\x00", 1)[0].decode("ascii", errors="ignore").strip().upper()


def _read_dms_rationals(
    tiff: bytes,
    field_type: int,
    count: int,
    value_or_offset: bytes,
    endian: str,
) -> float | None:
    if field_type != 5 or count < 3:
        return None
    ptr = struct.unpack_from(f"{endian}I", value_or_offset, 0)[0]
    if ptr < 0 or ptr + 24 > len(tiff):
        return None
    deg = _read_rational(tiff, ptr, endian)
    minutes = _read_rational(tiff, ptr + 8, endian)
    seconds = _read_rational(tiff, ptr + 16, endian)
    if deg is None or minutes is None or seconds is None:
        return None
    return deg + (minutes / 60.0) + (seconds / 3600.0)


def _parse_tiff_gps(tiff: bytes) -> dict[str, Any] | None:
    if len(tiff) < 8:
        return None
    byte_order = tiff[:2]
    if byte_order == b"II":
        endian = "<"
    elif byte_order == b"MM":
        endian = ">"
    else:
        return None

    if _read_u16(tiff, 2, endian) != 42:
        return None
    ifd0_offset = _read_u32(tiff, 4, endian)
    if ifd0_offset < 8 or ifd0_offset + 2 > len(tiff):
        return None

    ifd0_count = _read_u16(tiff, ifd0_offset, endian)
    gps_ifd_offset: int | None = None
    for i in range(ifd0_count):
        entry_off = ifd0_offset + 2 + i * 12
        if entry_off + 12 > len(tiff):
            break
        tag = _read_u16(tiff, entry_off, endian)
        if tag == _GPS_IFD_TAG:
            gps_ifd_offset = _read_u32(tiff, entry_off + 8, endian)
            break

    if gps_ifd_offset is None or gps_ifd_offset < 8 or gps_ifd_offset + 2 > len(tiff):
        return None

    gps_count = _read_u16(tiff, gps_ifd_offset, endian)
    lat_ref = "N"
    lon_ref = "E"
    lat_val: float | None = None
    lon_val: float | None = None

    for i in range(gps_count):
        entry_off = gps_ifd_offset + 2 + i * 12
        if entry_off + 12 > len(tiff):
            break
        tag = _read_u16(tiff, entry_off, endian)
        field_type = _read_u16(tiff, entry_off + 2, endian)
        count = _read_u32(tiff, entry_off + 4, endian)
        val_bytes = tiff[entry_off + 8 : entry_off + 12]

        if tag == _TAG_GPS_LAT_REF and field_type == 2:
            ref = _read_ascii_tag(tiff, count, val_bytes, endian)
            if ref in {"N", "S"}:
                lat_ref = ref
        elif tag == _TAG_GPS_LON_REF and field_type == 2:
            ref = _read_ascii_tag(tiff, count, val_bytes, endian)
            if ref in {"E", "W"}:
                lon_ref = ref
        elif tag == _TAG_GPS_LAT:
            lat_val = _read_dms_rationals(tiff, field_type, count, val_bytes, endian)
        elif tag == _TAG_GPS_LON:
            lon_val = _read_dms_rationals(tiff, field_type, count, val_bytes, endian)

    if lat_val is None or lon_val is None:
        return None
    if lat_ref == "S":
        lat_val = -abs(lat_val)
    if lon_ref == "W":
        lon_val = -abs(lon_val)

    lat_round = round(lat_val, 6)
    lon_round = round(lon_val, 6)
    if not _valid_wgs84_pair(lat_round, lon_round):
        return None
    return {"lat": lat_round, "lon": lon_round, "source": "exif"}


def extract_exif_gps(raw_bytes: bytes) -> dict[str, Any] | None:
    """Extract WGS84 EXIF GPS coordinates from JPEG bytes strictly in RAM."""
    if not raw_bytes or len(raw_bytes) < 16:
        return None

    # JPEG APP1 scan
    if raw_bytes[:2] == b"\xff\xd8":
        pos = 2
        limit = min(len(raw_bytes), 512 * 1024)
        while pos + 4 <= limit:
            if raw_bytes[pos] != 0xFF:
                pos += 1
                continue
            marker = raw_bytes[pos + 1]
            if marker == 0xD9 or marker == 0xDA:  # EOI or SOS
                break
            if marker == 0x00 or (0xD0 <= marker <= 0xD7) or marker == 0x01:
                pos += 2
                continue
            if pos + 4 > len(raw_bytes):
                break
            seg_len = struct.unpack_from(">H", raw_bytes, pos + 2)[0]
            if seg_len < 2 or pos + 2 + seg_len > len(raw_bytes):
                break
            if marker == 0xE1:
                seg_data = raw_bytes[pos + 4 : pos + 2 + seg_len]
                if seg_data.startswith(_EXIF_HEADER):
                    parsed = _parse_tiff_gps(seg_data[len(_EXIF_HEADER) :])
                    if parsed is not None:
                        return parsed
            pos += 2 + seg_len

    # Fallback: direct TIFF/EXIF header check
    if raw_bytes[:2] in (b"II", b"MM"):
        return _parse_tiff_gps(raw_bytes)

    return None


def extract_explicit_coords_from_text(text: str) -> dict[str, Any] | None:
    """Extract explicit coordinates from a maps link or printed coordinate pair (never guesses)."""
    raw = (text or "").strip()
    if not raw:
        return None

    for pattern, src in (
        (_GMAPS_COORD_RE, "map_link"),
        (_LABELED_COORD_RE, "explicit_text"),
        (_BARE_PAIR_RE, "explicit_text"),
    ):
        match = pattern.search(raw)
        if not match:
            continue
        try:
            lat = round(float(match.group(1)), 6)
            lon = round(float(match.group(2)), 6)
        except (TypeError, ValueError):
            continue
        if _valid_wgs84_pair(lat, lon):
            return {"lat": lat, "lon": lon, "source": src}
    return None
