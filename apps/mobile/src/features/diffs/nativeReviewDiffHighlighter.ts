import { createNativeReviewDiffHighlighter } from "@t3tools/client-runtime/mobile/native-review-diff";
import { tokenizeCode } from "../../lib/highlights";
import { diffHighlightTraceId, traceDiffHighlight } from "./nativeReviewDiffTrace";

export type {
  HighlightNativeReviewDiffVisibleRowsInput,
  NativeReviewDiffHighlightChunk,
} from "@t3tools/client-runtime/mobile/native-review-diff";
export const highlightNativeReviewDiffVisibleRows = createNativeReviewDiffHighlighter(
  tokenizeCode,
  { id: diffHighlightTraceId, log: traceDiffHighlight },
);
