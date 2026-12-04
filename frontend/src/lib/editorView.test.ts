import { describe, expect, it } from 'vitest';
import { editorViewCookieAssignment, editorViewCookieName, editorViewFromCookie } from './editorView';

describe('editor view cookie', () => {
	it('reads side by side only from an explicit split cookie', () => {
		expect(editorViewFromCookie(undefined)).toBe('edit');
		expect(editorViewFromCookie('split')).toBe('split');
		expect(editorViewFromCookie('edit')).toBe('edit');
		expect(editorViewFromCookie('preview')).toBe('edit');
		expect(editorViewFromCookie('SPLIT')).toBe('edit');
	});

	it('writes a non-httpOnly cookie like tz and theme', () => {
		expect(editorViewCookieName).toBe('editor_view');
		expect(editorViewCookieAssignment('split', false)).toBe(
			'editor_view=split; Path=/; Max-Age=34560000; SameSite=Lax'
		);
		expect(editorViewCookieAssignment('edit', true)).toBe(
			'editor_view=edit; Path=/; Max-Age=34560000; SameSite=Lax; Secure'
		);
	});
});
