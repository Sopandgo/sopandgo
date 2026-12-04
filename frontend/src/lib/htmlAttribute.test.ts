import { describe, expect, it } from 'vitest';
import { escapeAttribute, escapeHtml } from './htmlAttribute';

describe('escapeHtml', () => {
    it('escapes text for HTML content and double-quoted attributes', () => {
        expect(escapeHtml('a < b & "c" > d')).toBe('a &lt; b &amp; &quot;c&quot; &gt; d');
        expect(escapeHtml('&lt;')).toBe('&amp;lt;');
    });

    it('is what escapeAttribute does', () => {
        expect(escapeAttribute('"x" & <y>')).toBe('&quot;x&quot; &amp; &lt;y&gt;');
    });
});
