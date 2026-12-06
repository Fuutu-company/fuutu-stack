import { keepReviewLabel } from "@fuutu/utils/review-label";

// Dev only: keeps the `[id label]` prefix of `pnpm dev:session review` tabs
// across full reloads, in any browser (see @fuutu/utils/review-label).
if (process.env.NODE_ENV === "development") keepReviewLabel();
