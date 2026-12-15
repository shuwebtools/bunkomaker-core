import test from "node:test";
import assert from "node:assert/strict";

import {
  splitGraphemes,
  normalizePlatformMarkup,
  applyTypographyAssist,
  applyAutoIndentOnly,
  scanInlineMarkupSpans,
  tokenizeParagraph,
} from "../src/markup.ts";
import {
  calcSafeMaxOverhang,
  calcBunkoSafeOverhang,
  wrapParagraphTokens,
} from "../src/layout.ts";
import {
  BUNKO_GRID_LIMITS,
  ORIHON_GRID_LIMITS,
  clampGridInt,
  sanitizeCustomGrid,
  sanitizeCustomGridTuple,
  countManuscriptStats,
} from "../src/metrics.ts";

test("scanInlineMarkupSpans: explicit ruby, kanji ruby, footnote, and explicit ruby precedence", () => {
  const spans = scanInlineMarkupSpans("｜青い空《ブルースカイ》と漢字《かんじ》[^1]");
  assert.equal(spans.length, 3);
  assert.deepEqual(spans[0], {
    kind: "ruby",
    start: 0,
    end: 12,
    baseStart: 1,
    base: "青い空",
    ruby: "ブルースカイ",
  });
  assert.deepEqual(spans[1], {
    kind: "ruby",
    start: 13,
    end: 20,
    baseStart: 13,
    base: "漢字",
    ruby: "かんじ",
  });
  assert.deepEqual(spans[2], {
    kind: "footnote",
    start: 20,
    end: 24,
    body: "1",
  });

  // Explicit ｜...《...》 wrapping [^1] must take precedence over inner footnote
  const nested = scanInlineMarkupSpans("｜前[^1]後《まえあと》");
  assert.equal(nested.length, 1);
  assert.equal(nested[0].kind, "ruby");
  if (nested[0].kind === "ruby") {
    assert.equal(nested[0].base, "前[^1]後");
    assert.equal(nested[0].ruby, "まえあと");
  }
});

test("scanInlineMarkupSpans & tokenizeParagraph: compatibility kanji (﨑), surrogate-pair kanji (𠮟/𠮷), and 々〆ヵヶ", () => {
  const spans = scanInlineMarkupSpans(
    "山﨑《やまさき》を𠮟《しか》る。あ𠮷田《よしだ》と人々《ひとびと》・一ヶ月《いっかげつ》・〆切《しめきり》"
  );
  const rubies = spans
    .filter((s): s is Extract<typeof s, { kind: "ruby" }> => s.kind === "ruby")
    .map((s) => [s.base, s.ruby]);
  assert.deepEqual(rubies, [
    ["山﨑", "やまさき"],
    ["𠮟", "しか"],
    ["𠮷田", "よしだ"],
    ["人々", "ひとびと"],
    ["一ヶ月", "いっかげつ"],
    ["〆切", "しめきり"],
  ]);

  // Non-Han astral characters must stop the backward scan and never become a kanji ruby base
  const emojiSpans = scanInlineMarkupSpans("😀山﨑《やまさき》と😀《えがお》");
  assert.equal(emojiSpans.length, 1);
  assert.equal(emojiSpans[0].kind, "ruby");
  if (emojiSpans[0].kind === "ruby") {
    assert.equal(emojiSpans[0].base, "山﨑");
    assert.equal(emojiSpans[0].ruby, "やまさき");
  }

  // End-to-end tokenization preserves surrogate-pair kanji as a single grapheme with ruby
  const toks = tokenizeParagraph("𠮟《しか》る", true);
  assert.deepEqual(
    toks.map((t) => ({ text: t.text, ruby: t.ruby })),
    [
      { text: "𠮟", ruby: "しか" },
      { text: "る", ruby: undefined },
    ]
  );
});

