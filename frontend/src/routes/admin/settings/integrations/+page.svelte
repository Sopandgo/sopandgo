<script lang="ts">
    import { resolve } from '$app/paths';
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import CardPageHeading from '#lib/components/CardPageHeading.svelte';
    import DemoLocked from '#lib/components/DemoLocked.svelte';
    import IntegrationChannelCard from '#lib/components/IntegrationChannelCard.svelte';
    import { WebhookIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    let { data, form }: { data: any; form: any } = $props();

    const integrations = $derived(data.integrations);
    const saveSlackResult = $derived(
        form?.saveSlack as { error?: string; ok?: boolean; warning?: string } | undefined
    );
    const saveGotifyResult = $derived(form?.saveGotify as { error?: string; ok?: boolean } | undefined);
    const saveWebhookResult = $derived(
        form?.saveWebhook as { error?: string; ok?: boolean; signingSecret?: string | null } | undefined
    );
    const testSlackResult = $derived(form?.testSlack as { error?: string; ok?: boolean } | undefined);
    const testGotifyResult = $derived(form?.testGotify as { error?: string; ok?: boolean } | undefined);
    const testWebhookResult = $derived(form?.testWebhook as { error?: string; ok?: boolean } | undefined);

    // The header toggle's result, for the one channel it switched.
    function toggleResult(channel: 'slack' | 'gotify' | 'webhook') {
        const r = form?.setEnabled as { channel?: string; error?: string; ok?: boolean } | undefined;
        return r?.channel === channel ? r : undefined;
    }

    // The private-network toggles follow the saved value after each reload.
    let gotifyPrivate = $state(false);
    let webhookPrivate = $state(false);
    $effect(() => {
        gotifyPrivate = integrations?.gotify?.allow_private_network ?? false;
        webhookPrivate = integrations?.webhook?.allow_private_network ?? false;
    });

    const rotateResult = $derived(
        form?.rotateSigning as { error?: string; ok?: boolean; secret?: string } | undefined
    );
    // A secret is shown once: right after it is created by rotating or by the webhook's first save.
    const newSecret = $derived(rotateResult?.secret ?? saveWebhookResult?.signingSecret ?? null);
</script>

<svelte:head>
    <title>{m.settings_integrations()}</title>
</svelte:head>

<div class="flex flex-col gap-6">
    <Card>
        <div class="card-body space-y-4">
            <CardPageHeading>
                <WebhookIcon class="w-8 h-8" />
                {m.settings_integrations()}
            </CardPageHeading>
            <p class="text-sm text-base-content/70">
                {m.settings_integrations_before()}
                <code class="text-xs bg-base-200 px-1 rounded">SECRET_ENCRYPTION_KEY</code>
                {m.settings_integrations_after()}
            </p>
            <p class="text-sm text-base-content/70">
                {m.settings_integrations_routes_hint()}
                <a class="link" href={resolve('admin/settings/notifications')}>{m.settings_notifications()}</a>
            </p>
            {#if integrations && !integrations.encryption_key_set}
                <Alert
                    type="error"
                    message={m.settings_integrations_key_missing()}
                />
            {/if}
        </div>
    </Card>

    <IntegrationChannelCard
        channelKey="slack"
        title={m.settings_slack()}
        channel={integrations?.slack}
        enableLabel={m.settings_slack_enable()}
        saveLabel={m.settings_save_slack()}
        saveAction="saveSlack"
        testAction="testSlack"
        saveResult={saveSlackResult}
        testResult={testSlackResult}
        toggleResult={toggleResult('slack')}
        savedMessage={m.settings_slack_saved()}
        testSentMessage={m.settings_slack_test_sent()}
    >
        {#snippet fields()}
            <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium">{m.settings_webhook_url()}</span>
                <input
                    type="password"
                    name="webhook_url"
                    class="input w-full"
                    autocomplete="off"
                    placeholder={integrations?.slack?.secret_configured
                        ? m.settings_keep_webhook()
                        : 'https://hooks.slack.com/services/...'}
                />
            </label>
        {/snippet}
    </IntegrationChannelCard>

    <IntegrationChannelCard
        channelKey="gotify"
        title={m.settings_gotify()}
        channel={integrations?.gotify}
        enableLabel={m.settings_gotify_enable()}
        saveLabel={m.settings_save_gotify()}
        saveAction="saveGotify"
        testAction="testGotify"
        saveResult={saveGotifyResult}
        testResult={testGotifyResult}
        toggleResult={toggleResult('gotify')}
        savedMessage={m.settings_gotify_saved()}
        testSentMessage={m.settings_gotify_test_sent()}
    >
        {#snippet fields()}
            <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium">{m.settings_gotify_url()}</span>
                <input
                    type="url"
                    name="url"
                    class="input w-full"
                    autocomplete="off"
                    placeholder="https://gotify.example.com"
                    value={integrations?.gotify?.url ?? ''}
                />
            </label>
            <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium">{m.settings_gotify_token()}</span>
                <input
                    type="password"
                    name="token"
                    class="input w-full"
                    autocomplete="off"
                    placeholder={integrations?.gotify?.secret_configured
                        ? m.settings_keep_token()
                        : m.common_required()}
                />
            </label>
            <label class="flex cursor-pointer items-start justify-between gap-3">
                <span class="flex flex-col gap-0.5">
                    <span class="text-sm font-medium">{m.settings_allow_private_network()}</span>
                    <span class="text-xs text-base-content/70">{m.settings_allow_private_network_help()}</span>
                </span>
                <span class="flex shrink-0 items-center gap-2 text-sm">
                    <!-- The word repeats the toggle's state for sighted users; the checkbox conveys it to assistive tech. -->
                    <span class="text-base-content/70" aria-hidden="true">
                        {gotifyPrivate ? m.settings_integration_on() : m.settings_integration_off()}
                    </span>
                    <input
                        type="checkbox"
                        name="allow_private_network"
                        class="toggle toggle-success"
                        bind:checked={gotifyPrivate}
                    />
                </span>
            </label>
        {/snippet}
    </IntegrationChannelCard>

    <IntegrationChannelCard
        channelKey="webhook"
        title={m.settings_webhook()}
        channel={integrations?.webhook}
        enableLabel={m.settings_webhook_enable()}
        saveLabel={m.settings_save_webhook()}
        saveAction="saveWebhook"
        testAction="testWebhook"
        saveResult={saveWebhookResult}
        testResult={testWebhookResult}
        toggleResult={toggleResult('webhook')}
        openWhen={Boolean(rotateResult || saveWebhookResult?.signingSecret)}
        savedMessage={m.settings_webhook_saved()}
        testSentMessage={m.settings_webhook_test_sent()}
    >
        {#snippet description()}
            <p>{m.settings_webhook_description()}</p>
        {/snippet}
        {#snippet fields()}
            <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium">{m.settings_webhook_url_label()}</span>
                <input
                    type="url"
                    name="url"
                    class="input w-full"
                    autocomplete="off"
                    placeholder="https://example.com/hooks/sopandgo"
                    value={integrations?.webhook?.url ?? ''}
                />
            </label>
            <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium">{m.settings_bearer()}</span>
                <input
                    type="password"
                    name="bearer_token"
                    class="input w-full"
                    autocomplete="off"
                    placeholder={integrations?.webhook?.secret_configured
                        ? m.settings_keep_or_clear()
                        : m.common_optional()}
                />
            </label>
            <label class="flex cursor-pointer items-start justify-between gap-3">
                <span class="flex flex-col gap-0.5">
                    <span class="text-sm font-medium">{m.settings_allow_private_network()}</span>
                    <span class="text-xs text-base-content/70">{m.settings_allow_private_network_help()}</span>
                </span>
                <span class="flex shrink-0 items-center gap-2 text-sm">
                    <!-- The word repeats the toggle's state for sighted users; the checkbox conveys it to assistive tech. -->
                    <span class="text-base-content/70" aria-hidden="true">
                        {webhookPrivate ? m.settings_integration_on() : m.settings_integration_off()}
                    </span>
                    <input
                        type="checkbox"
                        name="allow_private_network"
                        class="toggle toggle-success"
                        bind:checked={webhookPrivate}
                    />
                </span>
            </label>
            {#if webhookPrivate}
                <p class="text-xs text-base-content/70">{m.settings_webhook_private_note()}</p>
            {/if}
            <div class="flex flex-col gap-2 rounded-box border border-base-300 bg-base-100 p-4">
                <span class="text-sm font-medium">{m.settings_webhook_signing()}</span>
                {#if integrations?.webhook?.signing_secret_configured}
                    <span class="text-xs text-base-content/70">{m.settings_webhook_signing_on()}</span>
                {:else if integrations?.webhook?.configured}
                    <!-- A webhook saved before signing existed: nobody has a secret to give the receiver yet. -->
                    <Alert type="warning" message={m.settings_webhook_unsigned()} />
                {:else}
                    <span class="text-xs text-base-content/70">{m.settings_webhook_signing_off()}</span>
                {/if}
                {#if rotateResult?.error}
                    <Alert type="error" message={rotateResult.error} />
                {:else if newSecret}
                    <Alert type="success" message={m.settings_webhook_signing_shown_once()} />
                    <code class="break-all rounded-box bg-base-200 p-2 font-mono text-xs">{newSecret}</code>
                {/if}
                <div>
                    <DemoLocked locked={data.demo}>
                        <button type="submit" formaction="?/rotateSigning" class="btn btn-sm">
                            {integrations?.webhook?.signing_secret_configured
                                ? m.settings_webhook_signing_rotate()
                                : m.settings_webhook_signing_create()}
                        </button>
                    </DemoLocked>
                </div>
            </div>
        {/snippet}
    </IntegrationChannelCard>
</div>
