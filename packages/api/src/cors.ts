import { API_KEY_HEADER } from "./context";

/** Must cover every header the API authenticates with. */
export const CORS_ALLOW_HEADERS = [
	"Content-Type",
	"Authorization",
	API_KEY_HEADER,
];
