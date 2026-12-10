/**
 * 文庫・折本・原稿用紙のグリッド制約サニタイズと原稿文字数・頁数見積もり
 * 外部依存ゼロ・単体コピーで利用可能
 */

export interface GridLimits {
  minCharsPerLine: number;
  maxCharsPerLine: number;
  minLinesPerPage: number;
  maxLinesPerPage: number;
}

export const BUNKO_GRID_LIMITS: Readonly<GridLimits> = {
  minCharsPerLine: 8,
  maxCharsPerLine: 60,
  minLinesPerPage: 4,
  maxLinesPerPage: 40,
};

export const ORIHON_GRID_LIMITS: Readonly<GridLimits> = {
  minCharsPerLine: 14,
  maxCharsPerLine: 36,
  minLinesPerPage: 6,
  maxLinesPerPage: 18,
};

export const SHINSHO_TWO_COL_GRID_LIMITS: Readonly<GridLimits> = {
  minCharsPerLine: 10,
  maxCharsPerLine: 24,
  minLinesPerPage: 8,
  maxLinesPerPage: 22,
};

export function clampGridInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.round(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

export function sanitizeCustomGrid(
  raw: unknown,
  limits: GridLimits = BUNKO_GRID_LIMITS
): { charsPerLine: number; linesPerPage: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { charsPerLine?: unknown; linesPerPage?: unknown };
  if (
    typeof obj.charsPerLine !== "number" ||
    !Number.isFinite(obj.charsPerLine) ||
    typeof obj.linesPerPage !== "number" ||
    !Number.isFinite(obj.linesPerPage)
  ) {
    return null;
  }
  const charsPerLine = Math.round(obj.charsPerLine);
  const linesPerPage = Math.round(obj.linesPerPage);
  return {
    charsPerLine: Math.max(limits.minCharsPerLine, Math.min(limits.maxCharsPerLine, charsPerLine)),
    linesPerPage: Math.max(limits.minLinesPerPage, Math.min(limits.maxLinesPerPage, linesPerPage)),
  };
}

export function sanitizeCustomGridTuple(
  raw: unknown,
  limits: GridLimits = BUNKO_GRID_LIMITS
): { charsPerLine: number; linesPerPage: number } | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  return sanitizeCustomGrid({ charsPerLine: raw[0], linesPerPage: raw[1] }, limits);
}

export interface ManuscriptStats {
  /** ルビ・改頁記号・見出し記号・改行を除いた本文文字数（空白含む） */
  plainChars: number;
  /** 上記から全角・半角スペースを除いた実質文字数 */
  nonWhitespaceChars: number;
  /** 改頁記号を除いた非空段落数 */
  paragraphs: number;
  /** 400字詰め原稿用紙（20字×20行）の概算枚数 */
  genko400Sheets: number;
  /** 指定グリッド（既定：文庫 40字×16行）での概算ページ数 */
  estimatedPages: number;
}

/**
 * 青空文庫ルビ・pixivルビ・傍点・脚注記号を取り除いた実質文字数と、
 * 400字詰め原稿用紙枚数・文庫ページ数の概算を算出する。
 */
export function countManuscriptStats(
  rawText: string,
  charsPerLine = 40,
  linesPerPage = 16
): ManuscriptStats {
  const safeChars = clampGridInt(charsPerLine, 1, 100, 40);
  const safeLines = clampGridInt(linesPerPage, 1, 100, 16);

  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  let plainChars = 0;
  let nonWhitespaceChars = 0;
  let paragraphs = 0;
  let totalWrappedLines = 0;
  let totalGenkoLines = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^={3,}$/.test(trimmed) || /^\[newpage\]$/i.test(trimmed)) {
      continue;
    }

    let cleaned = rawLine
      .replace(/^[ \t]*\[chapter:([^\]]+)\][ \t]*$/i, "$1")
      .replace(/^[#＃]{1,2}\s*/, "")
      .replace(/\[\[rb:([^>]+?)>[^\]]+?\]\]/g, "$1")
      .replace(/《《([^《》\n]+)》》/g, "$1")
      .replace(/[｜|]([^《》\n]+)《[^《》\n]+》/g, "$1")
      .replace(/《[^《》\n]+》/g, "")
      .replace(/\[\^[^\]\n]{1,6}\]/g, "");

    if (cleaned.trim().length > 0) {
      paragraphs += 1;
    }

    const len = Array.from(cleaned).length;
    plainChars += len;
    nonWhitespaceChars += Array.from(cleaned.replace(/[\s　]+/g, "")).length;
    totalWrappedLines += Math.max(1, Math.ceil(len / safeChars));
    totalGenkoLines += Math.max(1, Math.ceil(len / 20));
  }

  return {
    plainChars,
    nonWhitespaceChars,
    paragraphs,
    genko400Sheets: plainChars === 0 ? 0 : Math.ceil(totalGenkoLines / 20),
    estimatedPages: plainChars === 0 ? 0 : Math.ceil(totalWrappedLines / safeLines),
  };
}
