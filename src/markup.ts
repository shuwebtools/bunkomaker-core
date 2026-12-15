/**
 * 青空文庫ルビ・カクヨム傍点・pixiv記法・脚注の O(N) パーサ＆トークナイザ
 * 外部依存ゼロ・単体コピーで利用可能
 */

export interface GlyphToken {
  text: string;
  ruby?: string;
  kenten?: boolean;
  isTcy?: boolean;
  footnote?: string;
  heading?: 1 | 2;
}

export type InlineMarkupSpan =
  | { kind: "footnote"; start: number; end: number; body: string }
  | { kind: "ruby"; start: number; end: number; baseStart: number; base: string; ruby: string };

const COMPLEX_GRAPHEME_RE =
  /[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u200D\u20D0-\u20FF\u3099\u309A\uFE00-\uFE0F\uFE20-\uFE2F\uD800-\uDFFF]/;

const SHARED_GRAPHEME_SEGMENTER =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("ja", { granularity: "grapheme" })
    : null;

const SKIP_INDENT_CHARS = new Set([
  "「", "『", "（", "(", "【", "　", "―", "—", "…", "＊", "※", "◇", "◆",
]);

const isKanjiBaseChar = (ch: string) => /^[\p{Script=Han}々〆ヵヶ]$/u.test(ch);
const isDigitChar = (ch: string) => /^[0-9０-９]$/.test(ch);
const toHalfDigit = (ch: string) =>
  ch >= "０" && ch <= "９" ? String.fromCharCode(ch.charCodeAt(0) - 0xfee0) : ch;

/**
 * 書記素クラスタ単位で文字列を安全に分割する。
 * 長大な単一段落で Intl.Segmenter の内部走査が二乗時間化するのを防ぐため、
 * サロゲートペア・ZWJ・結合濁点・国旗（Regional Indicator）を分断しない位置でチャンク分割する。
 */
export function splitGraphemes(str: string): string[] {
  if (!str) return [];
  if (!COMPLEX_GRAPHEME_RE.test(str)) {
    const out = new Array<string>(str.length);
    for (let i = 0; i < str.length; i++) {
      out[i] = str[i];
    }
    return out;
  }
  if (SHARED_GRAPHEME_SEGMENTER) {
    const CHUNK = 2048;
    if (str.length <= CHUNK) {
      const out: string[] = [];
      for (const seg of SHARED_GRAPHEME_SEGMENTER.segment(str)) {
        out.push(seg.segment);
      }
      return out;
    }
    const out: string[] = [];
    let pos = 0;
    while (pos < str.length) {
      let end = Math.min(str.length, pos + CHUNK);
      while (end < str.length) {
        const code = str.charCodeAt(end);
        const prevCode = str.charCodeAt(end - 1);
        const isLowSurrogate = code >= 0xdc00 && code <= 0xdfff;
        const isRegionalIndicatorStart =
          code === 0xd83c &&
          end + 1 < str.length &&
          str.charCodeAt(end + 1) >= 0xdde6 &&
          str.charCodeAt(end + 1) <= 0xddff;
        const prevWasRegionalIndicator =
          end >= 2 &&
          str.charCodeAt(end - 2) === 0xd83c &&
          prevCode >= 0xdde6 &&
          prevCode <= 0xddff;
        const isJoinerOrMark =
          code === 0x200d ||
          prevCode === 0x200d ||
          code === 0x3099 ||
          code === 0x309a ||
          (code >= 0x0300 && code <= 0x036f) ||
          (code >= 0xfe00 && code <= 0xfe0f);
        if (!isLowSurrogate && !isJoinerOrMark && !(isRegionalIndicatorStart && prevWasRegionalIndicator)) {
          break;
        }
        end += 1;
      }
      for (const seg of SHARED_GRAPHEME_SEGMENTER.segment(str.slice(pos, end))) {
        out.push(seg.segment);
      }
      pos = end;
    }
    return out;
  }
  return Array.from(str);
}

/**
 * pixiv 等の主要小説投稿サイト記法を標準記法へ変換する。
 * - `[newpage]` → `===`（改頁）
 * - `[chapter:見出し]` → `＃見出し`
 */
