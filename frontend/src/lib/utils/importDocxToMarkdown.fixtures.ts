/**
 * Mammoth HTML for Word tables, shared by the import tests and the table model tests
 * (`src/lib/markdown/tables.test.ts`), so both check the same shapes.
 */
export const wordTableHtml = {
	/** No header row in Word: the first row becomes the header. */
	headerless: `
			<p>Intro</p>
			<table><tbody>
				<tr><td>One</td><td>Two</td></tr>
				<tr><td>Three</td><td>Four</td></tr>
			</tbody></table>
			<p>Outro</p>
		`,
	/** Word puts paragraphs inside cells. */
	paragraphCells: `
			<table><tbody>
				<tr><td><p>DESCRIPTION</p></td><td><p>DEFINITION</p></td></tr>
				<tr><td><p>Catastrophic (5)</p></td><td><p>Results to death</p></td></tr>
			</tbody></table>
		`,
	/** A table with a real header row. */
	withHeader: `
			<table>
				<thead><tr><th>A</th><th>B</th></tr></thead>
				<tbody><tr><td>1</td><td>2</td></tr></tbody>
			</table>
		`
};
