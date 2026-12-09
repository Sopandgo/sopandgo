import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('supported locales', () => {
    it('matches Paraglide language tags to i18n/supported-locales.json', () => {
        const listPath = resolve(process.cwd(), '../i18n/supported-locales.json');
        const settingsPath = resolve(process.cwd(), 'project.inlang/settings.json');
        const supported = JSON.parse(readFileSync(listPath, 'utf8')) as string[];
        const settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as { locales: string[] };
        expect(settings.locales).toEqual(supported);
        expect(supported).toEqual(['en', 'de', 'fr', 'es', 'pt', 'zh', 'it', 'nl', 'pl', 'ja', 'ko', 'tr', 'sv', 'cs', 'sk']);
    });

    // A missing key silently shows English, so nothing else catches it.
    it('translates every English message into every locale', () => {
        const supported = JSON.parse(readFileSync(resolve(process.cwd(), '../i18n/supported-locales.json'), 'utf8')) as string[];
        const keys = (locale: string) =>
            Object.keys(JSON.parse(readFileSync(resolve(process.cwd(), `messages/${locale}.json`), 'utf8')) as object)
                .filter((key) => !key.startsWith('$'))
                .sort();
        const english = keys('en');
        for (const locale of supported) {
            const own = keys(locale);
            expect({ locale, missing: english.filter((key) => !own.includes(key)) }).toEqual({ locale, missing: [] });
            expect({ locale, extra: own.filter((key) => !english.includes(key)) }).toEqual({ locale, extra: [] });
        }
    });
});
