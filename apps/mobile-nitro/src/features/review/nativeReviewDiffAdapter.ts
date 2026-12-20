import {
  createNativeReviewDiffAdapter,
  NATIVE_REVIEW_DIFF_CONTENT_WIDTH,
  opaqueNativeHexColor,
} from "@t3tools/client-runtime/mobile/native-review-adapter";
import type { NativeReviewDiffTheme } from "./nativeReviewDiffTypes.ts";
import type { Theme } from "../../ui/theme.ts";
import { m } from "../../i18n/messages.ts";
import { resolveHighlightLanguage } from "../../lib/highlightLanguage.ts";
import {
  DEFAULT_CODE_FONT_SIZE,
  resolveCodeSurfaceMetrics,
} from "../../state/preferences.logic.ts";

export {
  buildNativeReviewSnippetRows,
  buildReviewCommentPatch,
  reviewCommentDiffText,
  NATIVE_REVIEW_DIFF_CONTENT_WIDTH,
  type NativeReviewDiffData,
  type NativeReviewDiffCommentTarget,
  type BuildNativeReviewDiffDataInput,
  type ReviewInlineComment,
} from "@t3tools/client-runtime/mobile/native-review-adapter";

export const { buildNativeReviewDiffData, getCachedNativeReviewDiffData } =
  createNativeReviewDiffAdapter(resolveHighlightLanguage, m);

export interface NativeReviewDiffTypography {
  readonly codeFontSize: number;
  readonly codeFontFamily: string;
  readonly uiFontFamily: string;
  readonly uiBoldFontFamily: string;
}

// apps/mobile's code surface, scaled by the user's code font size and font family preferences.
export function createNativeReviewDiffStyle(
  wordWrap: boolean,
  typography?: NativeReviewDiffTypography,
) {
  const metrics = resolveCodeSurfaceMetrics(typography?.codeFontSize ?? DEFAULT_CODE_FONT_SIZE);
  const codeFontFamily =
    typography?.codeFontFamily === "ui-monospace"
      ? "Menlo"
      : (typography?.codeFontFamily ?? "Menlo");
  return {
    wordWrap,
    codeFontFamily,
    uiFontFamily: typography?.uiFontFamily ?? "System",
    uiBoldFontFamily: typography?.uiBoldFontFamily ?? "System",
    rowHeight: metrics.rowHeight,
    contentWidth: NATIVE_REVIEW_DIFF_CONTENT_WIDTH,
    changeBarWidth: 4,
    gutterWidth: 40,
    codePadding: 10,
    textVerticalInset: 2,
    fileHeaderHeight: 56,
    fileHeaderHorizontalMargin: 8,
    fileHeaderVerticalMargin: 6,
    fileHeaderCornerRadius: 10,
    fileHeaderHorizontalPadding: 10,
    fileHeaderPathRightPadding: 118,
    fileHeaderCountColumnWidth: 38,
    fileHeaderCountGap: 5,
    codeFontSize: metrics.fontSize,
    codeFontWeight: "regular",
    lineNumberFontSize: metrics.lineNumberFontSize,
    lineNumberFontWeight: "regular",
    hunkFontSize: 11,
    hunkFontWeight: "medium",
    fileHeaderFontSize: 11,
    fileHeaderFontWeight: "semibold",
    fileHeaderMetaFontSize: 10,
    fileHeaderMetaFontWeight: "semibold",
    fileHeaderSubtextFontSize: 11,
    fileHeaderSubtextFontWeight: "medium",
    fileHeaderStatusFontSize: 9,
    fileHeaderStatusFontWeight: "bold",
    emptyStateFontSize: 12,
    emptyStateFontWeight: "medium",
  } as const;
}

export const NATIVE_REVIEW_DIFF_ROW_HEIGHT = 20;

/** apps/mobile's diff colors over the trial's theme; the add and delete tints are its own. */
export function createNativeReviewDiffTheme(theme: Theme, dark: boolean): NativeReviewDiffTheme {
  const screen = opaqueNativeHexColor(theme.screen, dark ? "#000000" : "#ffffff");
  const background = opaqueNativeHexColor(theme.codeBackground, screen);
  const nativeColor = (color: string) => opaqueNativeHexColor(color, background);
  return {
    background,
    text: nativeColor(theme.foreground),
    mutedText: nativeColor(theme.secondary),
    headerBackground: background,
    border: nativeColor(theme.border),
    hunkBackground: nativeColor(theme.subtle),
    hunkText: nativeColor(theme.foreground),
    addBackground: dark ? "#0d2f28" : "#e5f8f5",
    deleteBackground: dark ? "#391415" : "#ffe6e7",
    addBar: "#00cab1",
    deleteBar: "#ff2e3f",
    addText: dark ? "#5ECC71" : "#199F43",
    deleteText: dark ? "#FF6762" : "#D52C36",
    warningText: nativeColor(theme.warningForeground),
    warningBackground: nativeColor(theme.warningBackground),
  };
}
