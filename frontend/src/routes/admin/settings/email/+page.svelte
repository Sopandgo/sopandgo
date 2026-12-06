<script lang="ts">
    import { enhance, type SubmitFunction } from '$app/forms';
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import CardPageHeading from '#lib/components/CardPageHeading.svelte';
    import DemoLocked from '#lib/components/DemoLocked.svelte';
    import CollapsibleCard from '#lib/components/CollapsibleCard.svelte';
    import { MailIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';
    import type { PublicSmtpSettings } from '#lib/sdk/types.js';

    type Transport = 'smtp' | 'resend';

    let { data, form }: { data: any; form: any } = $props();

    const smtp = $derived(data.smtp as PublicSmtpSettings | null);
    const setDeliveryResult = $derived(
        form?.setDelivery as { error?: string; ok?: boolean; transport?: Transport } | undefined
    );
    const saveResendResult = $derived(form?.saveResend as { error?: string; ok?: boolean } | undefined);
    const saveResult = $derived(form?.save as { error?: string; ok?: boolean } | undefined);
    const testResult = $derived(form?.test as { error?: string; ok?: boolean } | undefined);

    // Invites and resets fall back to manual links unless a saved transport is switched on.
    const manualFallback = $derived(smtp?.effective_mail_mode === 'manual_links');
    const smtpMeta = $derived(
        smtp?.configured ? `${smtp.host}:${smtp.port} · ${smtp.from_address}` : undefined
    );
    const resendMeta = $derived(smtp?.resend_configured ? smtp.resend_from_address : undefined);

    function configured(kind: Transport): boolean {
        return kind === 'smtp'
            ? smtp?.configured ?? false
            : smtp?.resend_configured ?? false;
    }

    // A transport's toggle is on when email is on and it is the chosen, saved transport.
    const savedDelivery = () => ({
        smtp: smtp?.mail_mode === 'smtp' && smtp?.mail_transport === 'smtp' && configured('smtp'),
        resend: smtp?.mail_mode === 'smtp' && smtp?.mail_transport === 'resend' && configured('resend')
    });
    // The toggles flip at once (switching one on switches the other off) and follow the saved state after each reload.
    let deliveryOn = $state(savedDelivery());
    $effect(() => {
        deliveryOn = savedDelivery();
    });

    function deliveryError(kind: Transport) {
        return setDeliveryResult?.error && setDeliveryResult.transport === kind ? setDeliveryResult.error : undefined;
    }

    // Which form is in flight, for its button's spinner.
    let pending = $state<'smtp' | 'resend' | 'test' | null>(null);

    function submitting(which: NonNullable<typeof pending>, reset = true): SubmitFunction {
        return () => {
            pending = which;
            return async ({ update }) => {
                await update({ reset });
                pending = null;
            };
        };
    }

    const deliverySubmit: SubmitFunction = () => {
        return async ({ result, update }) => {
            await update({ reset: false });
            // On failure the data does not change, so put the toggles back by hand.
            if (result.type === 'failure' || result.type === 'error') deliveryOn = savedDelivery();
        };
    };
</script>

<svelte:head>
    <title>{m.settings_email()}</title>
</svelte:head>

{#snippet buttonLabel(busy: boolean, idle: string, busyLabel: string)}
    {#if busy}
        <span class="loading loading-spinner loading-xs"></span>
        {busyLabel}
    {:else}
        {idle}
    {/if}
{/snippet}

<!-- Header of each transport card: its on/off toggle once saved, like the integration channels. -->
{#snippet deliveryToggle(kind: Transport, name: string)}
    {#if configured(kind)}
        <form method="POST" action="?/setDelivery" use:enhance={deliverySubmit}>
            <input type="hidden" name="transport" value={kind} />
            <DemoLocked locked={data.demo}>
            <label class="flex cursor-pointer items-center gap-2 text-sm">
                <!-- The word repeats the toggle's state for sighted users; the checkbox conveys it to assistive tech. -->
                <span class="text-base-content/70" aria-hidden="true">
                    {deliveryOn[kind] ? m.settings_integration_on() : m.settings_integration_off()}
                </span>
                <input
                    type="checkbox"
                    name="enabled"
                    class="toggle toggle-success"
                    aria-label={m.settings_email_send_with({ name })}
                    checked={deliveryOn[kind]}
                    onchange={(e) => {
                        const on = e.currentTarget.checked;
                        // Only one transport sends at a time.
                        deliveryOn = { smtp: false, resend: false, [kind]: on };
                        e.currentTarget.form?.requestSubmit();
                    }}
                />
            </label>
            </DemoLocked>
        </form>
    {:else}
        <span class="badge badge-outline">{m.common_not_configured()}</span>
    {/if}
{/snippet}

{#snippet smtpDeliveryError()}
    <Alert type="error" message={deliveryError('smtp')} />
{/snippet}

{#snippet resendDeliveryError()}
    <Alert type="error" message={deliveryError('resend')} />
{/snippet}

<div class="flex flex-col gap-6">
    <Card>
        <div class="card-body space-y-4">
            <CardPageHeading>
                <MailIcon class="w-8 h-8" />
                {m.settings_email()}
            </CardPageHeading>

            <p class="text-sm text-base-content/70">
                {m.settings_email_lead()} <strong class="font-medium">Resend</strong> {m.settings_email_mid()} <strong class="font-medium">SMTP</strong>.
                {m.settings_email_secrets_before()}
                <code class="text-xs bg-base-200 px-1 rounded">SECRET_ENCRYPTION_KEY</code>
                {m.settings_email_secrets_after()}
            </p>

            {#if smtp && !smtp.encryption_key_set}
                <Alert type="error" message={m.settings_encryption_missing()} />
            {/if}
            {#if data.twoFactorPolicy === 'email'}
                <Alert
                    type="warning"
                    message={manualFallback ? m.security_policy_email_off_warning() : m.settings_email_policy_warning()}
                />
            {/if}
            {#if manualFallback}
                <Alert type="info" message={m.settings_email_manual_fallback()} />
            {/if}
        </div>
    </Card>

    <CollapsibleCard
        title={m.settings_smtp()}
        meta={smtpMeta}
        openWhen={Boolean(saveResult)}
        notice={deliveryError('smtp') ? smtpDeliveryError : undefined}
    >
        {#snippet trailing()}
            {@render deliveryToggle('smtp', 'SMTP')}
        {/snippet}

        {#if saveResult?.error}
            <Alert type="error" message={saveResult.error} />
        {:else if saveResult?.ok}
            <Alert type="success" message={m.settings_smtp_saved()} />
        {/if}

        <form
            method="POST"
            action="?/save"
            use:enhance={submitting('smtp')}
            class="grid grid-cols-1 gap-5 md:grid-cols-2"
        >
            <label class="flex flex-col gap-1.5 md:col-span-2">
                <span class="text-sm font-medium">{m.settings_smtp_host()}</span>
                <input
                    type="text"
                    name="host"
                    class="input w-full"
                    required
                    autocomplete="off"
                    value={form?.values?.host ?? smtp?.host ?? ''}
                />
            </label>

            <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium">{m.common_port()}</span>
                <input
                    type="text"
                    name="port"
                    class="input w-full"
                    required
                    inputmode="numeric"
                    placeholder="587"
                    value={form?.values?.port ?? smtp?.port ?? '587'}
                />
            </label>

            <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium">{m.common_from_address()}</span>
                <input
                    type="text"
                    name="from_address"
                    class="input w-full"
                    required
                    autocomplete="off"
                    placeholder="no-reply@yourcompany.com"
                    value={form?.values?.from_address ?? smtp?.from_address ?? ''}
                />
            </label>

            <label class="flex flex-col gap-1.5 md:col-span-2">
                <span class="text-sm font-medium">{m.common_username()}</span>
                <input
                    type="text"
                    name="username"
                    class="input w-full"
                    required
                    autocomplete="username"
                    value={form?.values?.username ?? smtp?.username ?? ''}
                />
            </label>

            <label class="flex flex-col gap-1.5 md:col-span-2">
                <span class="text-sm font-medium">{m.common_password()}</span>
                <input
                    type="password"
                    name="password"
                    class="input w-full"
                    autocomplete="new-password"
                    placeholder={smtp?.password_configured ? m.settings_keep_password() : m.common_required()}
                />
            </label>

            <div class="flex flex-col border-t border-base-300 pt-4 sm:flex-row sm:justify-end md:col-span-2">
                <DemoLocked locked={data.demo}>
                    <button type="submit" class="btn w-full sm:w-auto" disabled={pending !== null}>
                        {@render buttonLabel(pending === 'smtp', m.common_save(), m.common_saving())}
                    </button>
                </DemoLocked>
            </div>
        </form>
    </CollapsibleCard>

    <CollapsibleCard
        title={m.settings_resend()}
        meta={resendMeta}
        openWhen={Boolean(saveResendResult)}
        notice={deliveryError('resend') ? resendDeliveryError : undefined}
    >
        {#snippet trailing()}
            {@render deliveryToggle('resend', 'Resend')}
        {/snippet}

        <p class="text-sm text-base-content/70">{m.settings_resend_help()}</p>

        {#if saveResendResult?.error}
            <Alert type="error" message={saveResendResult.error} />
        {:else if saveResendResult?.ok}
            <Alert type="success" message={m.settings_resend_saved()} />
        {/if}

        <form
            method="POST"
            action="?/saveResend"
            use:enhance={submitting('resend')}
            class="grid grid-cols-1 gap-5"
        >
            <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium">{m.common_from_address()}</span>
                <input
                    type="text"
                    name="resend_from_address"
                    class="input w-full"
                    required
                    autocomplete="off"
                    placeholder="onboarding@resend.dev"
                    value={form?.resendValues?.from_address ?? smtp?.resend_from_address ?? ''}
                />
            </label>

            <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium">{m.settings_api_key()}</span>
                <input
                    type="password"
                    name="resend_api_key"
                    class="input w-full"
                    autocomplete="new-password"
                    placeholder={smtp?.resend_api_key_configured ? m.settings_keep_key() : m.common_required()}
                />
            </label>

            <div class="flex flex-col border-t border-base-300 pt-4 sm:flex-row sm:justify-end">
                <DemoLocked locked={data.demo}>
                    <button type="submit" class="btn w-full sm:w-auto" disabled={pending !== null}>
                        {@render buttonLabel(pending === 'resend', m.settings_save_resend(), m.common_saving())}
                    </button>
                </DemoLocked>
            </div>
        </form>
    </CollapsibleCard>

    <Card title={m.settings_test_delivery()}>
        <div class="card-body space-y-4">
            {#if testResult?.error}
                <Alert type="error" message={testResult.error} />
            {:else if testResult?.ok}
                <Alert type="success" message={m.settings_test_sent()} />
            {/if}

            <form
                method="POST"
                action="?/test"
                use:enhance={submitting('test', false)}
                class="flex flex-col gap-1.5"
            >
                <label for="test_to" class="text-sm font-medium">{m.settings_test_to()}</label>
                <div class="flex flex-col gap-2 sm:flex-row">
                    <input
                        id="test_to"
                        type="email"
                        name="test_to"
                        class="input w-full sm:flex-1"
                        autocomplete="email"
                        placeholder="you@example.com"
                    />
                    <DemoLocked locked={data.demo}>
                        <button type="submit" class="btn w-full sm:w-auto" disabled={pending !== null}>
                            {@render buttonLabel(pending === 'test', m.common_send_test(), m.common_sending())}
                        </button>
                    </DemoLocked>
                </div>
            </form>
        </div>
    </Card>
</div>