export function normalizePlatformMarkup(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/^[ \t]*\[newpage\][ \t]*$/gim, "===")
    .replace(/^[ \t]*\[chapter:([^\]]+)\][ \t]*$/gim, (_, title: string) => `＃${title.trim()}`);
}

/**
 * 小説原稿の組版アシスト整形（URL 保護付き）。
 * - 三点リーダーの偶数化（`...` / `。。。` / `・・・` → `……`）
 * - ダッシュの偶数化（`--` → `——`）
 * - 単独の半角 `!` / `?` の全角化と直後の全角空白挿入（閉じ括弧・行末を除く）
 * - 会話文・記号始まりを除いた段落先頭の自動字下げ（任意）
 */
export function applyTypographyAssist(raw: string, autoIndent = true): string {
  const lines = normalizePlatformMarkup(raw).split("\n");
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];

    if (/^={3,}$/.test(line.trim()) || /^[#＃]{1,2}/.test(line.trim())) {
      out.push(line.trim());
      continue;
    }

    const urls: string[] = [];
    const protectedLine = line.replace(/https?:\/\/[^\s　「」『』（）()【】<>]+/g, (u) => {
      const idx = urls.length;
      urls.push(u);
      return `\uE000URL${idx}\uE001`;
    });

    line = protectedLine
      .replace(/\.{3,}/g, "……")
      .replace(/。{2,}/g, "……")
      .replace(/・{3,}/g, "……")
      .replace(/…+/g, (m) => (m.length % 2 === 1 ? m + "…" : m))
      .replace(/--+/g, "——")
      .replace(/[―—]+/g, (m) => (m.length % 2 === 1 ? "——".repeat(Math.ceil(m.length / 2)) : "—".repeat(m.length)))
      .replace(/(?<![!?！？])!(?![!?！？])/g, "！")
      .replace(/(?<![!?！？])\?(?![!?！？])/g, "？")
      .replace(/([！？!?])(?![！？!?」』）\s　]|$)/g, "$1　");

    if (urls.length > 0) {
      line = line.replace(/\uE000URL(\d+)\uE001/g, (_, idxStr) => urls[Number(idxStr)] ?? "");
    }

    const trimmed = line.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== "") {
        out.push("");
      }
      continue;
    }

    if (autoIndent) {
      const first = trimmed[0];
      const skipIndent = SKIP_INDENT_CHARS.has(first);
      if (!skipIndent && !line.startsWith("　")) {
        line = "　" + trimmed;
      } else if (skipIndent) {
        line = trimmed;
      }
    }

    out.push(line);
  }

  return out.join("\n");
}

/**
 * 段落先頭の自動字下げのみを適用する（会話文・見出し・改頁を除く）。
 */
export function applyAutoIndentOnly(raw: string): string {
  return normalizePlatformMarkup(raw)
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || /^={3,}$/.test(trimmed) || /^[#＃]{1,2}/.test(trimmed)) return line;
      const first = trimmed[0];
      const skipIndent = SKIP_INDENT_CHARS.has(first);
      if (!skipIndent && !line.startsWith("　")) return "　" + trimmed;
      return line;
    })
    .join("\n");
}

/**
 * 厳密な線形時間 O(N) で青空文庫ルビ（明示・省略）と脚注（[^1]）の区間を抽出する。
 * - 未閉鎖 `《` の大量連続や未閉鎖 `[^` の大量連続でも O(N^2) に退化しない
 * - 明示ルビ `｜前[^1]後《まえあと》` のように親文字内に `[^1]` を含む場合は明示ルビを優先する
 */
