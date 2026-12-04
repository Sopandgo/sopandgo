/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { checkDraft } from './checks';
import { htmlToSopMarkdown, pastedHtmlToSopMarkdown } from './htmlToMarkdown';

/** Problems the server would refuse the converted text for. */
function blocking(markdown: string) {
	return checkDraft(markdown).filter((c) => c.level === 'block');
}

describe('htmlToSopMarkdown', () => {
	it('writes headings, lists and bold the way the Word import does', () => {
		const md = htmlToSopMarkdown('<h1>Materials</h1><ul><li>Gloves</li><li><b>Goggles</b></li></ul>');
		expect(md).toBe('## Materials\n\n-   Gloves\n-   **Goggles**');
	});

	it('never writes a # title heading: every heading moves down one level, up to ######', () => {
		const md = htmlToSopMarkdown('<h1>A</h1><h2>B</h2><h3>C</h3><h4>D</h4><h5>E</h5><h6>F</h6>');
		expect(md).toBe('## A\n\n### B\n\n#### C\n\n##### D\n\n###### E\n\n###### F');
	});

	it('escapes text that would otherwise read as raw HTML', () => {
		const md = htmlToSopMarkdown('<p>Use the &lt;br&gt; tag and keep a &lt; 5 mL margin.</p>');
		expect(md).toBe('Use the \\<br> tag and keep a < 5 mL margin.');
		expect(blocking(md)).toEqual([]);
	});
});

describe('pastedHtmlToSopMarkdown', () => {
	it('returns null for HTML without structure, so the plain text is pasted', () => {
		expect(pastedHtmlToSopMarkdown('<meta charset="utf-8"><span style="color:red">Just a sentence.</span>')).toBeNull();
		expect(pastedHtmlToSopMarkdown('<p>One paragraph.</p><p>Another.</p>')).toBeNull();
	});

	it('converts headings, lists and bold from a web page', () => {
		const md = pastedHtmlToSopMarkdown(
			'<html><head><style>p{color:red}</style></head><body><!--StartFragment--><h2>Steps</h2><ol><li>Tare the balance.</li><li>Weigh <strong>8 g</strong> NaCl.</li></ol><!--EndFragment--></body></html>'
		);
		expect(md).toBe('### Steps\n\n1.  Tare the balance.\n2.  Weigh **8 g** NaCl.');
	});

	it('keeps allowed links, and only the text of links the server would refuse', () => {
		const md = pastedHtmlToSopMarkdown(
			'<p><b>See</b> <a href="https://example.org/sds">the SDS</a>, <a href="/wiki/PBS">PBS</a>, <a href="javascript:alert(1)">this</a> and <a href="mailto:lab@example.org">the lab</a>.</p>'
		)!;
		expect(md).toBe('**See** [the SDS](https://example.org/sds), PBS, this and [the lab](mailto:lab@example.org).');
		expect(blocking(md)).toEqual([]);
	});

	it('drops pasted images, which are not uploaded files', () => {
		const md = pastedHtmlToSopMarkdown(
			'<h1>Setup</h1><p>Before <img src="data:image/png;base64,AAAA" alt="x"> <img src="https://example.org/a.png" alt="photo">after</p>'
		)!;
		expect(md).toBe('## Setup\n\nBefore after');
	});

	it('reads Google Docs: no bold wrapper around everything, bold and italic spans', () => {
		const md = pastedHtmlToSopMarkdown(
			'<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234"><p dir="ltr"><span style="font-weight:400">Mix </span><span style="font-weight:700">gently</span><span style="font-style:italic"> twice</span></p></b>'
		);
		expect(md).toBe('Mix **gently** _twice_');
	});

	it('turns Word list paragraphs into lists', () => {
		const html = `<p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;</span></span><![endif]>Tare the balance.<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>2.<span>&nbsp;</span></span><![endif]>Weigh <b>8 g</b>.<o:p></o:p></p>
<p class=MsoNormal>Then:</p>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><span style='font-family:Symbol;mso-list:Ignore'>·<span>&nbsp;&nbsp;</span></span>Stir.</p>`;
		expect(pastedHtmlToSopMarkdown(html)).toBe('1.  Tare the balance.\n2.  Weigh **8 g**.\n\nThen:\n\n-   Stir.');
	});

	it('writes tables as pipe tables, never as kept HTML', () => {
		const md = pastedHtmlToSopMarkdown(
			'<table><tr><td>Reagent</td><td>Amount</td></tr><tr><td><p>NaCl</p><p>(solid)</p></td><td>8 g</td></tr></table>'
		)!;
		expect(md).toBe('| Reagent | Amount |\n| --- | --- |\n| NaCl (solid) | 8 g |');
		expect(blocking(md)).toEqual([]);
	});
});
