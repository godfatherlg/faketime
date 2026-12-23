import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/**
 * Guards Chinese UI translations:
 * - every literal (including string-literal ternaries) passed to tt/ttf exists in UI_ZH,
 * - no dead UI_ZH keys accumulate,
 * - placeholders `{name}` in keys and translations match.
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const i18nPath = join(root, 'src', 'i18n.ts');
const source = ts.createSourceFile(
    i18nPath,
    readFileSync(i18nPath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
);

const translated = new Map();
const duplicateKeys = [];
source.forEachChild((node) => {
    if (!ts.isVariableStatement(node)) return;
    for (const declaration of node.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.name.text !== 'UI_ZH') continue;
        if (!declaration.initializer || !ts.isObjectLiteralExpression(declaration.initializer)) continue;
        for (const property of declaration.initializer.properties) {
            if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.initializer)) continue;
            const name = property.name;
            const key = ts.isIdentifier(name) ? name.text : ts.isStringLiteral(name) ? name.text : null;
            if (key === null) continue;
            if (translated.has(key)) duplicateKeys.push(key);
            translated.set(key, property.initializer.text);
        }
    }
});

const files = [
    join(root, 'main.ts'),
    ...readdirSync(join(root, 'src'))
        .filter((name) => name.endsWith('.ts') && !name.endsWith('.d.ts'))
        .map((name) => join(root, 'src', name)),
];

const used = new Map();
const collectStringLiterals = (node, cb) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) cb(node.text);
    else if (ts.isConditionalExpression(node)) {
        collectStringLiterals(node.whenTrue, cb);
        collectStringLiterals(node.whenFalse, cb);
    }
};

for (const file of files) {
    const parsed = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
    );
    const visit = (node) => {
        if (ts.isCallExpression(node)
            && ts.isIdentifier(node.expression)
            && (node.expression.text === 'tt' || node.expression.text === 'ttf')
            && node.arguments.length > 0) {
            const at = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
            collectStringLiterals(node.arguments[0], (key) => {
                if (!used.has(key)) used.set(key, `${file}:${at.line + 1}`);
            });
        }
        node.forEachChild(visit);
    };
    visit(parsed);
}

const placeholders = (text) => new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
const missing = [...used].filter(([key]) => !translated.has(key));
const unused = [...translated.keys()].filter((key) => !used.has(key));
const placeholderMismatch = [];
for (const [key, zh] of translated) {
    if (!used.has(key)) continue;
    const a = placeholders(key);
    const b = placeholders(zh);
    if (a.size !== b.size || [...a].some((name) => !b.has(name))) {
        placeholderMismatch.push(`${key} -> ${zh}`);
    }
}

if (missing.length > 0 || unused.length > 0 || placeholderMismatch.length > 0 || duplicateKeys.length > 0) {
    if (missing.length > 0) {
        console.error('Missing UI_ZH entries (they would fall back to English):');
        for (const [key, at] of missing) console.error(`  ${key}\n    ${at}`);
    }
    if (unused.length > 0) {
        console.error('Unused UI_ZH entries (remove or use them):');
        for (const key of unused) console.error(`  ${key}`);
    }
    if (placeholderMismatch.length > 0) {
        console.error('Placeholder mismatch between English key and Chinese translation:');
        for (const line of placeholderMismatch) console.error(`  ${line}`);
    }
    if (duplicateKeys.length > 0) console.error(`Duplicate UI_ZH keys: ${duplicateKeys.join(', ')}`);
    process.exit(1);
}

console.log(`i18n: ${used.size} UI strings, all translated (0 unused, placeholders OK).`);