test("scanInlineMarkupSpans & tokenizeParagraph: O(N) performance on adversarial inputs", () => {
  const unclosedRuby = "《".repeat(32_000) + "》";
  const t0 = performance.now();
  const tokens1 = tokenizeParagraph(unclosedRuby, true);
  const dt1 = performance.now() - t0;
  assert.ok(tokens1.length > 0);
  assert.ok(dt1 < 500, `unclosed 《 took too long: ${dt1.toFixed(1)}ms`);

  const manyFootnotes = "[^1]".repeat(16_000) + "漢字《かんじ》";
  const t1 = performance.now();
  const spans2 = scanInlineMarkupSpans(manyFootnotes);
  const dt2 = performance.now() - t1;
  assert.equal(spans2.length, 16_001);
  assert.equal(spans2[16_000].kind, "ruby");
  assert.ok(dt2 < 500, `many footnotes + ruby took too long: ${dt2.toFixed(1)}ms`);

  const unclosedFn = "[^".repeat(16_000);
  const t2 = performance.now();
  const spans3 = scanInlineMarkupSpans(unclosedFn);
  const dt3 = performance.now() - t2;
  assert.equal(spans3.length, 0);
  assert.ok(dt3 < 500, `unclosed [^ took too long: ${dt3.toFixed(1)}ms`);
});

test("tokenizeParagraph: pixiv ruby, kakuyomu kenten, tatechuyoko, and NFD normalization", () => {
  const tokens = tokenizeParagraph("[[rb:星>ほし]]と《《強調》》と12月と2026年！？", true);
  assert.equal(tokens[0].text, "星");
  assert.equal(tokens[0].ruby, "ほし");

  const kentenTokens = tokens.filter((t) => t.kenten);
  assert.deepEqual(
    kentenTokens.map((t) => t.text),
    ["強", "調"]
  );

  // 12 -> tatechuyoko, 2026 -> 4 separate glyphs, ！？ -> normalized "!?" tatechuyoko
  assert.ok(tokens.some((t) => t.text === "12" && t.isTcy === true));
  assert.ok(!tokens.some((t) => t.text === "20" && t.isTcy === true));
  assert.ok(tokens.some((t) => t.text === "!?" && t.isTcy === true));

  // NFD combining dakuten normalizes to NFC
  const nfdTokens = tokenizeParagraph("か\u3099", false);
  assert.equal(nfdTokens.length, 1);
  assert.equal(nfdTokens[0].text, "が");
});

test("splitGraphemes: handles surrogate pairs and regional indicator flags across chunk boundaries", () => {
  const g1 = splitGraphemes("𠮷野家");
  assert.deepEqual(g1, ["𠮷", "野", "家"]);

  // Place a flag emoji right across the 2048-code-unit chunk boundary
  const longText = "あ".repeat(2047) + "🇯🇵" + "終";
  const g2 = splitGraphemes(longText);
  assert.equal(g2.length, 2049);
  assert.equal(g2[2047], "🇯🇵");
  assert.equal(g2[2048], "終");
});

test("normalizePlatformMarkup & applyTypographyAssist: preserves URLs and formats Japanese punctuation", () => {
  const raw = "[chapter:第一章]\n[newpage]\n「本当?!」\n彼は...走った!https://example.com/a...b?x=1";
  const normalized = normalizePlatformMarkup(raw);
  assert.ok(normalized.includes("＃第一章"));
  assert.ok(normalized.includes("==="));

  const assisted = applyTypographyAssist(raw, true);
  const lines = assisted.split("\n");
  assert.equal(lines[0], "＃第一章");
  assert.equal(lines[1], "===");
  assert.equal(lines[2], "「本当?!」"); // dialogue line: no auto indent
  assert.ok(lines[3].startsWith("　彼は……走った！　"));
  assert.ok(lines[3].includes("https://example.com/a...b?x=1"));

  const indentOnly = applyAutoIndentOnly("地の文\n「会話」\n＃見出し");
  assert.equal(indentOnly, "　地の文\n「会話」\n＃見出し");
});

