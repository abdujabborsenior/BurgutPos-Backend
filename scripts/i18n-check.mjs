#!/usr/bin/env node
/**
 * i18n check — `npm run i18n:check`. The same file lives in the web app and in
 * the API; it tells them apart by their layout.
 *
 *   node scripts/i18n-check.mjs                          # the whole repo
 *   node scripts/i18n-check.mjs --only src/features/pos  # report one area
 *
 * Fails when Russian text would reach a person untranslated:
 *   unwrapped  a Russian literal outside t() (and outside the ignored places)
 *   missing    a key — t(), tk(), tRich(), tc() (`context|text`), a labels()
 *              map, the first form of plural() — with no translation
 *   params     a translation whose {placeholders} differ from its key
 *   conflict   one key translated differently in two shards
 *   script     Cyrillic letters inside an Uzbek (Latin) translation
 *   apostrophe ' ‘ ’ instead of ʻ (oʻ, gʻ) and ʼ (maʼlumot)
 * Lists t() calls with a computed key and keys nobody uses any more.
 *
 * A line holding the comment `i18n-ignore` is skipped: data, not interface text.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const root = resolve(option('--root') ?? '.');
const isApi = existsSync(join(root, 'src/common/i18n'));
const only = option('--only');

const ts = createRequire(join(root, 'package.json'))('typescript');

const DICT_DIR = join(root, isApi ? 'src/common/i18n/uz' : 'src/i18n/uz');
const SKIP_DIRS = isApi
  ? ['src/common/i18n', 'src/database/seeds', 'src/database/migrations']
  : ['src/i18n'];
/** Calls whose Russian arguments are not interface text. */
const SKIP_CALLS = isApi
  ? /^(console\.\w+|(this\.)?logger\.\w+|Logger\.\w+|(this\.)?audit\.\w+|inRussian|describe|it|test)$/
  : /^(console\.\w+)$/;
const CYRILLIC = /[А-Яа-яЁё]/;

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const rel = relative(root, path);
    if (SKIP_DIRS.some((skip) => rel === skip || rel.startsWith(`${skip}/`))) continue;
    if (statSync(path).isDirectory()) walk(path, files);
    else if (/\.tsx?$/.test(name) && !/\.(spec|test|d)\.ts$/.test(name)) files.push(path);
  }
  return files;
}

const parse = (path) =>
  ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

const literalText = (node) =>
  node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : undefined;

const problems = {
  unwrapped: [],
  dynamic: [],
  missing: [],
  params: [],
  conflict: [],
  script: [],
  apostrophe: [],
};
const notes = { dynamic: [] };
const KEY_CALLS = new Set(['t', 'tOptional', 'tk', 'tRich']);

// ── The dictionary ──────────────────────────────────────────────────────────
const dictionary = new Map(); // key → { value, shard }

