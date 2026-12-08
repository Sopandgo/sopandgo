<script lang="ts">
	import { CircleCheckIcon, UserIcon } from '@lucide/svelte';
	import Alert from './Alert.svelte';
	import Card from './Card.svelte';
	import ListHeading from './ListHeading.svelte';
	import ListRow from './ListRow.svelte';
	import type { SOPTrainingCoverage, TrainingMember } from '#lib/sdk/types.js';
	import * as m from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';

	/*
	 * Who owes a signature on the published version and who has signed. The
	 * counts are required readers only; people who signed without owing it are
	 * listed apart, collapsed. null means the request failed.
	 */
	let { coverage }: { coverage: SOPTrainingCoverage | null } = $props();

	function signedOn(person: TrainingMember) {
		return person.signed_at
			? m.coverage_signed_on({ date: new Date(person.signed_at).toLocaleDateString(getLocale()) })
			: undefined;
	}
</script>

{#if coverage === null}
	<Card title={m.coverage_title()}>
		<div class="card-body">
			<Alert type="error" compact message={m.coverage_failed()} />
		</div>
	</Card>
{:else if coverage.has_published}
	<Card title={m.coverage_title()} description={m.coverage_body({ version: String(coverage.version) })}>
		{#if coverage.no_one_required}
			<div class="card-body pb-0">
				<Alert type="warning" compact message={m.coverage_no_one_required()} />
			</div>
		{:else if coverage.unsigned.length === 0}
			<p class="flex items-center gap-2 px-6 pt-4 text-sm text-base-content/70">
				<CircleCheckIcon class="size-4 shrink-0 text-success" aria-hidden="true" />
				{m.coverage_all_signed()}
			</p>
		{/if}

		<ul class="list mt-4">
			{#if coverage.unsigned.length > 0}
				<ListHeading>{m.coverage_unsigned({ count: String(coverage.unsigned.length) })}</ListHeading>
				{#each coverage.unsigned as person (person.user_id)}
					<ListRow title={person.display_name} icon={UserIcon} />
				{/each}
			{/if}
			{#if coverage.signed.length > 0}
				<ListHeading>{m.coverage_signed({ count: String(coverage.signed.length) })}</ListHeading>
				{#each coverage.signed as person (person.user_id)}
					<ListRow title={person.display_name} meta={signedOn(person)} icon={UserIcon} />
				{/each}
			{/if}
		</ul>

		{#if coverage.signed_not_required.length > 0}
			<details class="border-t border-base-300">
				<summary class="cursor-pointer px-4 py-3 text-sm font-medium text-base-content/70">
					{m.coverage_signed_not_required({ count: String(coverage.signed_not_required.length) })}
				</summary>
				<ul class="list">
					{#each coverage.signed_not_required as person (person.user_id)}
						<ListRow title={person.display_name} meta={signedOn(person)} icon={UserIcon} />
					{/each}
				</ul>
			</details>
		{/if}
	</Card>
{/if}
