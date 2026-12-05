/** Target and details of an API-key audit event: name and visible prefix — never key material. */
export function apiKeyAuditFields(key: {
	id: string;
	name: string;
	prefix: string;
}) {
	return {
		targetId: key.id,
		targetLabel: key.name,
		details: { name: key.name, prefix: key.prefix },
	};
}
