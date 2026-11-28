// @vitest-environment happy-dom

// ```hive had no prismjs grammar: the fence picker offered it (EXTRA_LANGS),
// but the editor rendered it plain while the deck views (md2slides) coloured
// the same block by borrowing the sql grammar in HLJS_ALIASES. The fix
// injects the SQL dialects / shell aliases as real prism aliases; these tests
// pin both halves of the contract — alias resolution everywhere, and a load
// that leaves the base grammar usable for tokenizing.

import { describe, expect, it } from 'vitest';
import prism, { loadLanguage, transformAliasToOrigin } from '../index';
import { loadedLanguages } from '../loadLanguage';

describe('sql dialect / shell aliases borrow a base grammar', () => {
    it('resolves SQL dialects to sql, jshell to java, pwsh/ps1 to powershell', () => {
        expect(
            transformAliasToOrigin(['hive', 'hiveql', 'hql', 'sparksql', 'mysql', 'psql', 'tsql']),
        ).toEqual(['sql', 'sql', 'sql', 'sql', 'sql', 'sql', 'sql']);
        expect(transformAliasToOrigin(['jshell'])).toEqual(['java']);
        expect(transformAliasToOrigin(['pwsh', 'ps1'])).toEqual(['powershell', 'powershell']);
    });

    it('loadLanguage(`hive`) loads the sql grammar the renderer tokenizes with', async () => {
        await expect(loadLanguage('hive')).resolves.toBeDefined();

        // update() gates highlighting on
        // `loadedLanguages.has(transformAliasToOrigin(lang))` — both halves
        // must hold for ```hive, and Prism.highlight must accept the grammar.
        expect(loadedLanguages.has('sql')).toBe(true);
        expect(prism.languages.sql).toBeTruthy();
        const html = prism.highlight('SELECT count(*) FROM src;', prism.languages.sql, 'sql');
        expect(html).toContain('keyword');
    });

    it('leaves unknown languages alone (passthrough, no accidental alias)', () => {
        expect(transformAliasToOrigin(['nosuchlang'])).toEqual(['nosuchlang']);
    });
});