test("calcSafeMaxOverhang & wrapParagraphTokens: kinsoku tail/head and safe overhang cap", () => {
  // Two-column narrow gutter (e.g. 10 chars/line, rowStep ~73px, gutter 60px) -> 0 overhang
  assert.equal(calcSafeMaxOverhang(60, 73, 24, 2), 0);
  // Generous bottom margin -> up to 2
  assert.equal(calcSafeMaxOverhang(180, 60, 24, 2), 2);
  assert.ok(calcBunkoSafeOverhang(38, "normal") >= 1);

  // Tail kinsoku: opening bracket 「 at end of line moves to next line
  const tailTokens = tokenizeParagraph("あいう「えお", false);
  const tailLines = wrapParagraphTokens(tailTokens, { maxCharsPerLine: 4, maxOverhang: 1 });
  assert.equal(tailLines[0].glyphs.map((g) => g.text).join(""), "あいう");
  assert.equal(tailLines[1].glyphs.map((g) => g.text).join(""), "「えお");

  // Head kinsoku with overhang=1: single 。 hangs onto line 1
  const hangTokens = tokenizeParagraph("あいうえ。か", false);
  const hangLines = wrapParagraphTokens(hangTokens, { maxCharsPerLine: 4, maxOverhang: 1 });
  assert.equal(hangLines[0].glyphs.map((g) => g.text).join(""), "あいうえ。");
  assert.equal(hangLines[1].glyphs.map((g) => g.text).join(""), "か");

  // Head kinsoku with overhang=0: pushes 1 char to next line so 。 never starts a line
  const pushLines = wrapParagraphTokens(hangTokens, { maxCharsPerLine: 4, maxOverhang: 0 });
  assert.equal(pushLines[0].glyphs.map((g) => g.text).join(""), "あいう");
  assert.equal(pushLines[1].glyphs.map((g) => g.text).join(""), "え。か");
});

test("metrics: grid sanitization and manuscript stats", () => {
  assert.equal(clampGridInt(100, 8, 60, 38), 60);
  assert.equal(clampGridInt(NaN, 8, 60, 38), 38);
  assert.deepEqual(sanitizeCustomGrid({ charsPerLine: 99, linesPerPage: 2 }, BUNKO_GRID_LIMITS), {
    charsPerLine: 60,
    linesPerPage: 4,
  });
  assert.deepEqual(sanitizeCustomGridTuple([20, 12], ORIHON_GRID_LIMITS), {
    charsPerLine: 20,
    linesPerPage: 12,
  });
  assert.equal(sanitizeCustomGridTuple([20], ORIHON_GRID_LIMITS), null);

  const stats = countManuscriptStats(
    "＃序章\n｜夜空《よぞら》を見上げた[^1]。\n===\n《《静寂》》が広がる。",
    40,
    16
  );
  // 序章(2) + 夜空を見上げた。(8) + 静寂が広がる。(7) = 17
  assert.equal(stats.plainChars, 17);
  assert.equal(stats.nonWhitespaceChars, 17);
  assert.equal(stats.paragraphs, 3);
  assert.equal(stats.genko400Sheets, 1);
  assert.equal(stats.estimatedPages, 1);
});

test("scanInlineMarkupSpans stays O(N) for many footnotes followed by long ruby", () => {
  const input = "[^1]".repeat(16000) + "漢《" + "あ".repeat(16000) + "》";
  const t0 = performance.now();
  const spans = scanInlineMarkupSpans(input);
  const elapsed = performance.now() - t0;
  assert.equal(spans.length, 16001);
  const last = spans[spans.length - 1];
  assert.equal(last.kind, "ruby");
  if (last.kind === "ruby") {
    assert.equal(last.base, "漢");
    assert.equal(last.ruby.length, 16000);
  }
  assert.ok(elapsed < 200, `expected linear-time scan (<200ms), got ${elapsed.toFixed(2)}ms`);
});
