<script lang="ts">
    import type { SOPAsset } from '#lib/sdk/types.js';
    import { renderSopMarkdown } from '#lib/markdown/renderSop.js';

    interface Props {
        content?: string;
        assets?: SOPAsset[] | null;
        /**
         * Side-by-side draft preview: give the first element of each block an id
         * with this prefix, so the preview can scroll to the block under the caret.
         */
        blockIdPrefix?: string;
    }

    let { content = '', assets = [], blockIdPrefix }: Props = $props();

    const html = $derived(renderSopMarkdown(content, assets, blockIdPrefix));
</script>

<div class="prose max-w-none prose-headings:font-semibold">
    {@html html}
</div>
