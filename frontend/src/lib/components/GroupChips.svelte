<script lang="ts">
	import type { GroupRef } from '#lib/sdk/types.js';
	import * as m from '#lib/paraglide/messages.js';

	/*
	 * An SOP's groups as neutral badges. No groups means every reader owes a
	 * signature, shown as "All readers" (it is not a stored group).
	 */
	let { groups = [], label }: { groups?: GroupRef[]; label?: string } = $props();
</script>

<ul class="flex flex-wrap items-center gap-2" aria-label={label ?? m.sop_groups_title()}>
	{#each groups as group (group.id)}
		<li class="badge badge-outline">{group.name}</li>
	{:else}
		<li class="badge badge-outline">{m.groups_all_readers()}</li>
	{/each}
</ul>
