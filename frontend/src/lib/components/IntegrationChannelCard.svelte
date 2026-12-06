<script lang="ts">
    import { enhance } from '$app/forms';
    import { page } from '$app/state';
    import { getLocale } from '#lib/paraglide/runtime.js';
    import type { Snippet } from 'svelte';
    import Alert from '#lib/components/Alert.svelte';
    import CollapsibleCard from '#lib/components/CollapsibleCard.svelte';
    import DemoLocked from '#lib/components/DemoLocked.svelte';
    import * as m from '#lib/paraglide/messages.js';
    import type { PublicIntegrationChannel } from '#lib/sdk/types.js';

    /*
     * One outbound channel on Settings → Integrations, collapsed to a header row
     * until opened. Once the channel is configured the header carries its on/off
     * toggle and its delivery status, so every channel's state is visible
     * without opening it. Save and Send test share one form; the test action
     * sends with the saved settings. Which events a channel receives is set on
     * Settings → Notifications.
     */
    type ActionResult = { error?: string; ok?: boolean; warning?: string } | undefined;

    interface Props {
        /** Channel key the `setEnabled` action switches. */
        channelKey: 'slack' | 'gotify' | 'webhook';
        title: string;
        channel: PublicIntegrationChannel | undefined;
        enableLabel: string;
        saveLabel: string;
        /** Form action names, e.g. `saveSlack` and `testSlack`. */
        saveAction: string;
        testAction: string;
        saveResult: ActionResult;
        testResult: ActionResult;
        toggleResult: ActionResult;
        /** Opens the card for another result shown inside it. */
        openWhen?: boolean;
        savedMessage: string;
        testSentMessage: string;
        /** Lead text above the fields (optional). */
        description?: Snippet;
        /** Channel-specific inputs (URL, token). */
        fields: Snippet;
    }

    let {
        channelKey,
        title,
        channel,
        enableLabel,
        saveLabel,
        saveAction,
        testAction,
        saveResult,
        testResult,
        toggleResult,
        openWhen = false,
        savedMessage,
        testSentMessage,
        description,
        fields
    }: Props = $props();

    // The header toggle flips at once and follows the saved value after each reload.
    const savedEnabled = () => channel?.enabled ?? false;
    let enabled = $state(savedEnabled());
    $effect(() => {
        enabled = savedEnabled();
    });

    let pending = $state<'save' | 'test' | 'other' | null>(null);

    const configured = $derived(channel?.configured ?? false);

    // One line on the collapsed row: how the channel has been doing.
    const statusLine = $derived.by(() => {
        const st = channel?.status;
        if (!st) return '';
        const when = (iso: string) => new Date(iso).toLocaleString(getLocale());
        const parts: string[] = [];
        const failedLast = st.last_failure_at && (!st.last_success_at || st.last_failure_at > st.last_success_at);
        if (failedLast) parts.push(m.integration_status_failed({ when: when(st.last_failure_at!) }));
        else if (st.last_success_at) parts.push(m.integration_status_delivered({ when: when(st.last_success_at) }));
        else parts.push(m.integration_status_none());
        if (st.pending > 0) parts.push(m.integration_status_pending({ count: String(st.pending) }));
        return parts.join(' · ');
    });
    const lastError = $derived(
        channel?.status?.last_failure_at &&
            (!channel.status.last_success_at || channel.status.last_failure_at > channel.status.last_success_at)
            ? channel.status.last_error
            : ''
    );
</script>

{#snippet toggleError()}
    <Alert type="error" message={toggleResult?.error} />
{/snippet}

<CollapsibleCard
    {title}
    meta={configured ? statusLine : undefined}
    openWhen={Boolean(saveResult || testResult || openWhen)}
    notice={toggleResult?.error ? toggleError : undefined}
>
    {#snippet trailing()}
        {#if configured}
            <form
                method="POST"
                action="?/setEnabled"
                use:enhance={() => {
                    return async ({ result, update }) => {
                        await update({ reset: false });
                        // On failure the data does not change, so put the toggle back by hand.
                        if (result.type === 'failure' || result.type === 'error') {
                            enabled = channel?.enabled ?? false;
                        }
                    };
                }}
            >
                <input type="hidden" name="channel" value={channelKey} />
                <DemoLocked locked={page.data.demo}>
                <label class="flex cursor-pointer items-center gap-2 text-sm">
                    <!-- The word repeats the toggle's state for sighted users; the checkbox conveys it to assistive tech. -->
                    <span class="text-base-content/70" aria-hidden="true">
                        {enabled ? m.settings_integration_on() : m.settings_integration_off()}
                    </span>
                    <input
                        type="checkbox"
                        name="enabled"
                        class="toggle toggle-success"
                        aria-label={enableLabel}
                        bind:checked={enabled}
                        onchange={(e) => e.currentTarget.form?.requestSubmit()}
                    />
                </label>
                </DemoLocked>
            </form>
        {:else}
            <span class="badge badge-outline">{m.common_not_configured()}</span>
        {/if}
    {/snippet}

    {#if description}
        <div class="text-sm text-base-content/70">{@render description()}</div>
    {/if}
    {#if configured && lastError}
        <Alert type="warning" message={m.integration_status_last_error({ error: lastError })} />
    {/if}
    {#if saveResult?.error}
        <Alert type="error" message={saveResult.error} />
    {:else if saveResult?.ok}
        <Alert type="success" message={savedMessage} />
        {#if saveResult.warning}
            <Alert type="warning" message={saveResult.warning} />
        {/if}
    {/if}
    {#if testResult?.error}
        <Alert type="error" message={testResult.error} />
    {:else if testResult?.ok}
        <Alert type="success" message={testSentMessage} />
    {/if}

    <form
        method="POST"
        action="?/{saveAction}"
        class="grid grid-cols-1 gap-5"
        use:enhance={({ submitter }) => {
            const formaction = submitter?.getAttribute('formaction');
            pending = !formaction ? 'save' : formaction.endsWith(testAction) ? 'test' : 'other';
            return async ({ update }) => {
                // Testing must not wipe edits the admin has not saved yet.
                await update({ reset: pending === 'save' });
                pending = null;
            };
        }}
    >
        <!-- On/off lives only in the header toggle, shown once this is configured; saving the fields keeps it. -->
        {#if configured && enabled}
            <input type="hidden" name="enabled" value="on" />
        {/if}

        {@render fields()}

        <div
            class="flex flex-col-reverse gap-3 border-t border-base-300 pt-4 sm:flex-row sm:items-center sm:justify-between"
        >
            <p class="text-xs text-base-content/70">{m.settings_integrations_test_hint()}</p>
            <!-- Save comes first in the DOM so Enter in a field saves rather than tests. -->
            <DemoLocked locked={page.data.demo}>
            <div class="flex flex-col gap-2 sm:flex-row-reverse">
                <button type="submit" class="btn w-full sm:w-auto" disabled={pending !== null}>
                    {#if pending === 'save'}
                        <span class="loading loading-spinner loading-xs"></span>
                        {m.common_saving()}
                    {:else}
                        {saveLabel}
                    {/if}
                </button>
                <button
                    type="submit"
                    formaction="?/{testAction}"
                    class="btn btn-ghost w-full sm:w-auto"
                    disabled={pending !== null}
                >
                    {#if pending === 'test'}
                        <span class="loading loading-spinner loading-xs"></span>
                        {m.common_sending()}
                    {:else}
                        {m.common_send_test()}
                    {/if}
                </button>
            </div>
            </DemoLocked>
        </div>
    </form>
</CollapsibleCard>
