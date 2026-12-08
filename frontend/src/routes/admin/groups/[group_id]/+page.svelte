<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import Avatar from '#lib/components/Avatar.svelte';
    import Card from '#lib/components/Card.svelte';
    import CardPageHeading from '#lib/components/CardPageHeading.svelte';
    import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
    import DemoLocked from '#lib/components/DemoLocked.svelte';
    import ListRow from '#lib/components/ListRow.svelte';
    import { enhance } from '$app/forms';
    import { page } from '$app/state';
    import { FileTextIcon, PlusIcon, Trash2Icon, UsersRoundIcon, XIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';
    import { getLocale } from '#lib/paraglide/runtime.js';

    let { data, form } = $props();

    const uid = $props.id();
    let group = $derived(data.group);
    let members = $derived(data.members ?? []);
    let sops = $derived(data.sops ?? []);
    // Anyone not in the group yet, by name; auditors and deactivated accounts
    // may join (roles change) and are marked once they are members.
    let candidates = $derived(
        (data.users ?? [])
            .filter((u) => !members.some((mb) => mb.user_id === u.id))
            .sort((a, b) => a.display_name.localeCompare(b.display_name, getLocale()))
    );

    let userById = $derived(new Map((data.users ?? []).map((u) => [u.id, u])));

    let saving = $state(false);
    let confirmDelete = $state(false);
    let deleting = $state(false);
</script>

<svelte:head>
    <title>{group.name} · {m.page_groups()}</title>
</svelte:head>

<div class="flex flex-col gap-6">
    <Card>
        <div class="card-body gap-2">
            <CardPageHeading>
                <UsersRoundIcon class="w-8 h-8" />
                {group.name}
            </CardPageHeading>
            {#if group.description}
                <p class="text-sm text-base-content/70">{group.description}</p>
            {/if}
            <p class="text-sm text-base-content/70">{m.groups_intro()}</p>
        </div>
    </Card>

    <Card title={m.group_members_title({ count: String(members.length) })} description={m.group_members_body()}>
        {#if form?.member?.error}
            <div class="card-body pb-0">
                <Alert type="error" message={form.member.error} />
            </div>
        {/if}
        <ul class="list">
            {#each members as member (member.user_id)}
                <ListRow title={member.display_name} meta={member.email}>
                    {#snippet leading()}
                        <Avatar
                            displayName={member.display_name}
                            userId={member.user_id}
                            hasAvatar={userById.get(member.user_id)?.has_avatar ?? false}
                            avatarContentHash={userById.get(member.user_id)?.avatar_content_hash}
                        />
                    {/snippet}
                    {#snippet trailing()}
                        {#if !member.can_sign}
                            <span class="badge badge-outline badge-sm" title={m.group_cannot_sign_title()}>
                                {m.group_cannot_sign()}
                            </span>
                        {/if}
                        <DemoLocked locked={page.data.demo}>
                            <form method="POST" action="?/remove_member" use:enhance>
                                <input type="hidden" name="user_id" value={member.user_id} />
                                <button
                                    class="btn btn-square btn-ghost btn-sm"
                                    aria-label={m.group_remove_member({ name: member.display_name })}
                                    title={m.group_remove_member({ name: member.display_name })}
                                >
                                    <XIcon class="size-4" aria-hidden="true" />
                                </button>
                            </form>
                        </DemoLocked>
                    {/snippet}
                </ListRow>
            {:else}
                <li class="px-6 py-4 text-sm text-base-content/70">{m.group_members_empty()}</li>
            {/each}
        </ul>
        {#if candidates.length > 0}
            <DemoLocked locked={page.data.demo} block>
                <form method="POST" action="?/add_member" use:enhance class="flex flex-wrap items-end gap-2 border-t border-base-300 p-4">
                    <div class="min-w-0 flex-1">
                        <label class="label" for={`${uid}-user`}>
                            <span class="label-text">{m.group_add_member_label()}</span>
                        </label>
                        <select id={`${uid}-user`} name="user_id" class="select mt-2 w-full" required>
                            <option value="" disabled selected>{m.group_add_member_placeholder()}</option>
                            {#each candidates as user (user.id)}
                                <option value={user.id}>{user.display_name} ({user.email})</option>
                            {/each}
                        </select>
                    </div>
                    <button class="btn">
                        <PlusIcon class="size-4" />
                        {m.group_add_member()}
                    </button>
                </form>
            </DemoLocked>
        {/if}
    </Card>

    <Card title={m.group_sops_title({ count: String(sops.length) })} description={m.group_sops_body()}>
        <ul class="list">
            {#each sops as sop (sop.id)}
                <ListRow href={`/sops/${sop.id}`} title={sop.title} icon={FileTextIcon}>
                    {#snippet trailing()}
                        {#if sop.archived}
                            <span class="badge badge-outline badge-sm">{m.status_archived()}</span>
                        {/if}
                    {/snippet}
                </ListRow>
            {:else}
                <li class="px-6 py-4 text-sm text-base-content/70">{m.group_sops_empty()}</li>
            {/each}
        </ul>
    </Card>

    <Card title={m.group_details()}>
        <DemoLocked locked={page.data.demo} block>
            <form
                method="POST"
                action="?/update"
                class="card-body gap-4"
                use:enhance={() => {
                    saving = true;
                    return async ({ update }) => {
                        await update({ reset: false });
                        saving = false;
                    };
                }}
            >
                {#if form?.update?.error}
                    <Alert type="error" message={form.update.error} />
                {:else if form?.update?.ok}
                    <Alert type="success" compact message={m.group_saved()} />
                {/if}
                <div>
                    <label class="label" for={`${uid}-name`}><span class="label-text">{m.groups_name()}</span></label>
                    <input id={`${uid}-name`} name="name" class="input mt-2 w-full" maxlength="80" required value={group.name} />
                </div>
                <div>
                    <label class="label" for={`${uid}-description`}>
                        <span class="label-text">{m.groups_description()}</span>
                    </label>
                    <textarea
                        id={`${uid}-description`}
                        name="description"
                        rows="2"
                        maxlength="500"
                        class="textarea mt-2 w-full"
                        placeholder={m.groups_description_placeholder()}
                        value={group.description}
                    ></textarea>
                </div>
                <div class="flex justify-end">
                    <button class="btn btn-primary" disabled={saving}>
                        {#if saving}<span class="loading loading-spinner loading-xs"></span>{/if}
                        {m.group_save()}
                    </button>
                </div>
            </form>
        </DemoLocked>
    </Card>

    <Card title={m.group_delete_title()} description={m.group_delete_body()}>
        {#snippet actions()}
            <DemoLocked locked={page.data.demo}>
                <button type="button" class="btn text-error" onclick={() => (confirmDelete = true)}>
                    <Trash2Icon class="size-4" />
                    {m.group_delete_button()}
                </button>
            </DemoLocked>
        {/snippet}

        {#if form?.delete?.error}
            <div class="card-body gap-2">
                <Alert type="error" message={form.delete.error} />
                {#if form.delete.sops?.length}
                    <ul class="list-disc ps-6 text-sm">
                        {#each form.delete.sops as sop (sop.id)}
                            <li><a class="underline" href={`/sops/${sop.id}`}>{sop.title}</a></li>
                        {/each}
                    </ul>
                {/if}
            </div>
        {/if}

        <form
            method="POST"
            action="?/delete"
            use:enhance={() => {
                deleting = true;
                return async ({ update }) => {
                    await update();
                    deleting = false;
                    confirmDelete = false;
                };
            }}
        >
            <ConfirmDialog title={m.group_delete_confirm_title({ name: group.name })} bind:open={confirmDelete} busy={deleting}>
                <p class="text-sm">{m.group_delete_confirm_body()}</p>
                {#snippet confirm()}
                    <button class="btn btn-error" disabled={deleting}>
                        {#if deleting}<span class="loading loading-spinner loading-xs"></span>{/if}
                        {m.group_delete_confirm()}
                    </button>
                {/snippet}
            </ConfirmDialog>
        </form>
    </Card>
</div>