for (const name of readdirSync(DICT_DIR)) {
  if (name === 'index.ts' || !name.endsWith('.ts')) continue;
  const visit = (node) => {
    if (ts.isPropertyAssignment(node)) {
      const key =
        literalText(node.name) ?? (ts.isIdentifier(node.name) ? node.name.text : undefined);
      const value = literalText(node.initializer);
      if (key !== undefined && value !== undefined) {
        const previous = dictionary.get(key);
        if (previous && previous.value !== value) {
          problems.conflict.push(
            `«${key}»: ${previous.shard} «${previous.value}» ≠ ${name} «${value}»`,
          );
        }
        dictionary.set(key, { value, shard: name });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(join(DICT_DIR, name)));
}

const placeholders = (text) =>
  [...text.matchAll(/\{(\w+)\}/g)]
    .map((match) => match[1])
    .sort()
    .join(',');
for (const [key, { value, shard }] of dictionary) {
  if (placeholders(key) !== placeholders(value))
    problems.params.push(`${shard}: «${key}» → «${value}»`);
  if (CYRILLIC.test(value)) problems.script.push(`${shard}: «${key}» → «${value}»`);
  if (/['‘’`]/.test(value)) problems.apostrophe.push(`${shard}: «${key}» → «${value}»`);
}

// ── The code ────────────────────────────────────────────────────────────────
const used = new Set();
const files = walk(join(root, 'src'));

for (const path of files) {
  const rel = relative(root, path);
  const report = !only || rel.startsWith(only);
  const source = parse(path);
  const lines = source.text.split('\n');
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart()).line;
  const ignored = (node) =>
    lines[lineOf(node)].includes('i18n-ignore') || lines[lineOf(node) - 1]?.includes('i18n-ignore');
  const where = (node) => `${rel}:${lineOf(node) + 1}`;

  const need = (key, node) => {
    used.add(key);
    if (report && !dictionary.has(key)) problems.missing.push(`${where(node)} «${key}»`);
  };

  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(source);
      if (SKIP_CALLS.test(name)) return;
      if (KEY_CALLS.has(name)) {
        const [first, ...rest] = node.arguments;
        const key = literalText(first);
        if (key !== undefined) need(key, first);
        else if (first) {
          if (report && !ignored(node)) notes.dynamic.push(where(node));
          visit(first);
        }
        rest.forEach(visit);
        return;
      }
      if (name === 'tc') {
        const [context, text, ...rest] = node.arguments;
        const contextText = literalText(context);
        const key = literalText(text);
        if (contextText !== undefined && key !== undefined) need(`${contextText}|${key}`, text);
        else if (report && !ignored(node)) notes.dynamic.push(where(node));
        rest.forEach(visit);
        return;
      }
      const map = node.arguments[0];
      if (name === 'labels' && map && ts.isObjectLiteralExpression(map)) {
        for (const property of map.properties) {
          const key = ts.isPropertyAssignment(property)
            ? literalText(property.initializer)
            : undefined;
          if (key !== undefined) need(key, property.initializer);
          else visit(property);
        }
        return;
      }
      const forms = node.arguments[1];
      if (name === 'plural' && forms && ts.isArrayLiteralExpression(forms)) {
        visit(node.arguments[0]);
        const first = literalText(forms.elements[0]);
        if (first !== undefined) need(first, forms);
        return;
      }
    }
    let text = literalText(node);
    if (text === undefined && ts.isTemplateExpression(node)) {
      text = node.head.text + node.templateSpans.map((span) => span.literal.text).join(' ');
    }
    if (text === undefined && ts.isJsxText(node)) text = node.text;
    if (text !== undefined && CYRILLIC.test(text) && report && !ignored(node)) {
      problems.unwrapped.push(`${where(node)} «${text.trim().replace(/\s+/g, ' ').slice(0, 90)}»`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

// ── Report ──────────────────────────────────────────────────────────────────
const SECTIONS = [
  ['unwrapped', 'Russian text outside t()'],
  ['missing', 'keys without a translation'],
  ['params', 'placeholders differ from the key'],
  ['conflict', 'one key, two translations'],
  ['script', 'Cyrillic inside an Uzbek (Latin) translation'],
  ['apostrophe', 'ASCII or curly apostrophe — use ʻ (oʻ, gʻ) and ʼ (maʼlumot)'],
];
const LIMIT = Number(option('--limit') ?? 300);
let failed = false;
for (const [name, title] of SECTIONS) {
  const list = [...new Set(problems[name])];
  if (!list.length) continue;
  failed = true;
  console.log(`\n✗ ${title}: ${list.length}`);
  for (const line of list.slice(0, LIMIT)) console.log(`  ${line}`);
  if (list.length > LIMIT) console.log(`  … and ${list.length - LIMIT} more`);
}
if (notes.dynamic.length) {
  console.log(`\n! t() with a computed key (its values must be keys too): ${notes.dynamic.length}`);
  for (const line of notes.dynamic.slice(0, LIMIT)) console.log(`  ${line}`);
}
const unused = only ? [] : [...dictionary.keys()].filter((key) => !used.has(key));
if (unused.length) {
  console.log(`\n! unused keys: ${unused.length}`);
  for (const key of unused.slice(0, LIMIT))
    console.log(`  «${key}» (${dictionary.get(key).shard})`);
}
console.log(
  `\n${failed ? '✗' : '✓'} ${isApi ? 'API' : 'web'}: ${files.length} files, ` +
    `${dictionary.size} translations, ${used.size} keys in use`,
);
process.exit(failed ? 1 : 0);
