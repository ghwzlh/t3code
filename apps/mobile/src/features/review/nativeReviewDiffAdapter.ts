import {
  createNativeReviewDiffAdapter,
  NATIVE_REVIEW_DIFF_CONTENT_WIDTH,
  opaqueNativeHexColor,
} from "@t3tools/client-runtime/mobile/native-review-adapter";
import type { NativeReviewDiffTheme } from "../diffs/nativeReviewDiffSurface";
import type { ResolvedMobileCodeSurface } from "../../lib/appearancePreferences";
import { resolveHighlightLanguage } from "../../lib/highlightLanguage";
import { type MobileThemeId, type MobileThemeVariables } from "../../lib/mobileTheme";
import { getMobileTerminalTheme, type TerminalAppearanceScheme } from "../terminal/terminalTheme";

export {
  buildNativeReviewSnippetRows,
  buildReviewCommentPatch,
  reviewCommentDiffText,
  NATIVE_REVIEW_DIFF_CONTENT_WIDTH,
  type NativeReviewDiffData,
  type NativeReviewDiffCommentTarget,
  type BuildNativeReviewDiffDataInput,
} from "@t3tools/client-runtime/mobile/native-review-adapter";

export const { buildNativeReviewDiffData, getCachedNativeReviewDiffData } =
  createNativeReviewDiffAdapter(resolveHighlightLanguage);

export function createNativeReviewDiffStyle(
  codeSurface: ResolvedMobileCodeSurface,
  wordWrap: boolean,
  fonts: { readonly code: string; readonly ui: string; readonly uiBold: string },
) {
  return {
    wordWrap,
    codeFontFamily: fonts.code,
    uiFontFamily: fonts.ui,
    uiBoldFontFamily: fonts.uiBold,
    rowHeight: codeSurface.rowHeight,
    contentWidth: NATIVE_REVIEW_DIFF_CONTENT_WIDTH,
    changeBarWidth: 4,
    gutterWidth: codeSurface.gutterWidth,
    codePadding: codeSurface.codePadding,
    textVerticalInset: codeSurface.textVerticalInset,
    fileHeaderHeight: 56,
    fileHeaderHorizontalMargin: 8,
    fileHeaderVerticalMargin: 6,
    fileHeaderCornerRadius: 10,
    fileHeaderHorizontalPadding: 10,
    fileHeaderPathRightPadding: 118,
    fileHeaderCountColumnWidth: 38,
    fileHeaderCountGap: 5,
    codeFontSize: codeSurface.fontSize,
    codeFontWeight: "regular",
    lineNumberFontSize: codeSurface.lineNumberFontSize,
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
  } as const;
}

export function createNativeReviewDiffTheme(
  scheme: TerminalAppearanceScheme,
  themeId: MobileThemeId,
  appTheme: MobileThemeVariables,
): NativeReviewDiffTheme {
  const terminalTheme = getMobileTerminalTheme(themeId, scheme);
  const [, terminalRed] = terminalTheme.palette;
  // Swift and Android disagree on alpha-byte order; flatten to shared opaque #RRGGBB.
  const screen = opaqueNativeHexColor(
    appTheme["--color-screen"],
    scheme === "dark" ? "#000000" : "#ffffff",
  );
  const background = opaqueNativeHexColor(appTheme["--color-md-code-bg"], screen);
  const nativeColor = (color: string) => opaqueNativeHexColor(color, background);

  const dark = scheme === "dark";
  return {
    background,
    text: nativeColor(appTheme["--color-md-code-text"]),
    mutedText: nativeColor(appTheme["--color-foreground-muted"]),
    headerBackground: background,
    border: nativeColor(appTheme["--color-border"]),
    hunkBackground: nativeColor(appTheme["--color-subtle-strong"]),
    hunkText: nativeColor(appTheme["--color-foreground"]),
    addBackground: dark ? "#0d2f28" : "#e5f8f5",
    deleteBackground: dark ? "#391415" : "#ffe6e7",
    addBar: "#00cab1",
    deleteBar: terminalRed ?? "#ff2e3f",
    addText: dark ? "#5ECC71" : "#199F43",
    deleteText: dark ? "#FF6762" : "#D52C36",
    warningText: nativeColor(appTheme["--color-warning-foreground"]),
    warningBackground: nativeColor(appTheme["--color-warning"]),
  };
}