export function scanInlineMarkupSpans(str: string): InlineMarkupSpan[] {
  const spans: InlineMarkupSpan[] = [];
  if (!str.includes("《") && !str.includes("[^")) return spans;

  let pos = 0;
  let nextOpen = str.indexOf("《");
  let nextClose = nextOpen !== -1 ? str.indexOf("》", nextOpen + 1) : -1;
  if (nextClose === -1) nextOpen = -1;
  let nextFn = str.indexOf("[^");

  let checkedOpen = -1;
  let cachedOpenForPipe = -1;
  let cachedPipeStart = -1;
  let cachedPipeMinPos = -1;

  const findExplicitPipeForOpen = (idxOpen: number, minPos: number): number => {
    if (cachedOpenForPipe === idxOpen && minPos >= cachedPipeMinPos) {
      return cachedPipeStart >= minPos ? cachedPipeStart : -1;
    }
    let pipeIdx = -1;
    for (let k = idxOpen - 1; k >= minPos; k--) {
      const ch = str[k];
      if (ch === "\n" || ch === "《" || ch === "》") break;
      if (ch === "｜" || ch === "|") {
        if (k < idxOpen - 1) pipeIdx = k;
        break;
      }
    }
    cachedOpenForPipe = idxOpen;
    cachedPipeMinPos = minPos;
    cachedPipeStart = pipeIdx;
    return pipeIdx;
  };

  while (pos < str.length) {
    if (nextOpen !== -1 && nextOpen < pos) {
      nextOpen = str.indexOf("《", pos);
      if (nextOpen !== -1 && nextClose <= nextOpen) {
        nextClose = str.indexOf("》", nextOpen + 1);
      }
      if (nextClose === -1) nextOpen = -1;
    }
    if (nextFn !== -1 && nextFn < pos) {
      nextFn = str.indexOf("[^", pos);
    }

    if (nextOpen === -1 && nextFn === -1) break;

    if (nextOpen !== -1 && checkedOpen !== nextOpen) {
      checkedOpen = nextOpen;
      const innerOpen = str.indexOf("《", nextOpen + 1);
      if (innerOpen !== -1 && innerOpen < nextClose) {
        nextOpen = innerOpen;
        continue;
      }
    }

    let useFootnote = nextFn !== -1 && (nextOpen === -1 || nextFn < nextOpen);
    if (useFootnote && nextOpen !== -1) {
      const explicitPipe = findExplicitPipeForOpen(nextOpen, pos);
      if (explicitPipe !== -1 && explicitPipe < nextFn) {
        useFootnote = false;
      }
    }

    if (useFootnote) {
      const idxFn = nextFn;
      const maxSearch = Math.min(str.length - 1, idxFn + 8);
      let idxFnClose = -1;
      for (let k = idxFn + 2; k <= maxSearch; k++) {
        const ch = str[k];
        if (ch === "\n") break;
        if (ch === "]") {
          idxFnClose = k;
          break;
        }
      }
      if (idxFnClose !== -1 && idxFnClose - (idxFn + 2) >= 1) {
        const fnBody = str.slice(idxFn + 2, idxFnClose).trim();
        if (fnBody.length >= 1) {
          spans.push({ kind: "footnote", start: idxFn, end: idxFnClose + 1, body: fnBody });
          pos = idxFnClose + 1;
          continue;
        }
      }
      pos = idxFn + 2;
      continue;
    }

    const idxOpen = nextOpen;
    const idxClose = nextClose;
    if (idxClose - idxOpen - 1 <= 0) {
      pos = idxOpen + 1;
      continue;
    }

    const pipeIdx = findExplicitPipeForOpen(idxOpen, pos);
    let matchStart = -1;
    let baseStart = -1;
    if (pipeIdx !== -1) {
      matchStart = pipeIdx;
      baseStart = pipeIdx + 1;
    } else {
      let k = idxOpen - 1;
      while (k >= pos) {
        let step = 1;
        let ch = str[k];
        const code = str.charCodeAt(k);
        if (code >= 0xdc00 && code <= 0xdfff && k - 1 >= pos) {
          const prev = str.charCodeAt(k - 1);
          if (prev >= 0xd800 && prev <= 0xdbff) {
            ch = str.slice(k - 1, k + 1);
            step = 2;
          }
        }
        if (!isKanjiBaseChar(ch)) break;
        k -= step;
      }
      if (k + 1 < idxOpen) {
        matchStart = k + 1;
        baseStart = k + 1;
      }
    }

    if (matchStart === -1 || baseStart >= idxOpen) {
      pos = idxOpen + 1;
      continue;
    }

    const ruby = str.slice(idxOpen + 1, idxClose);
    if (ruby.includes("\n")) {
      pos = idxOpen + 1;
      continue;
    }

    spans.push({
      kind: "ruby",
      start: matchStart,
      end: idxClose + 1,
      baseStart,
      base: str.slice(baseStart, idxOpen),
      ruby,
    });
    pos = idxClose + 1;
  }

  return spans;
}

