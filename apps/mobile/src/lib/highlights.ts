import {
  indexHighlightedCode,
  type TokenizedCode,
  type HighlightScheme,
  type HighlightedToken,
} from "@t3tools/client-runtime/mobile/highlights";
import {
  embeddedScripts,
  withEmbeddedScripts,
  type SyntaxToken,
} from "@t3tools/client-runtime/work-log/embedded-scripts";
import type { T3Highlights } from "@t3tools/mobile-highlights-native";
import { NitroModules } from "react-native-nitro-modules";

import { highlightLanguageId } from "./highlightLanguage";
import { HIGHLIGHTS_THEME_STYLES } from "./highlights.generated";

export type {
  HighlightScheme,
  HighlightedToken,
  TokenizedCode,
} from "@t3tools/client-runtime/mobile/highlights";
export type HighlightedLines = ReadonlyArray<ReadonlyArray<HighlightedToken>>;

// @pierre/highlights compiled to native code (modules/t3-highlights). Missing
// from binaries built before it shipped, where code renders as plain text.
const nativeHighlights = NitroModules.hasHybridObject("T3Highlights")
  ? NitroModules.createHybridObject<T3Highlights>("T3Highlights")
  : undefined;

export function tokenizeCode(code: string, language: string): TokenizedCode {
  const id = highlightLanguageId(language);
  const buffer = id === 0 ? null : (nativeHighlights?.tokenize(code, id) ?? null);
  return indexHighlightedCode(code, buffer, HIGHLIGHTS_THEME_STYLES);
}

/** Shell commands also color the scripts they embed, such as heredocs and `python -c`. */
export function highlightCommand(
  code: string,
  language: "shellscript" | "powershell",
  scheme: HighlightScheme,
): HighlightedLines {
  const tokenize = (text: string, lang: string) => {
    // A missing grammar keeps the shell colors, as on web.
    if (highlightLanguageId(lang) === 0) throw new Error(`No grammar for ${lang}`);
    return withOffsets(text, highlightCode(text, lang, scheme));
  };
  const embedded = language === "shellscript" ? embeddedScripts(code) : [];
  return withEmbeddedScripts(code, tokenize(code, language), embedded, tokenize).map((line) =>
    line.map((token) => ({
      content: token.content,
      color: token.color ?? null,
      fontStyle: token.fontStyle ?? null,
    })),
  );
}

function withOffsets(code: string, lines: HighlightedLines): SyntaxToken[][] {
  const endings = code.match(/\r?\n/gu) ?? [];
  let offset = 0;
  return lines.map((line, index) => {
    const tokens = line.map((token) => {
      const start = offset;
      offset += token.content.length;
      return {
        content: token.content,
        offset: start,
        ...(token.color ? { color: token.color } : {}),
        ...(token.fontStyle ? { fontStyle: token.fontStyle } : {}),
      };
    });
    offset += endings[index]?.length ?? 0;
    return tokens;
  });
}

/** Pairs each token with its start in the lines joined by "\n", a stable React key. */
export function withTokenStarts(
  lines: HighlightedLines,
): ReadonlyArray<ReadonlyArray<{ readonly token: HighlightedToken; readonly start: number }>> {
  let offset = 0;
  return lines.map((line, index) => {
    if (index > 0) offset += 1;
    return line.map((token) => {
      const start = offset;
      offset += token.content.length;
      return { token, start };
    });
  });
}

/** LF and CRLF split lines; a trailing line break yields a final empty line. */
export function highlightCode(
  code: string,
  language: string,
  scheme: HighlightScheme,
): HighlightedLines {
  const source = tokenizeCode(code, language);
  return Array.from({ length: source.lineCount }, (_, index) =>
    source.highlightLine(index, scheme)!,
  );
}
