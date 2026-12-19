// Clés des lignes repliées (src/foldkeys.ts) : elles doivent survivre aux modifications.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foldLineText, keysForLines, linesForKeys } from '../src/foldkeys.ts';

test('une case cochée ou décochée garde sa clé, le retrait aussi', () => {
  assert.equal(foldLineText('- [x] Tester'), '- [ ] Tester');
  assert.equal(foldLineText('\t- [X] Sous-tâche'), '- [ ] Sous-tâche');
  assert.equal(foldLineText('> - [x] Dans une citation'), '> - [ ] Dans une citation');
  assert.equal(foldLineText('1. [x] Numérotée'), '1. [ ] Numérotée');
  assert.equal(foldLineText('## Titre  '), '## Titre');
  assert.equal(foldLineText('- puce [x]'), '- puce [x]');
});

test('le pli suit sa ligne quand le texte change ailleurs', () => {
  const before = '# A\n\n## B\ntexte\n- [ ] Tâche\n\t- [ ] Sous';
  const keys = keysForLines(before, [3, 5]);
  const after = '# A\nligne ajoutée\n\n## B\ntexte\n- [x] Tâche\n\t- [ ] Sous';
  assert.deepEqual(linesForKeys(after, keys), [4, 6]);
});

test('deux lignes identiques restent distinctes', () => {
  const text = '# Jour 1\n## Notes\nx\n# Jour 2\n## Notes\ny';
  const keys = keysForLines(text, [5]);
  assert.deepEqual(keys, ['1:## Notes']);
  assert.deepEqual(linesForKeys(text, keys), [5]);
  assert.deepEqual(linesForKeys('Intro\n' + text, keys), [6]);
});

test('une ligne disparue ne replie rien', () => {
  assert.deepEqual(linesForKeys('# Autre', ['0:## Supprimé']), []);
  assert.deepEqual(keysForLines('# A', []), []);
});

test('un marque-page posé sur une ligne repliée ne change pas sa clé', () => {
  assert.equal(foldLineText('## %%📌%%Titre'), '## Titre');
  assert.equal(foldLineText('- [x] %%🚩 à revoir%%Tâche'), '- [ ] Tâche');
  const before = '# A\n## Titre\ntexte';
  const after = '# A\n## %%📌 reprendre%%Titre\ntexte';
  assert.deepEqual(linesForKeys(after, keysForLines(before, [2])), [2]);
});
