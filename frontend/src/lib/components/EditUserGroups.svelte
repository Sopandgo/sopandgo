<script lang="ts">
    import { enhance } from '$app/forms';
    import { UsersRoundIcon } from '@lucide/svelte';
    import type { AdminUser, Group } from '#lib/sdk/types.js';
    import * as m from '#lib/paraglide/messages.js';

    /*
     * A user's groups from Admin → Users. Opens in place; saving adds and
     * removes memberships, each audited like a change from the group's page.
     */
    let { user, groups = [] }: { user: AdminUser; groups?: Group[] } = $props();

    const uid = $props.id();
    let open = $state(false);
    let saving = $state(false);
    let current = $derived(new Set((user.groups ?? []).map((g) => g.id)));
</script>

{#if groups.length > 0}
    <div class="w-full md:w-auto">
        <button
            type="button"
            class="btn btn-sm btn-ghost w-full md:w-auto"
            aria-expanded={open}
            aria-controls={`${uid}-groups`}
            title={m.users_edit_groups_title({ name: user.display_name })}
            onclick={() => (open = !open)}
        >
            <UsersRoundIcon class="size-4" />
            {m.users_edit_groups()}
        </button>
        {#if open}
            <form
                id={`${uid}-groups`}
                method="POST"
                action="?/setUserGroups"
                class="mt-2 flex flex-col gap-2 rounded-box border border-base-300 p-3"
                use:enhance={() => {
                    saving = true;
                    return async ({ update, result }) => {
                        await update({ reset: false });
                        saving = false;
                        if (result.type === 'success') open = false;
                    };
                }}
            >
                <input type="hidden" name="user_id" value={user.id} />
                <fieldset class="flex flex-col gap-2">
                    <legend class="mb-1 text-sm font-medium">{m.users_edit_groups_title({ name: user.display_name })}</legend>
                    {#each groups as group (group.id)}
                        <label class="flex cursor-pointer items-center gap-2 text-sm">
                            <input
                                type="checkbox"
                                class="checkbox checkbox-sm"
                                name="group_id"
                                value={group.id}
                                checked={current.has(group.id)}
                            />
                            {group.name}
                        </label>
                    {/each}
                </fieldset>
                <div class="flex justify-end gap-2">
                    <button type="button" class="btn btn-sm btn-ghost" onclick={() => (open = false)}>{m.common_cancel()}</button>
                    <button class="btn btn-sm" disabled={saving}>
                        {#if saving}<span class="loading loading-spinner loading-xs"></span>{/if}
                        {m.users_groups_save()}
                    </button>
                </div>
            </form>
        {/if}
    </div>
{/if}
