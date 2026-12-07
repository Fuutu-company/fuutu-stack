/**
 * Modes the Kit can be running in, derived from the configured license key.
 *
 *   - `"oss"`         — no license key configured. Free use under the
 *                       Eligibility Thresholds in LICENSE.md §3.
 *   - `"pro"`         — a paid **Fuutu Pro** key. Grants access to
 *                       both Fuutu agent surfaces:
 *                         * MCP for editors at
 *                           `app.fuutustack.com/api/mcp`,
 *                         * Better-Auth Agent-Auth for custom agents at
 *                           `app.fuutustack.com/.well-known/agent-configuration`.
 *                       Also grants the versioning API. Does **not** lift the
 *                       Eligibility Thresholds for the commercial-use
 *                       grant. See LICENSE.md §4a. Current price at
 *                       https://fuutustack.com/pricing.
 *   - `"enterprise"`  — a Fuutu Enterprise License key validated by the
 *                       Fuutu license endpoint. Lifts the Eligibility
 *                       Thresholds and includes MCP access. See
 *                       LICENSE.md §4. Current price at
 *                       https://fuutustack.com/pricing.
 */
export type LicenseMode = "oss" | "pro" | "enterprise";

export type LicenseStatus = {
	/** Also `"oss"` when a configured key failed to validate (`valid: false`). */
	mode: LicenseMode;
	/** False means the check itself failed; see `reason`. */
	valid: boolean;
	/** ISO date of the last validator run. */
	checkedAt: string;
	/** One-way hash (or `"oss"`); safe to send, never the raw key. */
	licenseKeyHash: string;
	/** Set when `valid === false`. */
	reason?: string;
};

export type CheckLicenseOptions = {
	/** Never wire this to caller input: the raw license key is POSTed there. */
	endpoint?: string;
	licenseKey?: string;
	force?: boolean;
	/** Default 5 s. */
	timeoutMs?: number;
};
