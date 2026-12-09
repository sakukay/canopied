import {
  ALLOWED_DOCUMENT_MIMES,
  MAX_UPLOAD_BYTES,
  type AtlasHistoryTurn,
  type AtlasLiveStepEvent,
  type LanguageCode,
  type VerdictType,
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

export interface AtlasLiveStepItem {
  step_id: string;
  tool: string;
  state: "running" | "done";
  status?: string;
  label: string;
  summary?: string;
}

export function mergeLiveStep(
  prev: readonly AtlasLiveStepItem[],
  incoming: AtlasLiveStepEvent,
): AtlasLiveStepItem[] {
  const key = (incoming.step_id || incoming.tool || "").trim();
  if (!key) return [...prev];
  const item: AtlasLiveStepItem = {
    step_id: key,
    tool: incoming.tool,
    state: incoming.state,
    status: incoming.status,
    label: incoming.label,
    summary: incoming.summary,
  };
  const existingIdx = prev.findIndex(
    (s) => s.step_id === key || (s.tool === incoming.tool && s.state === "running"),
  );
  if (existingIdx >= 0) {
    const next = [...prev];
    next[existingIdx] = item;
    return next;
  }
  return [...prev, item];
}

export interface LocalWatchOpenerInputPlot {
  plotRef: string;
  verdict: VerdictType;
  replantingConfirmed?: boolean;
  wdpaOverlap?: boolean;
  nearestReserveKm?: number | null;
  nearestReserveName?: string | null;
}

export function buildLocalWatchOpener(
  plots: readonly LocalWatchOpenerInputPlot[],
  groupLabel: string | null | undefined,
  isLocked: boolean,
  lang: LanguageCode = "en",
): { opener_text: string; suggestions: string[] } {
  const label = (groupLabel || "").trim() || "Current group";
  if (plots.length === 0) {
    if (lang === "si") {
      return {
        opener_text: `${label} කණ්ඩායමේ තවම සක්‍රීය ඉඩම් නොමැත. ඉඩම් එක් කිරීමට හෝ උඩුගත කිරීමට අවශ්‍යද?`,
        suggestions: [
          "ඉඩම් උඩුගත කිරීම අරින්න",
          "සිතියමේ ඉඩමක් එක් කරන්න",
          "නියැදි කණ්ඩායමක් පූරණය කරන්න",
        ],
      };
    }
    if (lang === "ta") {
      return {
        opener_text: `${label} குழுவில் இன்னும் செயலில் உள்ள நிலங்கள் இல்லை. நிலங்களைச் சேர்க்கவோ பதிவேற்றவோ வேண்டுமா?`,
        suggestions: [
          "நிலப் பதிவேற்றத்தைத் திற",
          "வரைபடத்தில் நிலம் சேர்",
          "மாதிரி குழுவை ஏற்று",
        ],
      };
    }
    return {
      opener_text: `${label} has no active plots yet. Want to add or upload plots?`,
      suggestions: [
        "Open Upload plots",
        "Add a plot on the map",
        "Load a sample group",
      ],
    };
  }

  const flagged = plots.filter((p) => {
    const eff = p.verdict === "AMBER" && p.replantingConfirmed ? "GREEN" : p.verdict;
    return eff !== "GREEN";
  });

  if (flagged.length > 0) {
    const closest = [...flagged].sort((a, b) => {
      const aO = a.wdpaOverlap ? 0 : 1;
      const bO = b.wdpaOverlap ? 0 : 1;
      if (aO !== bO) return aO - bO;
      const aKm = typeof a.nearestReserveKm === "number" ? a.nearestReserveKm : 9999;
      const bKm = typeof b.nearestReserveKm === "number" ? b.nearestReserveKm : 9999;
      return aKm - bKm;
    })[0];
    const ref = closest?.plotRef || "";

    if (lang === "si") {
      return {
        opener_text: `ඉඩම් ${flagged.length} ක අවධානය යොමු කළ යුතු ගැටළු ඇත. රක්ෂිතයට ආසන්නතම ඉඩම විවෘත කරන්නද?`,
        suggestions: [
          ref ? `${ref} විවෘත කර හේතුව පැහැදිලි කරන්න` : "අවධානය අවශ්‍ය ඉඩම් පෙන්වන්න",
          "සැලකිය යුතු ඉඩම් පෙරන්න",
          "වන විනාශ පරීක්ෂාව අරඹන්න",
        ],
      };
    }
    if (lang === "ta") {
      return {
        opener_text: `${flagged.length} நிலங்களுக்கு கவனம் தேவை. காட்டுக்கு மிக அருகில் உள்ள நிலத்தைத் திறக்கட்டுமா?`,
        suggestions: [
          ref ? `${ref} திறந்து காரணத்தை விளக்கு` : "கவனம் தேவையான நிலங்களைக் காட்டு",
          "கவனம் தேவையானவற்றை மட்டும் காட்டு",
          "காடு அழிப்புச் சோதனை நடத்து",
        ],
      };
    }
    return {
      opener_text:
        flagged.length === 1
          ? "1 plot needs attention. Want me to open the closest to a reserve?"
          : `${flagged.length} plots need attention. Want me to open the closest to a reserve?`,
      suggestions: [
        ref ? `Open ${ref} and explain why` : "Show plots that need review",
        "Show only plots that need attention",
        "Scan for forest clearing",
      ],
    };
  }

  if (isLocked) {
    if (lang === "si") {
      return {
        opener_text: `${label} හි සියලු ඉඩම් ${plots.length} ම අනුමත කර EU අපනයනය සඳහා අගුළු දමා ඇත.`,
        suggestions: [
          "වාර්ෂික රබර් ප්‍රමාණ සීමාව බලන්න",
          "විගණන වාර්තාව මුද්‍රණය කරන්න",
          "EU අපනයන පිටුව පෙන්වන්න",
        ],
      };
    }
    if (lang === "ta") {
      return {
        opener_text: `${label} குழுவின் அனைத்து ${plots.length} நிலங்களும் அங்கீகரிக்கப்பட்டு EU ஏற்றுமதிக்குப் பூட்டப்பட்டுள்ளன.`,
        suggestions: [
          "ஆண்டு இறப்பர் வரம்பைச் சரிபார்",
          "தணிக்கை அறிக்கை அச்சிடு",
          "EU ஏற்றுமதிப் பகுதியைக் காட்டு",
        ],
      };
    }
    return {
      opener_text: `All ${plots.length} plots in ${label} are approved and locked for EU export.`,
      suggestions: [
        "Check yearly rubber headroom",
        "Print audit report",
        "Show Export for EU",
      ],
    };
  }

  if (lang === "si") {
    return {
      opener_text: `සියලු ඉඩම් ${plots.length} ම වන හානියෙන් තොරව සූදානම්. රබර් පරිමා සීමාව හෝ අපනයන පිටුව පරීක්ෂා කරන්නද?`,
      suggestions: [
        "රබර් පරිමා සීමාව පරීක්ෂා කරන්න",
        "EU අපනයන පිටුව අරින්න",
        "වන විනාශ පරීක්ෂාව අරඹන්න",
      ],
    };
  }
  if (lang === "ta") {
    return {
      opener_text: `அனைத்து ${plots.length} நிலங்களும் காடழிப்பு இல்லாமல் தயாராக உள்ளன. இறப்பர் அளவு வரம்பு அல்லது ஏற்றுமதியைச் சரிபார்க்கட்டுமா?`,
      suggestions: [
        "இறப்பர் அளவு வரம்பைச் சரிபார்",
        "EU ஏற்றுமதியைத் திற",
        "காடு அழிப்புச் சோதனை நடத்து",
      ],
    };
  }
  return {
    opener_text: `All ${plots.length} plots are forest-free and ready. Want to check rubber volume headroom or open Export?`,
    suggestions: [
      "Check rubber volume headroom",
      "Open Export for EU",
      "Scan for forest clearing",
    ],
  };
}
