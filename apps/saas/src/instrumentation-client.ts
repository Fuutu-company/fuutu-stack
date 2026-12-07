import { keepReviewLabel } from "@fuutu/utils/review-label";

// Dev only: keeps the review-tab label prefix across reloads.
if (process.env.NODE_ENV === "development") keepReviewLabel();
