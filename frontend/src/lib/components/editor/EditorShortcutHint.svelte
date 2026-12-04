<script lang="ts">
    import { onMount } from 'svelte';
    import { browserIsApple, shortcutKeys, shortcutLabel } from '#lib/markdown/toolbar.js';
    import * as m from '#lib/paraglide/messages.js';

    /* The keyboard shortcuts, in the status line under the draft textarea. Hidden on phones. */
    let apple = $state(false);
    onMount(() => {
        apple = browserIsApple();
    });

    const key = (k: string | undefined) => shortcutLabel(k ?? '', apple, m.editor_key_ctrl());
    const hints = $derived([
        { keys: [key(shortcutKeys.bold)], label: m.editor_toolbar_bold() },
        { keys: [key(shortcutKeys.italic)], label: m.editor_toolbar_italic() },
        { keys: [key(shortcutKeys.link)], label: m.editor_toolbar_link() },
        { keys: [key(shortcutKeys.indent), key(shortcutKeys.outdent)], label: m.editor_shortcut_indent() }
    ]);
</script>

<p class="hidden flex-wrap items-center gap-x-2 gap-y-1 text-xs text-base-content/70 sm:flex">
    {#each hints as hint, i (hint.label)}
        {#if i > 0}<span aria-hidden="true">·</span>{/if}
        <span class="inline-flex items-center gap-1">
            {#each hint.keys as k, j (k)}
                {#if j > 0}<span aria-hidden="true">/</span>{/if}
                <kbd class="kbd kbd-xs">{k}</kbd>
            {/each}
            {hint.label}
        </span>
    {/each}
</p>
