# bunkomaker-core

ブラウザ完結の縦書き組版ツール「[文庫メーカー（Bunko Maker）](https://bunkomaker.com/)」で使用している、外部依存ゼロの TypeScript 組版コアロジック集です。

青空文庫ルビ・カクヨム傍点・pixiv記法・脚注の線形時間 O(N) パーサ、余白に応じた安全なぶら下げ上限付き禁則処理、縦中横トークン化、原稿文字数・頁数見積もりなど、日本語の縦書き組版で境界条件のバグが出やすい処理を DOM / Canvas 非依存の純粋関数として切り出しています。

> Zero-dependency TypeScript core engine for Japanese vertical typesetting: O(N) Aozora Bunko ruby/kenten/footnote parser, kinsoku line-breaking with safe overhang control, tatechuyoko tokenization, and manuscript pagination metrics.

## モジュール一覧とオンラインデモ

| ファイル | 主な機能 | オンラインデモ |
| :--- | :--- | :--- |
| [`src/markup.ts`](./src/markup.ts) | 青空文庫ルビ・カクヨム傍点・pixivルビ・脚注の線形時間 O(N) スキャナ、書記素安全分割（結合濁点・国旗・サロゲートペア対応）、縦中横（2桁数字 / `!?`）、三点リーダー・ダッシュ整形 | [文庫メーカー（縦書き組版）](https://bunkomaker.com/) |
| [`src/layout.ts`](./src/layout.ts) | 行頭禁則（安全なぶら下げ上限計算＋追い出し）・行末禁則、縦書き回転文字・右上句読点・小書き仮名の文字集合、段落の折り返しエンジン | [新書二段組メーカー](https://bunkomaker.com/shinsho/) |
| [`src/metrics.ts`](./src/metrics.ts) | 文庫・折本・新書二段組のグリッド制約サニタイズ、ルビ・記法除去後の実質文字数・400字詰め原稿用紙枚数・概算ページ数算出 | [原稿用紙メーカー](https://bunkomaker.com/genko/) |
| [`src/index.ts`](./src/index.ts) | 上記3モジュールの一括エクスポートと、改頁（`===` / `[newpage]`）・見出し（`#` / `[chapter:...]`）・扉頁／奥付対応の純粋ページ分割関数 `paginateBunkoText` | [文庫メーカー（縦書き組版）](https://bunkomaker.com/) |

## 使い方

`src/markup.ts` / `src/layout.ts` / `src/metrics.ts` はそれぞれ単体で完結しており、外部パッケージに依存しないため、必要なファイルだけコピーして組み込めます。

```ts
import { scanInlineMarkupSpans, tokenizeParagraph } from "./src/markup.ts";

// 青空文庫ルビ・傍点・脚注を線形時間 O(N) で抽出（未閉鎖《や[^でも固まらない）
const spans = scanInlineMarkupSpans("｜青い空《ブルースカイ》と漢字《かんじ》[^1]");

// pixivルビ・カクヨム傍点・縦中横（2桁数字 / !?）を含めてトークン化
const tokens = tokenizeParagraph("[[rb:星>ほし]]と《《強調》》と12月！？", true);
```

```ts
import { calcSafeMaxOverhang, wrapParagraphTokens } from "./src/layout.ts";
import { tokenizeParagraph } from "./src/markup.ts";

// 余白と1文字送り幅から、枠外や二段組の下段へ突き抜けない安全なぶら下げ上限を算出
const maxOverhang = calcSafeMaxOverhang(144, 31, 24, 2);
const lines = wrapParagraphTokens(tokenizeParagraph("あいうえ。か", false), {
  maxCharsPerLine: 4,
  maxOverhang,
});
```

```ts
import { countManuscriptStats } from "./src/metrics.ts";

const stats = countManuscriptStats("｜夜空《よぞら》を見上げた[^1]。", 40, 16);
// { plainChars: 8, nonWhitespaceChars: 8, paragraphs: 1, genko400Sheets: 1, estimatedPages: 1 }
```

## テスト実行（Node.js 22+）

追加パッケージのインストールなしで、Node.js 標準のテストランナーからそのまま実行できます（未閉鎖 `《` × 32,000 などの境界ケースも含みます）。

```bash
npm test
```

## License

MIT
