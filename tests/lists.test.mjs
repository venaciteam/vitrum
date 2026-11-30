// Touche Entrée dans les listes, les tâches et les citations (src/lists.ts).
// « | » marque le curseur. Lancer : npm test (Node 22.18 ou plus récent).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { continueMarkup } from '../src/lists.ts';

/** Texte après Entrée, ou null si la commande laisse faire le retour ordinaire. */
function enter(source, config = {}) {
  const cursors = [];
  let doc = '';
  for (const c of source) {
    if (c === '|') cursors.push(doc.length);
    else doc += c;
  }
  let state = EditorState.create({
    doc,
    selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))),
    extensions: [EditorState.allowMultipleSelections.of(true), EditorState.readOnly.of(!!config.readOnly)],
  });
  if (!continueMarkup({ state, dispatch: (tr) => (state = tr.state) })) return null;
  let out = state.doc.toString();
  for (const r of [...state.selection.ranges].reverse()) out = `${out.slice(0, r.head)}|${out.slice(r.head)}`;
  return out;
}

const cases = {
  'continue la liste': [
    ['- a|', '- a\n- |'],
    ['* a|', '* a\n* |'],
    ['+ a|', '+ a\n+ |'],
    ['-\ta|', '-\ta\n-\t|'],
    ['- a|\n- b', '- a\n- |\n- b'],
    ['- a |', '- a\n- |'],
    ['- a| b', '- a\n- |b'],
    ['- |a', '- \n- |a'],
    ['  - a|', '  - a\n  - |'],
    ['- a\n\t- b|', '- a\n\t- b\n\t- |'],
    ['- **a**|', '- **a**\n- |'],
  ],
  'continue les tâches': [
    ['- [ ] a|', '- [ ] a\n- [ ] |'],
    ['- [x] a|', '- [x] a\n- [ ] |'],
    ['- [/] a|', '- [/] a\n- [ ] |'],
    ['- [ ] a| b', '- [ ] a\n- [ ] |b'],
    ['- [ ] |a', '- [ ] \n- [ ] |a'],
    ['- [ ]| a', '- [ ] \n- [ ] |a'],
    ['- [ ] **gras**|', '- [ ] **gras**\n- [ ] |'],
    ['- a\n    - [ ] b|', '- a\n    - [ ] b\n    - [ ] |'],
    ['1. [ ] a|', '1. [ ] a\n2. [ ] |'],
    ['> - [ ] a|', '> - [ ] a\n> - [ ] |'],
    ['- [ ] a|', '- [ ] a\n- [ ] |'],
    ['- [a](b)|', '- [a](b)\n- |'],
  ],
  'listes espacées : pas de ligne vide ajoutée': [
    ['- a\n\n- b|', '- a\n\n- b\n- |'],
    ['- [ ] a\n\n- [ ] b\n- [ ] c|', '- [ ] a\n\n- [ ] b\n- [ ] c\n- [ ] |'],
  ],
  numéros: [
    ['1. a|', '1. a\n2. |'],
    ['9) a|', '9) a\n10) |'],
    ['1. a|\n2. b\n3. c', '1. a\n2. |\n3. b\n4. c'],
    ['1. a|\n   - x\n2. b', '1. a\n2. |\n   - x\n3. b'],
    ['1. a|\n\n2. b', '1. a\n2. |\n\n3. b'],
    ['1. a|\n1. b', '1. a\n2. |\n1. b'],
    ['1. a|\n2) b', '1. a\n2. |\n2) b'],
    ['1. a\n2. |\n3. b', '1. a\n|\n2. b'],
  ],
  'élément vide : sort de la liste': [
    ['- |', '|'],
    ['- [ ] |', '|'],
    ['- [ ]|', '|'],
    ['- [ ] a\n- [ ] |', '- [ ] a\n|'],
    ['- a\n- b\n- |', '- a\n- b\n|'],
    ['1. a\n2. |', '1. a\n|'],
    ['- a\n\n- |', '- a\n\n|'],
    ['> - a\n> - |', '> - a\n> |'],
    ['  - |', '|'],
  ],
  'élément vide imbriqué : remonte d’un niveau': [
    ['- a\n  - |', '- a\n- |'],
    ['- a\n\t- |', '- a\n- |'],
    ['- [ ] a\n\t- |', '- [ ] a\n- [ ] |'],
    ['- [x] a\n    - [ ] b\n    - [ ] |', '- [x] a\n    - [ ] b\n- [ ] |'],
    ['1. a\n   - |\n2. b', '1. a\n2. |\n3. b'],
    ['- a\n  - b\n    - |', '- a\n  - b\n  - |'],
    ['- a\n  suite\n  - |', '- a\n  suite\n- |'],
    ['- a\n\ntexte\n\n  - |', '- a\n\ntexte\n\n|'],
  ],
  citations: [
    ['> a|', '> a\n> |'],
    ['>a|', '>a\n> |'],
    ['> > a|', '> > a\n> > |'],
    ['> a\n> |', '> a\n> \n> |'],
    ['> a\n> \n> |', '> a\n|'],
    ['> [!note] Titre|', '> [!note] Titre\n> |'],
  ],
  'suite d’un élément : même retrait': [
    ['- a\n  suite|', '- a\n  suite\n  |'],
    ['\ttexte|', '\ttexte\n\t|'],
  ],
  'plusieurs curseurs': [['- a|\n- [ ] b|', '- a\n- |\n- [ ] b\n- [ ] |']],
  'retour ordinaire': [
    ['texte|', null],
    ['|- a', null],
    ['- |[ ] a', null],
    ['# Titre|', null],
    ['-a|', null],
    ['-|', null],
    ['2026.|', null],
    ['2026.a|', null],
    ['- - -|', null],
    ['***|', null],
    ['   |', null],
    ['- a\ntexte|', null],
    ['```\n- a|\n```', null],
    ['~~~\n- a|', null],
    ['- x\n  ```\n  - a|\n  ```', null],
    ['- ```\n  - a|\n  ```', null],
    ['---\ntags:\n  - a|\n---\n', null],
  ],
  'après un bloc de code ou les propriétés': [
    ['```\nx\n```\n- a|', '```\nx\n```\n- a\n- |'],
    ['```x```\n- a|', '```x```\n- a\n- |'],
    ['````\n```\n````\n- a|', '````\n```\n````\n- a\n- |'],
    ['---\na: b\n---\n- a|', '---\na: b\n---\n- a\n- |'],
    ['---\n- a|', '---\n- a\n- |'],
    ['<div>\n- [ ] a|', '<div>\n- [ ] a\n- [ ] |'],
  ],
};

for (const [name, list] of Object.entries(cases)) {
  test(name, () => {
    for (const [source, expected] of list) assert.equal(enter(source), expected, JSON.stringify(source));
  });
}

test('lecture seule : rien ne change', () => assert.equal(enter('- a|', { readOnly: true }), null));

test('texte sélectionné : retour ordinaire', () => {
  const state = EditorState.create({ doc: '- abc', selection: { anchor: 2, head: 4 } });
  assert.equal(continueMarkup({ state, dispatch: () => assert.fail() }), false);
});

test('grande note : rapide et toujours la bonne marque', () => {
  const doc = `${'- [ ] une tâche assez longue pour peser\n'.repeat(50000)}- [ ] a`;
  let state = EditorState.create({ doc, selection: { anchor: doc.length } });
  const start = performance.now();
  assert.ok(continueMarkup({ state, dispatch: (tr) => (state = tr.state) }));
  assert.ok(performance.now() - start < 250);
  assert.ok(state.doc.toString().endsWith('- [ ] a\n- [ ] '));
});
