import type { UserSignatureStatus } from '#lib/sdk/types.js';

/**
 * Sorts a user's signature status for the dashboard and profile. Only SOPs the
 * user owes a signature on (`required`) count as action required or not
 * started; the server decides that from the SOP's groups. Any SOP whose latest
 * version they signed is up to date. The rest they may sign voluntarily.
 */
export function partitionSignatureStatus(status: UserSignatureStatus[]) {
	const actionRequired: UserSignatureStatus[] = [];
	const notStarted: UserSignatureStatus[] = [];
	const upToDate: UserSignatureStatus[] = [];
	const optional: UserSignatureStatus[] = [];

	for (const s of status) {
		if (s.has_signed_latest) upToDate.push(s);
		else if (!s.required) optional.push(s);
		else if (s.signed_older_version) actionRequired.push(s);
		else notStarted.push(s);
	}

	return { actionRequired, notStarted, upToDate, optional };
}

/** How many SOPs the user owes a signature on and has not signed the latest version of. */
export function pendingSignatureCount(status: UserSignatureStatus[]) {
	const { actionRequired, notStarted } = partitionSignatureStatus(status);
	return actionRequired.length + notStarted.length;
}
