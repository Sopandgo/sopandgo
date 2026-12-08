<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { UsersIcon } from '@lucide/svelte';
	import Alert from './Alert.svelte';
	import Card from './Card.svelte';
	import DemoLocked from './DemoLocked.svelte';
	import GroupChips from './GroupChips.svelte';
	import type { Group, GroupRef, GroupSigners } from '#lib/sdk/types.js';
	import { owedCount } from '#lib/groupSigners.js';
	import * as m from '#lib/paraglide/messages.js';

	/*
	 * Who owes a signature on an SOP. Approvers and admins change the groups
	 * here; the change applies at once and is not versioned. No group ticked
	 * means "All readers": every reader owes a signature.
	 */
	interface Props {
		groups: GroupRef[];
		/** Every group, for the picker; empty when none exist. */
		allGroups?: Group[];
		canEdit?: boolean;
		/** Who can sign, per group: lets the card say how many people owe the SOP. */
		signers?: GroupSigners | null;
		form?: { action?: string; message?: string; saved?: boolean } | null;
	}

	let { groups, allGroups = [], canEdit = false, signers = null, form = null }: Props = $props();

	const uid = $props.id();
	let editing = $state(false);
	let saving = $state(false);
	let selected = $state<string[]>([]);

	// Before saving, say how many people the ticked groups reach, and warn when
	// that is no one: an SOP whose groups have no one who can sign is owed by no one.
	const savedCount = $derived(signers ? owedCount(groups.map((g) => g.id), signers) : null);
	const pickedCount = $derived(signers ? owedCount(selected, signers) : null);

	const failed = $derived(form?.action === 'set_groups' && !!form.message);
	const saved = $derived(form?.action === 'set_groups' && !!form.saved);

	function open() {
		selected = groups.map((g) => g.id);
		editing = true;
	}
	$effect(() => {
		if (failed) editing = true;
	});
</script>

<Card title={m.sop_groups_title()} description={groups.length ? m.sop_groups_body() : m.sop_groups_all_body()}>
	{#snippet actions()}
		{#if canEdit && !editing}
			<DemoLocked locked={page.data.demo}>
				<button type="button" class="btn btn-sm" aria-expanded="false" aria-controls={`${uid}-form`} onclick={open}>
					<UsersIcon class="size-4" />
					{m.sop_groups_edit()}
				</button>
			</DemoLocked>
		{/if}
	{/snippet}

	<div class="card-body gap-4">
		{#if !editing}
			<GroupChips {groups} />
			{#if savedCount !== null}
				<p class="text-sm text-base-content/70">{m.sop_groups_owed_count({ count: String(savedCount) })}</p>
				{#if savedCount === 0}
					<Alert type="warning" compact message={m.sop_groups_owed_none()} />
				{/if}
			{/if}
			{#if saved}
				<Alert type="success" compact message={m.sop_groups_saved()} />
			{/if}
		{:else}
			<form
				id={`${uid}-form`}
				method="POST"
				action="?/set_groups"
				class="flex flex-col gap-4"
				use:enhance={() => {
					saving = true;
					return async ({ update, result }) => {
						await update();
						saving = false;
						if (result.type === 'success') editing = false;
					};
				}}
			>
				{#if failed && form?.message}
					<Alert type="error" message={form.message} />
				{/if}

				{#if allGroups.length === 0}
					<p class="text-sm text-base-content/70">{m.sop_groups_none_defined()}</p>
				{:else}
					<fieldset class="flex flex-col gap-2">
						<legend class="mb-2 text-sm font-medium">{m.sop_groups_legend()}</legend>
						<!-- Not a stored group: ticking it clears the others -->
						<label class="flex cursor-pointer items-start gap-3">
							<input
								type="checkbox"
								class="checkbox checkbox-sm mt-0.5"
								checked={selected.length === 0}
								onchange={(e) => {
									// Ticking it again must not leave nothing ticked
									selected = [];
									e.currentTarget.checked = true;
								}}
							/>
							<span class="flex flex-col">
								<span class="text-sm">{m.groups_all_readers()}</span>
								<span class="text-xs text-base-content/70">{m.sop_groups_all_readers_hint()}</span>
							</span>
						</label>
						{#each allGroups as group (group.id)}
							<label class="flex cursor-pointer items-start gap-3">
								<input
									type="checkbox"
									class="checkbox checkbox-sm mt-0.5"
									name="group_id"
									value={group.id}
									bind:group={selected}
								/>
								<span class="flex flex-col">
									<span class="text-sm">{group.name}</span>
									{#if group.description}
										<span class="text-xs text-base-content/70">{group.description}</span>
									{/if}
								</span>
							</label>
						{/each}
					</fieldset>
					{#if pickedCount !== null}
						<p class="text-sm font-medium" aria-live="polite">
							{m.sop_groups_owed_count({ count: String(pickedCount) })}
						</p>
						{#if pickedCount === 0}
							<Alert type="warning" compact message={m.sop_groups_owed_none()} />
						{/if}
					{/if}
				{/if}

				<div class="flex justify-end gap-2">
					<button type="button" class="btn btn-ghost" onclick={() => (editing = false)}>
						{m.common_cancel()}
					</button>
					{#if allGroups.length > 0}
						<button class="btn" disabled={saving}>
							{#if saving}
								<span class="loading loading-spinner loading-xs"></span>
							{/if}
							{m.sop_groups_save()}
						</button>
					{/if}
				</div>
			</form>
		{/if}
	</div>
</Card>
