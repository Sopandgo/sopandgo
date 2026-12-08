import type { GroupSigners } from '#lib/sdk/types.js';

/**
 * How many people will owe a signature on an SOP with these groups. The server
 * decides who can sign (`GET /api/groups/signers`); this only adds them up the
 * way `group.Duties.Owes` does: no groups means every reader, otherwise each
 * member of any chosen group once.
 */
export function owedCount(groupIds: string[], signers: GroupSigners): number {
    if (groupIds.length === 0) return signers.all_readers;
    return new Set(groupIds.flatMap((id) => signers.groups[id] ?? [])).size;
}
