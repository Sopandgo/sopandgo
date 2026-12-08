export interface ComboboxOption {
    value: string;
    label: string;
    /** Second line under the label, e.g. an email and a role. Searched too. */
    description?: string;
    /** Short text at the end of the option, e.g. a role or "Can't sign". */
    hint?: string;
    /** Extra text to match against (ids, emails, raw keys). */
    keywords?: string[];
}

/**
 * The options a Combobox lists for what was typed: those whose label, value,
 * description, hint or keywords contain it (case ignored), at most `limit` of
 * them, plus how many matched in all so the list can say there are more.
 */
export function matchOptions<T extends ComboboxOption>(options: T[], query: string, limit: number) {
    const q = query.trim().toLowerCase();
    const found = q
        ? options.filter((o) =>
              [o.label, o.value, o.description ?? '', o.hint ?? '', ...(o.keywords ?? [])].some((text) =>
                  text.toLowerCase().includes(q)
              )
          )
        : options;
    return { shown: found.slice(0, limit), total: found.length };
}
