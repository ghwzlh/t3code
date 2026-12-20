import * as review from "@t3tools/client-runtime/mobile/review-model";
import { m } from "../../i18n/messages.ts";

export * from "@t3tools/client-runtime/mobile/review-model";

export const getReviewFilePreviewState: typeof review.getReviewFilePreviewState = (file, resolve) =>
  review.getReviewFilePreviewState(file, resolve ?? m);

export const buildReviewSectionItems: typeof review.buildReviewSectionItems = (input) =>
  review.buildReviewSectionItems({ ...input, resolve: input.resolve ?? m });

export const buildReviewParsedDiff: typeof review.buildReviewParsedDiff = (diff, scope, resolve) =>
  review.buildReviewParsedDiff(diff, scope, resolve ?? m);

export const applyReviewDiffMetadata: typeof review.applyReviewDiffMetadata = (
  diff,
  section,
  resolve,
) => review.applyReviewDiffMetadata(diff, section, resolve ?? m);
