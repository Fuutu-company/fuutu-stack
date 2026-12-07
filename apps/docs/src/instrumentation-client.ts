import { keepReviewLabel } from "@fuutu/utils/review-label";

// Dev only: keeps review-tab label prefixes across full reloads.
if (process.env.NODE_ENV === "development") keepReviewLabel();
