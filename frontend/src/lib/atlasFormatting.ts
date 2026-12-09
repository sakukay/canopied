import {
  ALLOWED_DOCUMENT_MIMES,
  MAX_UPLOAD_BYTES,
  type AtlasHistoryTurn,
  type LanguageCode,
} from "./api";

export interface InlineToken {
  type: "text" | "bold" | "code";
  value: string;
}

export type ReplyBlock =
  | { type: "paragraph"; tokens: InlineToken[] }
  | { type: "ul"; items: InlineToken[][] }
  | { type: "ol"; items: InlineToken[][] };

const ALLOWED_EXTENSION_RE = /\.(jpe?g|png|webp|pdf)$/i;
const STRUCTURED_EXTENSION_RE = /\.(csv|geojson|json|kml)$/i;
const AUDIO_EXTENSION_RE = /\.(webm|m4a|mp4|wav)$/i;
const ALLOWED_AUDIO_MIMES = new Set(["audio/webm", "audio/mp4", "audio/wav"]);
const ALLOWED_STRUCTURED_MIMES = new Set([
  "text/csv",
  "application/csv",
  "application/vnd.ms-excel",
  "application/geo+json",
  "application/json",
  "application/vnd.google-earth.kml+xml",
  "application/xml",
  "text/xml",
  "text/plain",
  "application/octet-stream",
]);

export const MAX_COMPOSER_ATTACHMENTS = 6;

export function parseInlineTokens(line: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern = /(\*\*[^*\n]+?\*\*|`[^`\n]+?`)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ type: "text", value: line.slice(lastIdx, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith("**") && raw.endsWith("**") && raw.length > 4) {
      tokens.push({ type: "bold", value: raw.slice(2, -2) });
    } else if (raw.startsWith("`") && raw.endsWith("`") && raw.length > 2) {
      tokens.push({ type: "code", value: raw.slice(1, -1) });
    } else {
      tokens.push({ type: "text", value: raw });
    }
    lastIdx = match.index + raw.length;
  }

  if (lastIdx < line.length) {
    tokens.push({ type: "text", value: line.slice(lastIdx) });
  }

  return tokens.length > 0 ? tokens : [{ type: "text", value: line }];
}

export function parseReplyBlocks(text: string): ReplyBlock[] {
  const normalized = (text || "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const blocks: ReplyBlock[] = [];
  let paragraphLines: string[] = [];
  let currentList: { type: "ul" | "ol"; items: InlineToken[][] } | null = null;

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const joined = paragraphLines.join(" ").trim();
    if (joined) {
      blocks.push({ type: "paragraph", tokens: parseInlineTokens(joined) });
    }
    paragraphLines = [];
  };

  const flushList = () => {
    if (!currentList || currentList.items.length === 0) return;
    blocks.push(currentList);
    currentList = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const ulMatch = /^(?:-|\*)\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      flushParagraph();
      if (!currentList || currentList.type !== "ul") {
        flushList();
        currentList = { type: "ul", items: [] };
      }
      currentList.items.push(parseInlineTokens(ulMatch[1].trim()));
      continue;
    }

    const olMatch = /^\d+[.)]\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      flushParagraph();
      if (!currentList || currentList.type !== "ol") {
        flushList();
        currentList = { type: "ol", items: [] };
      }
      currentList.items.push(parseInlineTokens(olMatch[1].trim()));
      continue;
    }

    flushList();
    paragraphLines.push(trimmed);
  }

  flushParagraph();
  flushList();

  return blocks;
}

export function buildAtlasHistoryPayload(
  turns: readonly { role: "user" | "assistant"; content: string }[],
  maxTurns = 10,
): AtlasHistoryTurn[] {
  const safeMax = Math.max(1, Math.min(10, Math.floor(maxTurns)));
  const cleaned: AtlasHistoryTurn[] = [];
  for (const turn of turns) {
    if (turn.role !== "user" && turn.role !== "assistant") continue;
    const text = (turn.content || "").trim().slice(0, 2000);
    if (!text) continue;
    cleaned.push({ role: turn.role, content: text });
  }
  return cleaned.slice(-safeMax);
}

export function validateComposerAttachment(
  file: {
    name: string;
    size: number;
    type: string;
  },
  options?: { allowStructured?: boolean; allowAudio?: boolean },
): { ok: true } | { ok: false; code: "empty" | "too_large" | "unsupported_type" } {
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, code: "empty" };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, code: "too_large" };
  }
  const mime = (file.type || "").split(";")[0].trim().toLowerCase();
  const name = file.name || "";
  if (options?.allowStructured && STRUCTURED_EXTENSION_RE.test(name)) {
    if (!mime || ALLOWED_STRUCTURED_MIMES.has(mime)) {
      return { ok: true };
    }
  }
  if (options?.allowAudio && (ALLOWED_AUDIO_MIMES.has(mime) || (!mime && AUDIO_EXTENSION_RE.test(name)))) {
    return { ok: true };
  }
  if (mime) {
    return ALLOWED_DOCUMENT_MIMES.has(mime)
      ? { ok: true }
      : { ok: false, code: "unsupported_type" };
  }
  return ALLOWED_EXTENSION_RE.test(name)
    ? { ok: true }
    : { ok: false, code: "unsupported_type" };
}

export function stripMarkdownForSpeech(text: string): string {
  return (text || "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function getSpeechRecognitionLang(lang: LanguageCode): string {
  if (lang === "si") return "si-LK";
  if (lang === "ta") return "ta-LK";
  return "en-US";
}
