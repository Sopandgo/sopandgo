/** Escapes text for HTML content or a double-quoted HTML attribute. */
export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/** Escapes a value for a double-quoted HTML attribute. */
export const escapeAttribute = escapeHtml;
