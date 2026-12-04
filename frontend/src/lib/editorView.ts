/**
 * The draft editor's tabs. Side by side exists only from the `xl` breakpoint;
 * below it the side-by-side CSS does not apply and the layout is Edit.
 */
export type EditorTab = 'edit' | 'split' | 'preview';

/** The remembered choice: Preview is never remembered. */
export type EditorView = Exclude<EditorTab, 'preview'>;

/**
 * Non-httpOnly cookie with the editor view chosen in this browser, so the server
 * renders the draft page in that layout without a jump. No security meaning.
 */
export const editorViewCookieName = 'editor_view';

/** Match the locale, theme and tz cookie lifetime (400 days). */
export const editorViewCookieMaxAge = 60 * 60 * 24 * 400;

/** Tailwind's `xl` breakpoint, where Side by side is offered. */
export const sideBySideMediaQuery = '(min-width: 80rem)';

/** Only an explicit `split` cookie opens side by side. */
export function editorViewFromCookie(value: string | undefined): EditorView {
	return value === 'split' ? 'split' : 'edit';
}

/** `document.cookie` assignment that remembers the editor view. */
export function editorViewCookieAssignment(view: EditorView, secure: boolean): string {
	const secureAttr = secure ? '; Secure' : '';
	return `${editorViewCookieName}=${view}; Path=/; Max-Age=${editorViewCookieMaxAge}; SameSite=Lax${secureAttr}`;
}
