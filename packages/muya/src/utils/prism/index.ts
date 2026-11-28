import Fuse from 'fuse.js';
import Prism from 'prismjs';
import { languages } from 'prismjs/components.js';
import { diagramLangs } from '../diagram/fence';
import initLoadLanguage, { loadedLanguages, transformAliasToOrigin } from './loadLanguage';

const prism = Prism;
window.Prism = Prism;
import('prismjs/plugins/keep-markup/prism-keep-markup');

// prismjs resolves a fence language to its grammar through `components`
// aliases, and its dependency loader resolves them too — so
// `loadLanguage('hive')` actually loads the base grammar. `components.languages`
// is a shared singleton and this module may be evaluated more than once
// (tests, HMR): add each alias only once — pushing duplicates makes the loader
// throw "c++ cannot be alias for both cpp and cpp".
function ensurePrismAliases(base: string, names: string[]) {
    const lang = (languages as Record<string, { alias?: string | string[] } | undefined>)[base];
    if (!lang)
        return;
    const alias = Array.isArray(lang.alias) ? [...lang.alias] : lang.alias ? [lang.alias] : [];
    for (const name of names) {
        if (!alias.includes(name))
            alias.push(name);
    }
    lang.alias = alias;
}

// prismjs ships C++ without a `c++`/`h++` alias, so fenced blocks tagged
// ```c++ never resolve to the cpp grammar and stay unhighlighted (#2910).
ensurePrismAliases('cpp', ['c++', 'h++']);

// prismjs has no grammars for the SQL dialects / shell aliases the fence
// picker offers (EXTRA_LANGS below), so ```hive rendered plain while the deck
// views colour the same blocks by borrowing the sql grammar (md2slides
// HLJS_ALIASES). Alias them to a base grammar and keep the two tables in
// lockstep — plsql is not folded because prismjs ships a real grammar for it.
ensurePrismAliases('sql', ['hive', 'hiveql', 'hql', 'sparksql', 'mysql', 'psql', 'tsql']);
ensurePrismAliases('java', ['jshell']);
ensurePrismAliases('powershell', ['pwsh', 'ps1']);

const langs: {
    name: string;
    [key: string]: string;
}[] = [];

for (const name of Object.keys(languages)) {
    const lang = languages[name];
    langs.push({
        name,
        ...lang,
    });
    if (lang.alias) {
        if (typeof lang.alias === 'string') {
            langs.push({
                name: lang.alias,
                ...lang,
            });
        }
        else if (Array.isArray(lang.alias)) {
            langs.push(
                ...lang.alias.map((a: string) => ({
                    name: a,
                    ...lang,
                })),
            );
        }
    }
}

// The fence picker's suggestion pool must cover more than Prism grammars:
//   • diagram languages (utils/diagram/fence) — picking one converts the fence
//     into a diagram block (the #5060 machinery in codeBlockLanguageSelector);
//   • executable-language aliases (mdcode2run 语言族) that Prism has no grammar
//     for — the picker must still suggest them; execution reads the fence lang
//     directly, and the SQL-dialect/shell ones borrow a base grammar for
//     highlighting via ensurePrismAliases above.
const EXTRA_LANGS = ['pwsh', 'ps1', 'jshell', 'mysql', 'hive', 'hql', 'hiveql', 'sparksql'];
const knownLangNames = new Set(langs.map(lang => lang.name));
for (const name of [...diagramLangs(), ...EXTRA_LANGS]) {
    if (!knownLangNames.has(name)) {
        knownLangNames.add(name);
        langs.push({ name });
    }
}

const loadLanguage = initLoadLanguage(Prism);

function search(text: string) {
    if (!text || typeof text !== 'string')
        return [];

    const fuse = new Fuse(langs, {
        includeScore: true,
        keys: ['name', 'title', 'alias'],
    });

    return fuse.search(text).map(i => i.item).slice(0, 5);
}

// In LaTeX `\%` is an escaped literal percent, not a line comment, but
// prismjs's default latex `comment` token (`/%.*/`) swallows everything after
// it. Require the `%` to not follow a backslash so `\%` highlights as a normal
// control sequence (#3037). tex/context alias the same grammar object, so this
// one override covers all three.
export function patchLatexEscapedPercent(prismInstance: typeof Prism) {
    const latex = prismInstance.languages.latex as { comment?: unknown } | undefined;
    if (latex?.comment)
        latex.comment = { pattern: /(^|[^\\])%.*/, lookbehind: true };
}

// pre load latex and yaml and html for `math block` \ `front matter` and `html block`
loadLanguage('latex').then(() => patchLatexEscapedPercent(prism));
loadLanguage('yaml');

export { walkTokens } from './walkToken';
export { loadedLanguages, loadLanguage, search, transformAliasToOrigin };
export default prism;
