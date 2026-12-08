import type { Client } from './client';
import { SdkHttpError, sdkHttpErrorFromResponse } from './httpError';
import type { Group, GroupMember, GroupRef, GroupSOP, GroupSigners } from './types';

/**
 * Refused delete: SOPs in use still have the group. `sops` lists them.
 */
export class GroupInUseError extends Error {
    override readonly name = 'GroupInUseError';
    readonly sops: GroupSOP[];

    constructor(sops: GroupSOP[]) {
        super('GROUP_IN_USE');
        this.sops = sops;
    }
}

/**
 * Groups decide who owes a reader signature (backend/internal/group).
 * Admins manage groups and members; approvers and admins set an SOP's groups.
 */
export const groups = (client: Client) => ({
    /** Every group with member and SOP counts. Any signed-in user. */
    list: async (): Promise<Group[]> => {
        const res = await client.fetch('/groups');
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
        return await res.json();
    },

    /** Approvers and admins: who can sign, overall and per group, to preview who an SOP's groups reach. */
    signers: async (): Promise<GroupSigners> => {
        const res = await client.fetch('/groups/signers');
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
        return await res.json();
    },

    /** The signed-in user's groups. */
    mine: async (): Promise<GroupRef[]> => {
        const res = await client.fetch('/auth/me/groups');
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
        return await res.json();
    },

    /** Admin. 409 `group_name_taken` when another group has the name, ignoring case. */
    create: async (name: string, description: string): Promise<Group> => {
        const res = await client.fetch('/groups', { method: 'POST', body: { name, description } });
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
        return await res.json();
    },

    /** Admin: rename or change the description. */
    update: async (groupId: string, name: string, description: string): Promise<Group> => {
        const res = await client.fetch(`/groups/${groupId}`, { method: 'PATCH', body: { name, description } });
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
        return await res.json();
    },

    /** Admin. Throws GroupInUseError while an SOP in use has the group. */
    remove: async (groupId: string): Promise<void> => {
        const res = await client.fetch(`/groups/${groupId}`, { method: 'DELETE' });
        if (res.status === 409) {
            const err = await sdkHttpErrorFromResponse(res);
            const body = parseInUse(err);
            if (body) throw new GroupInUseError(body);
            throw err;
        }
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
    },

    /** Admin. */
    members: async (groupId: string): Promise<GroupMember[]> => {
        const res = await client.fetch(`/groups/${groupId}/members`);
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
        return await res.json();
    },

    /** Admin: the SOPs that have the group. */
    sops: async (groupId: string): Promise<GroupSOP[]> => {
        const res = await client.fetch(`/groups/${groupId}/sops`);
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
        return await res.json();
    },

    /** Admin. Adding someone already in the group does nothing. */
    addMember: async (groupId: string, userId: string): Promise<void> => {
        const res = await client.fetch(`/groups/${groupId}/members/${userId}`, { method: 'PUT' });
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
    },

    /** Admin. Signatures the person gave stay. */
    removeMember: async (groupId: string, userId: string): Promise<void> => {
        const res = await client.fetch(`/groups/${groupId}/members/${userId}`, { method: 'DELETE' });
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
    },

    /**
     * Approver or admin: replace an SOP's groups. An empty list puts it back
     * on every reader. Returns the SOP's groups after the change.
     */
    setForSOP: async (sopId: string, groupIds: string[]): Promise<GroupRef[]> => {
        const res = await client.fetch(`/sops/${sopId}/groups`, { method: 'PUT', body: { group_ids: groupIds } });
        if (!res.ok) throw await sdkHttpErrorFromResponse(res);
        return (await res.json()).groups;
    }
});

function parseInUse(err: SdkHttpError): GroupSOP[] | null {
    if (err.apiError !== 'group_in_use') return null;
    try {
        return (JSON.parse(err.rawBody) as { sops?: GroupSOP[] }).sops ?? [];
    } catch {
        return [];
    }
}
