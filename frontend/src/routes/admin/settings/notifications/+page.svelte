<script lang="ts">
    import { enhance } from '$app/forms';
    import { resolve } from '$app/paths';
    import { page } from '$app/state';
    import { goto } from '$app/navigation';
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import CardPageHeading from '#lib/components/CardPageHeading.svelte';
    import DemoLocked from '#lib/components/DemoLocked.svelte';
    import EmptyState from '#lib/components/EmptyState.svelte';
    import { BellIcon, InboxIcon, RotateCcwIcon, SendIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';
    import { getLocale } from '#lib/paraglide/runtime.js';
    import {
        DELIVERY_STATUSES,
        NOTIFICATION_CHANNELS,
        NOTIFICATION_EVENTS,
        audienceLabel,
        channelLabel,
        eventLabel,
        groupLabel,
        mandatoryReasonLabel,
        needsVersion,
        reasonLabel,
        routeField,
        severityLabel,
        statusBadge,
        statusLabel
    } from '#lib/notifications.js';
    import type {
        DeliveryRecord,
        NotificationChannel,
        NotificationEvent,
        NotificationGroup,
        NotificationMatrix,
        NotificationMatrixRow,
        NotificationPreview,
        PublishedActivity
    } from '#lib/sdk/types.js';

    let { data, form } = $props();

    const matrix = $derived(data.matrix as NotificationMatrix | null);
    const activity = $derived(data.activity as { deliveries: DeliveryRecord[]; total: number } | null);
    const versions = $derived((data.versions ?? []) as PublishedActivity[]);
    const filter = $derived(data.filter);

    type ActionResult = { ok?: boolean; error?: string } | undefined;
    const saveResult = $derived(form?.saveRoutes as ActionResult);
    const preview = $derived(
        form?.preview as
            | { input?: { event: NotificationEvent; version_id: string }; result?: NotificationPreview; error?: string }
            | undefined
    );
    const sendResult = $derived(form?.sendPreview as (ActionResult & { channel?: string }) | undefined);
    const resendResult = $derived(form?.resend as (ActionResult & { id?: string }) | undefined);

    const groups: NotificationGroup[] = ['lifecycle', 'security', 'operations'];
    const rowsIn = (group: NotificationGroup): NotificationMatrixRow[] =>
        (matrix?.events ?? []).filter((r) => r.group === group);

    let saving = $state(false);
    let previewing = $state(false);

    // The preview picks a version for SOP lifecycle events only.
    let previewEvent = $state<NotificationEvent>('sop_published');
    let previewVersion = $state('');
    $effect(() => {
        if (preview?.input) {
            previewEvent = preview.input.event;
            previewVersion = preview.input.version_id;
        }
    });
    const lifecycle = $derived(needsVersion(previewEvent));

    function when(iso?: string): string {
        return iso ? new Date(iso).toLocaleString(getLocale()) : '';
    }

    function recipientText(name: string | undefined, id: string | undefined, channel: string): string {
        if (!id) return channelLabel(channel);
        return name ? name : id;
    }

    function setFilter(key: 'status' | 'channel' | 'event', value: string) {
        const url = new URL(page.url.href);
        if (value) url.searchParams.set(key, value);
        else url.searchParams.delete(key);
        url.searchParams.delete('page');
        goto(url.toString(), { reset: false });
    }

    function pageHref(n: number): string {
        const url = new URL(page.url.href);
        url.searchParams.set('page', String(n));
        return url.pathname + url.search;
    }

    const pages = $derived(Math.max(1, Math.ceil((activity?.total ?? 0) / data.pageSize)));
    const filtered = $derived(Boolean(filter.status || filter.channel || filter.event));
</script>

<svelte:head>
    <title>{m.settings_notifications()}</title>
</svelte:head>

<div class="flex flex-col gap-6">
    <Card>
        <div class="card-body space-y-4">
            <CardPageHeading>
                <BellIcon class="h-8 w-8" />
                {m.settings_notifications()}
            </CardPageHeading>
            <p class="text-sm text-base-content/70">
                {m.notifications_intro()}
                <a class="link" href={resolve('admin/settings/integrations')}>{m.notifications_intro_link()}</a>
            </p>
            {#if !matrix}
                <Alert type="error" message={m.notifications_load_failed()} />
            {/if}
        </div>
    </Card>

    {#if matrix}
        <Card title={m.notifications_routes_title()} description={m.notifications_routes_help()}>
            <form
                method="POST"
                action="?/saveRoutes"
                class="flex flex-col gap-5 p-4 sm:p-6"
                use:enhance={() => {
                    saving = true;
                    return async ({ update }) => {
                        await update({ reset: false });
                        saving = false;
                    };
                }}
            >
                {#if saveResult?.error}
                    <Alert type="error" message={saveResult.error} />
                {:else if saveResult?.ok}
                    <Alert type="success" message={m.notifications_saved()} />
                {/if}

                <div class="overflow-x-auto">
                    <table class="table table-sm">
                        <thead>
                            <tr>
                                <th>{m.common_events()}</th>
                                {#each NOTIFICATION_CHANNELS as channel (channel)}
                                    <th class="text-center">
                                        <div>{channelLabel(channel)}</div>
                                        {#if !matrix.channels[channel]?.available}
                                            <div class="text-xs font-normal text-base-content/70">
                                                {reasonLabel(matrix.channels[channel]?.reason ?? '')}
                                            </div>
                                        {/if}
                                    </th>
                                {/each}
                            </tr>
                        </thead>
                        {#each groups as group (group)}
                            <tbody>
                                <tr>
                                    <th colspan={NOTIFICATION_CHANNELS.length + 1} class="pt-4 text-sm font-semibold">
                                        {groupLabel(group)}
                                    </th>
                                </tr>
                                {#each rowsIn(group) as row (row.type)}
                                    <tr>
                                        <td>
                                            <div class="flex flex-wrap items-center gap-2">
                                                <span class="text-sm font-medium">{eventLabel(row.type)}</span>
                                                {#if severityLabel(row.severity)}
                                                    <!-- Severity is a kind of event, not an error, so it never takes red. -->
                                                    <span
                                                        class="badge badge-sm {row.severity === 'critical'
                                                            ? 'badge-soft badge-warning'
                                                            : 'badge-outline'}">{severityLabel(row.severity)}</span
                                                    >
                                                {/if}
                                            </div>
                                            <div class="text-xs text-base-content/70">
                                                <!-- With groups, who a reader email reaches depends on the SOP -->
                                                {(row.audience_varies
                                                    ? m.notifications_email_audience_up_to
                                                    : m.notifications_email_audience)({
                                                    audience: audienceLabel(row.audience),
                                                    count: String(row.audience_count)
                                                })}
                                                {#if row.email_mandatory}
                                                    · <span title={mandatoryReasonLabel(row.mandatory_reason)}>{m.notifications_mandatory()}</span>
                                                {/if}
                                            </div>
                                        </td>
                                        {#each NOTIFICATION_CHANNELS as channel (channel)}
                                            <td class="text-center">
                                                <input
                                                    type="checkbox"
                                                    name={routeField(row.type, channel)}
                                                    class="checkbox checkbox-sm checkbox-primary"
                                                    checked={row.routes[channel] ?? false}
                                                    aria-label={m.notifications_route_label({
                                                        event: eventLabel(row.type),
                                                        channel: channelLabel(channel)
                                                    })}
                                                />
                                            </td>
                                        {/each}
                                    </tr>
                                {/each}
                            </tbody>
                        {/each}
                    </table>
                </div>

                <label class="flex max-w-md flex-col gap-1.5">
                    <span class="text-sm font-medium">{m.notifications_ops_email()}</span>
                    <input
                        type="email"
                        name="ops_email"
                        class="input w-full"
                        autocomplete="off"
                        placeholder="ops@example.com"
                        value={matrix.ops_email}
                    />
                    <span class="text-xs text-base-content/70">{m.notifications_ops_email_help()}</span>
                </label>

                <div class="flex justify-end border-t border-base-300 pt-4">
                    <DemoLocked locked={data.demo}>
                        <button type="submit" class="btn btn-primary" disabled={saving}>
                            {#if saving}
                                <span class="loading loading-spinner loading-xs"></span>
                                {m.common_saving()}
                            {:else}
                                {m.common_save()}
                            {/if}
                        </button>
                    </DemoLocked>
                </div>
            </form>
        </Card>

        <Card title={m.notifications_preview_title()} description={m.notifications_preview_help()}>
            <div class="flex flex-col gap-5 p-4 sm:p-6">
                <form
                    method="POST"
                    action="?/preview"
                    class="flex flex-col gap-3 sm:flex-row sm:items-end"
                    use:enhance={() => {
                        previewing = true;
                        return async ({ update }) => {
                            await update({ reset: false });
                            previewing = false;
                        };
                    }}
                >
                    <label class="flex flex-col gap-1.5">
                        <span class="text-sm font-medium">{m.notifications_preview_event()}</span>
                        <select name="event" class="select" bind:value={previewEvent}>
                            {#each NOTIFICATION_EVENTS as event (event)}
                                <option value={event}>{eventLabel(event)}</option>
                            {/each}
                        </select>
                    </label>
                    {#if lifecycle}
                        <label class="flex flex-col gap-1.5">
                            <span class="text-sm font-medium">{m.notifications_preview_version()}</span>
                            <select name="version_id" class="select" bind:value={previewVersion} required>
                                <option value="" disabled>{m.notifications_preview_version_pick()}</option>
                                {#each versions as v (v.version_id)}
                                    <option value={v.version_id}>{v.title} · v{v.version}</option>
                                {/each}
                            </select>
                        </label>
                    {/if}
                    <button type="submit" class="btn" disabled={previewing || (lifecycle && !previewVersion)}>
                        {#if previewing}
                            <span class="loading loading-spinner loading-xs"></span>
                        {/if}
                        {m.notifications_preview_run()}
                    </button>
                </form>
                {#if lifecycle && versions.length === 0}
                    <p class="text-xs text-base-content/70">{m.notifications_preview_no_versions()}</p>
                {/if}

                {#if preview?.error}
                    <Alert type="error" message={preview.error} />
                {/if}
                {#if sendResult?.error}
                    <Alert type="error" message={sendResult.error} />
                {:else if sendResult?.ok}
                    <Alert
                        type="success"
                        message={m.notifications_send_done({ channel: channelLabel(sendResult.channel ?? '') })}
                    />
                {/if}

                {#if preview?.result}
                    {@const result = preview.result}
                    <p class="text-sm">
                        {m.notifications_preview_summary({
                            sends: String(result.deliveries.length),
                            skips: String(result.skips.length)
                        })}
                    </p>
                    <div class="overflow-x-auto">
                        <table class="table table-sm">
                            <thead>
                                <tr>
                                    <th>{m.notifications_col_sends()}</th>
                                    <th>{m.notifications_col_channel()}</th>
                                    <th>{m.notifications_col_recipient()}</th>
                                    <th>{m.notifications_col_language()}</th>
                                    <th>{m.notifications_col_why()}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {#each result.deliveries as d, i (i)}
                                    <tr>
                                        <td><span class="badge badge-soft badge-success badge-sm">{m.notifications_sends_yes()}</span></td>
                                        <td>{channelLabel(d.channel)}</td>
                                        <td>{recipientText(d.recipient_name, d.recipient, d.channel)}</td>
                                        <td class="font-mono text-xs">{d.locale}</td>
                                        <td>{reasonLabel(d.reason)}</td>
                                    </tr>
                                {/each}
                                {#each result.skips as s, i (i)}
                                    <tr>
                                        <td><span class="badge badge-outline badge-sm">{m.notifications_sends_no()}</span></td>
                                        <td>{channelLabel(s.channel)}</td>
                                        <td>{recipientText(s.recipient_name, s.recipient, s.channel)}</td>
                                        <td></td>
                                        <td>{reasonLabel(s.reason)}</td>
                                    </tr>
                                {/each}
                            </tbody>
                        </table>
                    </div>

                    {#each result.renders as r, i (i)}
                        <div class="flex flex-col gap-2">
                            <h3 class="text-sm font-semibold">
                                {channelLabel(r.channel)} · <span class="font-mono text-xs">{r.locale}</span>
                            </h3>
                            {#if r.email}
                                <div class="rounded-box border border-base-300 bg-base-100 p-3 text-sm">
                                    <div class="font-medium">{r.email.subject}</div>
                                    <pre class="mt-2 whitespace-pre-wrap font-sans">{r.email.body}</pre>
                                </div>
                            {:else}
                                <pre
                                    class="overflow-x-auto rounded-box border border-base-300 bg-base-100 p-3 font-mono text-xs">{JSON.stringify(
                                        r.payload,
                                        null,
                                        2
                                    )}</pre>
                            {/if}
                        </div>
                    {/each}

                    {#if preview.input}
                        <form method="POST" action="?/sendPreview" class="flex flex-wrap items-center gap-2" use:enhance={() => async ({ update }) => update({ reset: false })}>
                            <input type="hidden" name="event" value={preview.input?.event} />
                            <input type="hidden" name="version_id" value={preview.input?.version_id} />
                            <span class="text-sm text-base-content/70">{m.notifications_send_to_me()}</span>
                            <DemoLocked locked={data.demo}>
                                {#each NOTIFICATION_CHANNELS as channel (channel)}
                                    {#if matrix.channels[channel]?.available}
                                        <button type="submit" name="channel" value={channel} class="btn btn-sm">
                                            <SendIcon class="size-4" />
                                            {channelLabel(channel)}
                                        </button>
                                    {/if}
                                {/each}
                            </DemoLocked>
                        </form>
                    {/if}
                {/if}
            </div>
        </Card>
    {/if}

    <Card title={m.notifications_log_title()} description={m.notifications_log_help()}>
        <div class="flex flex-col gap-4 p-4 sm:p-6">
            <div class="flex flex-wrap items-end gap-3">
                <label class="flex flex-col gap-1.5">
                    <span class="text-sm font-medium">{m.notifications_col_status()}</span>
                    <select class="select select-sm" value={filter.status} onchange={(e) => setFilter('status', e.currentTarget.value)}>
                        <option value="">{m.notifications_filter_any()}</option>
                        {#each DELIVERY_STATUSES as s (s)}
                            <option value={s}>{statusLabel(s)}</option>
                        {/each}
                    </select>
                </label>
                <label class="flex flex-col gap-1.5">
                    <span class="text-sm font-medium">{m.notifications_col_channel()}</span>
                    <select class="select select-sm" value={filter.channel} onchange={(e) => setFilter('channel', e.currentTarget.value)}>
                        <option value="">{m.notifications_filter_any()}</option>
                        {#each NOTIFICATION_CHANNELS as c (c)}
                            <option value={c}>{channelLabel(c)}</option>
                        {/each}
                    </select>
                </label>
                <label class="flex flex-col gap-1.5">
                    <span class="text-sm font-medium">{m.notifications_col_event()}</span>
                    <select class="select select-sm" value={filter.event} onchange={(e) => setFilter('event', e.currentTarget.value)}>
                        <option value="">{m.notifications_filter_any()}</option>
                        {#each NOTIFICATION_EVENTS as ev (ev)}
                            <option value={ev}>{eventLabel(ev)}</option>
                        {/each}
                    </select>
                </label>
                {#if filtered}
                    <a class="btn btn-ghost btn-sm" href={resolve('admin/settings/notifications')}>{m.notifications_filter_clear()}</a>
                {/if}
            </div>

            {#if resendResult?.error}
                <Alert type="error" message={resendResult.error} />
            {:else if resendResult?.ok}
                <Alert type="success" message={m.notifications_resent()} />
            {/if}

            {#if !activity}
                <Alert type="error" message={m.notifications_log_failed()} />
            {:else if activity.deliveries.length === 0}
                <EmptyState
                    icon={InboxIcon}
                    title={filtered ? m.notifications_log_empty_filtered() : m.notifications_log_empty()}
                />
            {:else}
                <div class="overflow-x-auto">
                    <table class="table table-sm">
                        <thead>
                            <tr>
                                <th>{m.notifications_col_when()}</th>
                                <th>{m.notifications_col_event()}</th>
                                <th>{m.notifications_col_channel()}</th>
                                <th>{m.notifications_col_recipient()}</th>
                                <th>{m.notifications_col_status()}</th>
                                <th><span class="sr-only">{m.notifications_resend()}</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each activity.deliveries as d (d.id)}
                                <tr>
                                    <td class="whitespace-nowrap text-xs">{when(d.created_at)}</td>
                                    <td>
                                        <div class="text-sm">{eventLabel(d.event)}</div>
                                        {#if d.sop_id && d.sop_title}
                                            <a class="link text-xs" href={resolve(`sops/${d.sop_id}`)}>
                                                {d.sop_title}{d.version ? ` · v${d.version}` : ''}
                                            </a>
                                        {/if}
                                    </td>
                                    <td>{channelLabel(d.channel)}</td>
                                    <td class="text-sm">{recipientText(d.recipient_name, d.recipient_kind === 'channel' ? '' : d.recipient, d.channel)}</td>
                                    <td>
                                        <div class="flex flex-wrap items-center gap-2">
                                            <span class="{statusBadge(d.status)} badge-sm whitespace-nowrap">{statusLabel(d.status)}</span>
                                            {#if d.attempts > 1}
                                                <span class="text-xs text-base-content/70">{m.notifications_attempts({ count: String(d.attempts) })}</span>
                                            {/if}
                                        </div>
                                        {#if d.status === 'retrying' && d.next_attempt_at}
                                            <div class="text-xs text-base-content/70">{m.notifications_next_try({ when: when(d.next_attempt_at) })}</div>
                                        {/if}
                                        {#if d.last_error}
                                            <div class="max-w-md break-words font-mono text-xs text-base-content/70">
                                                {d.status === 'cancelled' ? reasonLabel(d.last_error) : d.last_error}
                                            </div>
                                        {/if}
                                    </td>
                                    <td class="text-right">
                                        {#if d.status === 'dead' || d.status === 'cancelled'}
                                            <form method="POST" action="?/resend" use:enhance>
                                                <input type="hidden" name="id" value={d.id} />
                                                <DemoLocked locked={data.demo}>
                                                    <button type="submit" class="btn btn-ghost btn-sm">
                                                        <RotateCcwIcon class="size-4" />
                                                        {m.notifications_resend()}
                                                    </button>
                                                </DemoLocked>
                                            </form>
                                        {/if}
                                    </td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
                {#if pages > 1}
                    <div class="flex items-center justify-between gap-3 text-sm">
                        <span class="text-base-content/70">
                            {m.notifications_page_of({ page: String(filter.page), pages: String(pages) })}
                        </span>
                        <div class="join">
                            {#if filter.page > 1}
                                <a class="btn btn-sm join-item" href={pageHref(filter.page - 1)}>{m.notifications_page_prev()}</a>
                            {/if}
                            {#if filter.page < pages}
                                <a class="btn btn-sm join-item" href={pageHref(filter.page + 1)}>{m.notifications_page_next()}</a>
                            {/if}
                        </div>
                    </div>
                {/if}
            {/if}
        </div>
    </Card>
</div>
