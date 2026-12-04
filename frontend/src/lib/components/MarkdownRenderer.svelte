<script lang="ts">
    import type { SOPAsset } from '#lib/sdk/types.js';
    import { renderSopMarkdown } from '#lib/markdown/renderSop.js';

    interface Props {
        content?: string;
        assets?: SOPAsset[] | null;
    }

    let { content = '', assets = [] }: Props = $props();

    const html = $derived(renderSopMarkdown(content, assets));
</script>

<div class="prose max-w-none prose-headings:font-semibold">
    {@html html}
</div>
