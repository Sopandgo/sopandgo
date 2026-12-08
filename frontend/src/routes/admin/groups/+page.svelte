<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import CardPageHeading from '#lib/components/CardPageHeading.svelte';
    import DemoLocked from '#lib/components/DemoLocked.svelte';
    import EmptyState from '#lib/components/EmptyState.svelte';
    import ListRow from '#lib/components/ListRow.svelte';
    import { enhance } from '$app/forms';
    import { page } from '$app/state';
    import { UsersRoundIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    let { data, form } = $props();

    const uid = $props.id();
    let groups = $derived(data.groups ?? []);
    let creating = $state(false);
</script>

<svelte:head>
    <title>{m.page_groups()}</title>
</svelte:head>

<div class="flex flex-col gap-6">
    <Card>
        <div class="card-body">
            <CardPageHeading>
                <UsersRoundIcon class="w-8 h-8" />
                {m.groups_heading()}
            </CardPageHeading>
            <p class="text-sm text-base-content/70">{m.groups_intro()}</p>
        </div>
    </Card>

    <div class="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div class="min-w-0 flex-1">
            <Card title={m.groups_list_title({ count: String(groups.length) })}>
                {#if groups.length === 0}
                    <EmptyState icon={UsersRoundIcon} title={m.groups_empty_title()} description={m.groups_empty_body()} />
                {:else}
                    <ul class="list">
                        {#each groups as group (group.id)}
                            <ListRow href={`/admin/groups/${group.id}`} title={group.name} icon={UsersRoundIcon}>
                                {#snippet meta()}
                                    {#if group.description}<span>{group.description}</span> · {/if}
                                    <span>{m.groups_counts({ members: String(group.member_count), sops: String(group.sop_count) })}</span>
                                {/snippet}
                            </ListRow>
                        {/each}
                    </ul>
                {/if}
            </Card>
        </div>

        <div class="w-full lg:w-96">
            <Card title={m.groups_create()}>
                <DemoLocked locked={page.data.demo} block>
                    <form
                        method="POST"
                        action="?/create"
                        class="card-body gap-4"
                        use:enhance={() => {
                            creating = true;
                            return async ({ update }) => {
                                await update();
                                creating = false;
                            };
                        }}
                    >
                        {#if form?.create?.error}
                            <Alert type="error" message={form.create.error} />
                        {/if}
                        <div>
                            <label class="label" for={`${uid}-name`}>
                                <span class="label-text">{m.groups_name()}</span>
                            </label>
                            <input
                                id={`${uid}-name`}
                                name="name"
                                class="input mt-2 w-full"
                                maxlength="80"
                                required
                                autocomplete="off"
                                value={form?.values?.name ?? ''}
                            />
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
                                value={form?.values?.description ?? ''}
                            ></textarea>
                        </div>
                        <div class="flex justify-end">
                            <button class="btn btn-primary" disabled={creating}>
                                {#if creating}
                                    <span class="loading loading-spinner loading-xs"></span>
                                    {m.groups_creating()}
                                {:else}
                                    {m.groups_create()}
                                {/if}
                            </button>
                        </div>
                    </form>
                </DemoLocked>
            </Card>
        </div>
    </div>
</div>
