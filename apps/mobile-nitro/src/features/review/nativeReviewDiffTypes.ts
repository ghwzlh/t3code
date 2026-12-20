import type { NativeReviewDiffStyle as BaseStyle } from "@t3tools/client-runtime/mobile/native-review-diff";

export interface NativeReviewDiffStyle extends BaseStyle {
  readonly emptyStateFontSize?: number;
  readonly emptyStateFontWeight?: string;
}

export type {
  NativeReviewDiffFile,
  NativeReviewDiffSource,
  NativeReviewDiffRow,
  NativeReviewDiffTheme,
  NativeReviewDiffToken,
  NativeReviewDiffWordDiffRange,
} from "@t3tools/client-runtime/mobile/native-review-diff";
