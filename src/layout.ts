/**
 * 縦書き組版の禁則処理・安全なぶら下げ上限計算・行折り返しエンジン
 * 外部依存ゼロ・DOM/Canvas 不要・単体コピーで利用可能
 */

export interface LayoutGlyph {
  text: string;
  ruby?: string;
  kenten?: boolean;
  isTcy?: boolean;
  footnote?: string;
  heading?: 1 | 2;
}

export interface PageLine<T extends LayoutGlyph = LayoutGlyph> {
  glyphs: T[];
  heading?: 1 | 2;
  sourceParaIndex?: number;
  sourceTokenStart?: number;
  sourceTokenEnd?: number;
}

export interface PaginatedPage<T extends LayoutGlyph = LayoutGlyph> {
  pageNumber: number;
  lines: PageLine<T>[];
  isTitlePage?: boolean;
  isColophonPage?: boolean;
  isLastBodyPage?: boolean;
}

export type MarginPreset = "narrow" | "normal" | "wide";

/** 縦書き時に90度回転して描画する文字集合 */
export const ROTATE_CHARS = new Set([
  "ー", "−", "―", "─", "—", "…", "‥", "～", "〜",
  "（", "）", "(", ")", "「", "」", "『", "』", "【", "】",
  "〈", "〉", "《", "》", "［", "］", "[", "]", "｛", "｝",
  "：", "；", "＝", "=", "→", "←", "↑", "↓",
]);

/** 縦書き時に右上寄せする句読点 */
export const PUNCT_TOP_RIGHT = new Set(["、", "。", "，", "．"]);

/** 縦書き時にやや右上へ補正する小書き仮名 */
export const SMALL_KANA = new Set([
  "ぁ", "ぃ", "ぅ", "ぇ", "ぉ", "っ", "ゃ", "ゅ", "ょ", "ゎ",
  "ァ", "ィ", "ゥ", "ェ", "ォ", "ッ", "ャ", "ュ", "ョ", "ヮ", "ヶ", "ヵ",
]);

/** 行頭禁則文字（行頭に来てはならない句読点・閉じ括弧・感嘆符等） */
export const KINSOKU_HEAD = new Set(["、", "。", "」", "』", "）", "】", "》", "〉", "！", "？", "!", "?"]);

/** 行末禁則文字（行末に来てはならない開き括弧等） */
export const KINSOKU_TAIL = new Set(["「", "『", "（", "(", "【", "《", "〈", "［", "[", "｛", "{"]);

/**
 * 下余白（または二段組の段間余白）と1文字あたりの送り幅から、
 * ぶら下げ可能な最大文字数（0〜hardCap）を計算する。
 * 余白が狭い設定や二段組でぶら下げ記号が枠外・下段へ突き抜けるのを防ぐ。
 */
export function calcSafeMaxOverhang(
  availableBottomSpacePx: number,
  rowStepPx: number,
  safetyMarginPx = 24,
  hardCap = 2
): number {
  if (!Number.isFinite(availableBottomSpacePx) || !Number.isFinite(rowStepPx) || rowStepPx <= 0) {
    return 0;
  }
  const usable = availableBottomSpacePx - safetyMarginPx;
  if (usable <= 0) return 0;
  return Math.max(0, Math.min(hardCap, Math.floor(usable / rowStepPx)));
}

/**
 * 文庫単段組（高さ1480px基準）における余白プリセット別の安全なぶら下げ上限を計算する。
 */
export function calcBunkoSafeOverhang(
  charsPerLine: number,
  marginPreset: MarginPreset = "normal",
  canvasHeightPx = 1480
): number {
  const safeChars = Math.max(1, Math.round(charsPerLine));
  const marginMul = marginPreset === "narrow" ? 0.78 : marginPreset === "wide" ? 1.24 : 1;
  const padTopEst = Math.round(152 * marginMul);
  const padBottomEst = Math.round(144 * marginMul);
  const rowStepEst = (canvasHeightPx - padTopEst - padBottomEst) / safeChars;
  return calcSafeMaxOverhang(padBottomEst, rowStepEst, 24, 2);
}

export interface WrapParagraphOptions {
  maxCharsPerLine: number;
  maxOverhang?: number;
  sourceParaIndex?: number;
}

/**
 * 1段落分のトークン列を行末禁則・行頭禁則（ぶら下げ＋追い出し）付きで行配列へ折り返す。
 */
export function wrapParagraphTokens<T extends LayoutGlyph>(
  tokens: T[],
  options: WrapParagraphOptions
): PageLine<T>[] {
  const maxChars = Math.max(1, Math.round(options.maxCharsPerLine));
  const maxOverhang = Math.max(0, Math.round(options.maxOverhang ?? 1));
  const lines: PageLine<T>[] = [];

  if (tokens.length === 0) {
    lines.push({
      glyphs: [],
      sourceParaIndex: options.sourceParaIndex,
      sourceTokenStart: 0,
      sourceTokenEnd: 0,
    });
    return lines;
  }

  let idx = 0;
  while (idx < tokens.length) {
    const lineStart = idx;
    let take = Math.min(maxChars, tokens.length - idx);

    // 行末禁則：開き括弧が行末に残る場合は次行へ送る
    while (idx + take < tokens.length && take > 1 && KINSOKU_TAIL.has(tokens[idx + take - 1].text)) {
      take -= 1;
    }

    // 行頭禁則：次行先頭が句読点・閉じ括弧等の連続か確認
    let headRun = 0;
    while (
      headRun <= maxOverhang &&
      idx + take + headRun < tokens.length &&
      KINSOKU_HEAD.has(tokens[idx + take + headRun].text)
    ) {
      headRun += 1;
    }

    let slice: T[];
    if (headRun > 0 && headRun <= maxOverhang) {
      // 安全上限以内ならぶら下げ
      slice = tokens.slice(idx, idx + take + headRun);
      idx += take + headRun;
    } else if (headRun > maxOverhang && take > 1) {
      // ぶら下げ上限を超える場合は1文字追い出して次行へ
      slice = tokens.slice(idx, idx + take - 1);
      idx += take - 1;
    } else {
      slice = tokens.slice(idx, idx + take);
      idx += take;
    }

    lines.push({
      glyphs: slice,
      sourceParaIndex: options.sourceParaIndex,
      sourceTokenStart: lineStart,
      sourceTokenEnd: Math.min(tokens.length, idx),
    });
  }

  return lines;
}
