import {
  indexHighlightedCode,
  type TokenizedCode,
} from "@t3tools/client-runtime/mobile/highlights";
import { T3Highlights } from "app-t3highlights";

import { highlightLanguageId } from "./highlightLanguage.ts";
import { HIGHLIGHTS_THEME_STYLES } from "./highlights.generated.ts";

export type {
  HighlightScheme,
  HighlightedToken,
  TokenizedCode,
} from "@t3tools/client-runtime/mobile/highlights";

// @pierre/highlights compiled to native code (Modules/T3Highlights) on iOS and Android.
let nativeHighlights: T3Highlights | null | undefined;
function highlighter(): T3Highlights | null {
  if (nativeHighlights === undefined) {
    try {
      nativeHighlights = new T3Highlights();
    } catch {
      nativeHighlights = null;
    }
  }
  return nativeHighlights;
}

export function tokenizeCode(code: string, language: string): TokenizedCode {
  const id = highlightLanguageId(language);
  const buffer = id === 0 ? null : (highlighter()?.tokenize(code, id) ?? null);
  return indexHighlightedCode(code, buffer, HIGHLIGHTS_THEME_STYLES);
}
