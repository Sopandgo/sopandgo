import { describe, expect, it, vi } from 'vitest';
import type { SOPAsset } from '#lib/sdk/types.js';
import { renderSopMarkdown } from './renderSop';

const pdf: SOPAsset = { id: '550e8400-e29b-41d4-a716-446655440000', file_name: 'sds sheet (1).pdf', content_hash: '', created_at: '' };
const png: SOPAsset = { id: '550e8400-e29b-41d4-a716-446655440001', file_name: 'gel.png', content_hash: '', created_at: '' };
const assets = [pdf, png];

describe('renderSopMarkdown', () => {
    it('points a link to an uploaded PDF at the download route', () => {
        const html = renderSopMarkdown('See [the SDS](assets/sds%20sheet%20%281%29.pdf "SDS").', assets);
        expect(html).toContain(`<a href="/api/assets/download?id=${pdf.id}" title="SDS">the SDS</a>`);
    });

    it('leaves web links as they are', () => {
        expect(renderSopMarkdown('[x](https://example.com/a)', assets)).toContain('<a href="https://example.com/a">x</a>');
    });

    it('shows an uploaded image as a figure with its caption', () => {
        const html = renderSopMarkdown('![Gel after the run](assets/gel.png)', assets);
        expect(html).toContain(`src="/api/assets/download?id=${png.id}"`);
        expect(html).toContain('<figcaption');
        expect(html).toContain('Gel after the run');
    });

    it('keeps quotes and angle brackets in a caption as text', () => {
        const html = renderSopMarkdown('![pH "below" <7>](assets/gel.png)', assets);
        expect(html).toContain('alt="pH &quot;below&quot; &lt;7&gt;"');
        expect(html).toContain('pH "below" &lt;7&gt;');
    });

    it('draws nothing for an image of an unknown file', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(renderSopMarkdown('![x](assets/missing.png)', assets)).not.toContain('src=');
        warn.mockRestore();
    });
});
