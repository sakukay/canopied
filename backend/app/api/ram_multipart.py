"""Shared RAM-only multipart upload parser keeping all uploaded bytes strictly in io.BytesIO."""

from __future__ import annotations

import io
from collections.abc import AsyncGenerator

from starlette.datastructures import Headers, UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.services.ai_gateway import UploadTooLargeError

CHUNK_SIZE = 64 * 1024
MULTIPART_FIELD_OVERHEAD_BYTES = 64 * 1024


def normalize_mime(raw: str | None) -> str:
    """Normalize a MIME header value to lowercase media type without parameters."""
    return (raw or "").split(";")[0].strip().lower()


def _decode_multipart_value(src: bytes | bytearray) -> str:
    """Decode multipart header names/filenames safely as UTF-8 with latin-1 fallback."""
    try:
        return src.decode("utf-8")
    except UnicodeDecodeError:
        return src.decode("latin-1")


class RamBytesIO(io.BytesIO):
    """In-memory buffer flagged so Starlette UploadFile never rolls or uses disk."""

    _rolled = False


class RamOnlyMultiPartParser(MultiPartParser):
    """Multipart parser that keeps every uploaded file part strictly in RAM (io.BytesIO)."""

    def __init__(
        self,
        headers: Headers,
        stream: AsyncGenerator[bytes, None],
        *,
        max_file_bytes: int,
        max_files: int = 1,
        max_total_bytes: int | None = None,
    ) -> None:
        self.spool_max_size = max_file_bytes + 1
        self._max_file_bytes = max_file_bytes
        self._max_total_bytes = (
            max_total_bytes if max_total_bytes is not None else max_file_bytes * max(1, max_files)
        )
        self._current_file_bytes = 0
        self._total_file_bytes = 0
        self.ram_buffers: list[RamBytesIO] = []
        super().__init__(
            headers,
            stream,
            max_files=max(1, max_files),
            max_fields=24,
            max_part_size=MULTIPART_FIELD_OVERHEAD_BYTES,
        )

    def on_headers_finished(self) -> None:
        from starlette.formparsers import parse_options_header

        disposition, options = parse_options_header(self._current_part.content_disposition)
        _ = disposition
        try:
            self._current_part.field_name = _decode_multipart_value(options[b"name"])
        except KeyError as exc:
            raise MultiPartException('The Content-Disposition header field "name" must be provided.') from exc
        if b"filename" in options:
            self._current_files += 1
            if self._current_files > self.max_files:
                raise MultiPartException(f"Too many files. Maximum number of files is {self.max_files}.")
            self._current_file_bytes = 0
            filename = _decode_multipart_value(options[b"filename"])
            ram_buf = RamBytesIO()
            ram_buf._max_size = self._max_file_bytes + 1  # type: ignore[attr-defined]
            self.ram_buffers.append(ram_buf)
            self._files_to_close_on_error.append(ram_buf)  # type: ignore[arg-type]
            self._current_part.file = UploadFile(
                file=ram_buf,
                size=0,
                filename=filename,
                headers=Headers(raw=self._current_part.item_headers),
            )
        else:
            self._current_fields += 1
            if self._current_fields > self.max_fields:
                raise MultiPartException(f"Too many fields. Maximum number of fields is {self.max_fields}.")
            self._current_part.file = None

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        if self._current_part.file is not None:
            chunk_len = end - start
            self._current_file_bytes += chunk_len
            self._total_file_bytes += chunk_len
            if self._current_file_bytes > self._max_file_bytes:
                raise UploadTooLargeError(
                    f"Uploaded file exceeds maximum allowed size of {self._max_file_bytes} bytes."
                )
            if self._total_file_bytes > self._max_total_bytes:
                raise UploadTooLargeError(
                    f"Total uploaded attachments exceed maximum allowed size of {self._max_total_bytes} bytes."
                )
        super().on_part_data(data, start, end)

    def wipe_buffers(self) -> None:
        """Explicitly truncate and close all allocated RAM upload buffers."""
        for ram_buf in self.ram_buffers:
            try:
                if not ram_buf.closed:
                    ram_buf.seek(0)
                    ram_buf.truncate(0)
                    ram_buf.close()
            except Exception:
                pass
        self.ram_buffers.clear()