/**
 * 1段落を縦書き描画・折り返し用の GlyphToken 列に変換する。
 * - NFC 正規化（NFD 結合濁点の統合）
 * - pixiv ルビ `[[rb:親文字>ルビ]]`・カクヨム傍点 `《《強調》》` の正規化
 * - 青空文庫ルビ・傍点・脚注 `[^1]` の線形時間パース
 * - 縦中横（ちょうど2桁の数字および `!?` / `?!` / `!!` / `??` のペア）
 */
export function tokenizeParagraph(line: string, tatechuyoko = true): GlyphToken[] {
  const tokens: GlyphToken[] = [];
  let normalized = line.normalize("NFC");

  if (normalized.includes("[[rb:")) {
    normalized = normalized.replace(
      /\[\[rb:([^>]+?)>([^\]]+?)\]\]/g,
      (_, base: string, rb: string) => `｜${base.trim()}《${rb.trim()}》`
    );
  }
  if (normalized.includes("《《") && normalized.includes("》》")) {
    normalized = normalized.replace(/《《([^《》\n]+)》》/g, (_, body: string) => `｜${body}《圏》`);
  }

  const pushPlain = (str: string) => {
    const chars = splitGraphemes(str);
    let i = 0;
    while (i < chars.length) {
      if (tatechuyoko && isDigitChar(chars[i])) {
        let j = i;
        while (j < chars.length && isDigitChar(chars[j])) j++;
        const len = j - i;
        if (len === 2) {
          tokens.push({ text: toHalfDigit(chars[i]) + toHalfDigit(chars[i + 1]), isTcy: true });
        } else {
          for (let k = i; k < j; k++) {
            tokens.push({ text: chars[k] });
          }
        }
        i = j;
        continue;
      }
      if (tatechuyoko && i + 1 < chars.length) {
        const pair = chars[i] + chars[i + 1];
        if (
          pair === "!?" ||
          pair === "?!" ||
          pair === "!!" ||
          pair === "??" ||
          pair === "！？" ||
          pair === "？！" ||
          pair === "！！" ||
          pair === "？？"
        ) {
          const normalizedPair = pair.replace(/！/g, "!").replace(/？/g, "?");
          tokens.push({ text: normalizedPair, isTcy: true });
          i += 2;
          continue;
        }
      }
      tokens.push({ text: chars[i] });
      i++;
    }
  };

  if (!normalized.includes("《") && !normalized.includes("[^")) {
    pushPlain(normalized);
    return tokens;
  }

  let pos = 0;
  for (const span of scanInlineMarkupSpans(normalized)) {
    if (span.start > pos) {
      pushPlain(normalized.slice(pos, span.start));
    }
    if (span.kind === "footnote") {
      tokens.push({ text: "", footnote: span.body });
    } else {
      const isKenten = span.ruby === "圏" || span.ruby === "・" || span.ruby === "﹅";
      if (isKenten) {
        for (const ch of splitGraphemes(span.base)) {
          tokens.push({ text: ch, kenten: true });
        }
      } else {
        const chars = splitGraphemes(span.base);
        const rubyChars = splitGraphemes(span.ruby);
        const per = rubyChars.length / chars.length;
        chars.forEach((ch, idx) => {
          const start = Math.round(idx * per);
          const end = Math.round((idx + 1) * per);
          const slice = rubyChars.slice(start, end).join("");
          tokens.push({ text: ch, ruby: slice || undefined });
        });
      }
    }
    pos = span.end;
  }
  if (pos < normalized.length) {
    pushPlain(normalized.slice(pos));
  }

  return tokens;
}
