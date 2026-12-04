import { marked, type Tokens } from 'marked';
import type { SOPAsset } from '#lib/sdk/types.js';
import { renderMarkedBlocks } from '#lib/markdown/previewBlocks.js';
import { sanitizeSopHtml } from '#lib/security/sanitizeSopHtml.js';
import { assetUrl, findAsset } from '#lib/sopAssets.js';
import * as m from '#lib/paraglide/messages.js';

/*
 * SOP Markdown to safe HTML, for the preview and the version page
 * (MarkdownRenderer). `assets/…` images become figures with the alt text as
 * their caption, and `assets/…` links (a linked PDF) point at the download
 * route, both through the same lookup as the editor (findAsset).
 */

function escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * `blockIdPrefix` (side-by-side draft preview) gives the first element of each
 * block an id with that prefix, so the preview can scroll to the caret's block.
 */
export function renderSopMarkdown(content: string, assets: SOPAsset[] | null | undefined, blockIdPrefix?: string): string {
    if (!content) return '';

    const renderer = new marked.Renderer();

    renderer.image = ({ href, text, title }) => {
        const safeHref = typeof href === 'string' ? href : '';

        // Match "assets/filename.png"
        if (safeHref.startsWith('assets/')) {
            // Same lookup as the Changes tab, so both show the same file
            const asset = findAsset(safeHref, assets);

            if (asset) {
                return `
                    <figure class="not-prose my-10 flex flex-col items-center">
                        <img
                            src="${assetUrl(asset)}"
                            alt="${escapeHtml(text || asset.file_name)}"
                            title="${escapeHtml(title || '')}"
                            class="rounded-box border border-base-300"
                        />
                        ${text ? `<figcaption class="mt-4 text-sm text-base-content/70 italic">${escapeHtml(m.figure_caption({ text }))}</figcaption>` : ''}
                    </figure>
                `;
            }
            console.warn(`Asset not found for: ${safeHref}`);
        }

        return `<img src="${escapeHtml(safeHref)}" alt="${escapeHtml(text || '')}" />`;
    };

    const defaultLink = marked.Renderer.prototype.link;
    renderer.link = function (this: typeof renderer, token: Tokens.Link) {
        const asset = token.href.startsWith('assets/') ? findAsset(token.href, assets) : undefined;
        return defaultLink.call(this, asset ? { ...token, href: assetUrl(asset) } : token);
    };

    const raw = blockIdPrefix
        ? renderMarkedBlocks(content, (tokens) => marked.parser(tokens, { renderer, async: false }), blockIdPrefix)
        : marked.parse(content, { renderer, async: false });
    return sanitizeSopHtml(typeof raw === 'string' ? raw : '');
}
