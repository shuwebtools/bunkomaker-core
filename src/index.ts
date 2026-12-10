export * from "./markup.js";
export * from "./layout.js";
export * from "./metrics.js";

import {
  applyAutoIndentOnly,
  applyTypographyAssist,
  normalizePlatformMarkup,
  tokenizeParagraph,
  type GlyphToken,
} from "./markup.js";
import {
  calcBunkoSafeOverhang,
  wrapParagraphTokens,
  type MarginPreset,
  type PageLine,
  type PaginatedPage,
} from "./layout.js";
import { BUNKO_GRID_LIMITS, clampGridInt } from "./metrics.js";

export interface PaginateBunkoOptions {
  charsPerLine: number;
  linesPerPage: number;
  startPageNumber?: number;
  marginPreset?: MarginPreset;
  paragraphSpacing?: 0 | 1 | 2;
  autoAssist?: boolean;
  autoIndent?: boolean;
  tatechuyoko?: boolean;
  includeTitlePage?: boolean;
  includeColophon?: boolean;
}

/**
 * 原稿テキストを文庫本風の縦書きページ配列へ純粋関数でページ分割する（DOM / Canvas 不要）。
 */
export function paginateBunkoText(
  rawText: string,
  options: PaginateBunkoOptions
): PaginatedPage<GlyphToken>[] {
  const autoAssist = options.autoAssist ?? true;
  const indentFlag = options.autoIndent ?? autoAssist;
  const tatechuyoko = options.tatechuyoko ?? true;
  const startPageNumber = options.startPageNumber ?? 1;

  const prepared = autoAssist
    ? applyTypographyAssist(rawText, indentFlag)
    : indentFlag
    ? applyAutoIndentOnly(rawText)
    : normalizePlatformMarkup(rawText);

  const paragraphs = prepared.split("\n");
  const pages: PaginatedPage<GlyphToken>[] = [];
  let currentLines: PageLine<GlyphToken>[] = [];

  const maxLines = clampGridInt(
    options.linesPerPage,
    BUNKO_GRID_LIMITS.minLinesPerPage,
    BUNKO_GRID_LIMITS.maxLinesPerPage,
    15
  );
  const maxChars = clampGridInt(
    options.charsPerLine,
    BUNKO_GRID_LIMITS.minCharsPerLine,
    BUNKO_GRID_LIMITS.maxCharsPerLine,
    38
  );

  const flushPage = () => {
    pages.push({
      pageNumber: startPageNumber + pages.length,
      lines: currentLines,
    });
    currentLines = [];
  };

  const extraParaLines = options.paragraphSpacing ?? 0;
  const maxOverhang = calcBunkoSafeOverhang(maxChars, options.marginPreset ?? "normal");

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const para = paragraphs[pIdx];
    if (/^={3,}$/.test(para.trim())) {
      if (currentLines.length > 0) flushPage();
      continue;
    }

    let heading: 1 | 2 | undefined;
    let body = para;
    if (/^#{2}\s*/.test(para) || /^＃{2}\s*/.test(para)) {
      heading = 2;
      body = para.replace(/^[#＃]{2}\s*/, "");
    } else if (/^#\s*/.test(para) || /^＃\s*/.test(para)) {
      heading = 1;
      body = para.replace(/^[#＃]\s*/, "");
    }

    if (body.length === 0) {
      currentLines.push({ glyphs: [], sourceParaIndex: pIdx, sourceTokenStart: 0, sourceTokenEnd: 0 });
      if (currentLines.length >= maxLines) flushPage();
      continue;
    }

    const tokens = tokenizeParagraph(body, tatechuyoko);
    if (heading) {
      if (currentLines.length > 0 && currentLines.length >= maxLines - 2) {
        flushPage();
      }
      const maxHeadingChars = Math.max(4, maxChars - (heading === 1 ? 3 : 2));
      let hIdx = 0;
      while (hIdx < tokens.length) {
        const lineStart = hIdx;
        const slice = tokens.slice(hIdx, hIdx + maxHeadingChars);
        hIdx += maxHeadingChars;
        currentLines.push({
          glyphs: slice,
          heading,
          sourceParaIndex: pIdx,
          sourceTokenStart: lineStart,
          sourceTokenEnd: Math.min(tokens.length, hIdx),
        });
        if (currentLines.length >= maxLines) flushPage();
      }
      continue;
    }

    const wrappedLines = wrapParagraphTokens(tokens, {
      maxCharsPerLine: maxChars,
      maxOverhang,
      sourceParaIndex: pIdx,
    });

    for (const line of wrappedLines) {
      currentLines.push(line);
      if (currentLines.length >= maxLines) {
        flushPage();
      }
    }

    if (extraParaLines > 0 && pIdx + 1 < paragraphs.length) {
      const nextPara = paragraphs[pIdx + 1].trim();
      if (nextPara.length > 0 && !/^={3,}$/.test(nextPara)) {
        for (let sp = 0; sp < extraParaLines; sp++) {
          if (currentLines.length > 0) {
            currentLines.push({ glyphs: [] });
            if (currentLines.length >= maxLines) flushPage();
          }
        }
      }
    }
  }

  if (currentLines.length > 0 || pages.length === 0) {
    flushPage();
  }

  if (pages.length > 0) {
    pages[pages.length - 1].isLastBodyPage = true;
  }

  if (options.includeTitlePage) {
    pages.unshift({
      pageNumber: 0,
      lines: [],
      isTitlePage: true,
    });
  }

  if (options.includeColophon) {
    pages.push({
      pageNumber: -1,
      lines: [],
      isColophonPage: true,
    });
  }

  return pages;
}
