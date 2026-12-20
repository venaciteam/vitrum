// Petites modifications au lieu d'un grand remplacement (src/textdiff.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChangeSet, Text } from '@codemirror/state';
import { editBookmark, findBookmarks, placeBookmark } from '../src/bookmarks.ts';
import { textChanges } from '../src/textdiff.ts';

function applied(old, changes) {
  let out = '';
  let at = 0;
  for (const c of changes) {
    assert.ok(c.from >= at && c.to >= c.from, 'modifications dans l’ordre, sans chevauchement');
    out += old.slice(at, c.from) + c.insert;
    at = c.to;
  }
  return out + old.slice(at);
}

/** Les modifications, telles que l'éditeur les applique. */
function inEditor(old, next) {
  const set = ChangeSet.of(textChanges(old, next), old.length);
  assert.equal(set.apply(Text.of(old.split('\n'))).toString(), next);
  return set;
}

const NOTE = Array.from({ length: 60 }, (_, i) => `Paragraphe ${i + 1}.`).join('\n\n');

test('cas simples', () => {
  assert.deepEqual(textChanges('a\nb', 'a\nb'), []);
  assert.deepEqual(textChanges('', 'a'), [{ from: 0, to: 0, insert: 'a' }]);
  assert.deepEqual(textChanges('a', ''), [{ from: 0, to: 1, insert: '' }]);
  assert.deepEqual(textChanges('un\ndeux\ntrois', 'un\ndeux !\ntrois'), [{ from: 7, to: 7, insert: ' !' }]);
  assert.deepEqual(textChanges('- [ ] a\n- [ ] b', '- [ ] a\n- [x] b'), [{ from: 11, to: 12, insert: 'x' }]);
});

test('marque-page déplacé : ce qui est entre l’ancien et le nouveau ne bouge pas', () => {
  const before = placeBookmark(NOTE, 11, 'main').text;
  const after = placeBookmark(before, 101, 'main').text;
  const changes = textChanges(before, after);
  assert.equal(changes.length, 2);
  assert.ok(changes.every((c) => c.to - c.from <= '%%📌%%'.length));
  const set = inEditor(before, after);
  // Chaque début de ligne (curseur, haut de l'écran, repli) reste sur sa ligne.
  const was = Text.of(before.split('\n'));
  const is = Text.of(after.split('\n'));
  for (let n = 1; n <= was.lines; n++) assert.equal(is.lineAt(set.mapPos(was.line(n).from, -1)).number, n);
});

test('marque-page déplacé d’une ligne à la suivante, ou vers le haut', () => {
  const text = '- %%📌%%un\n- deux\n- trois';
  const down = placeBookmark(text, 2, 'main').text;
  assert.equal(down, '- un\n- %%📌%%deux\n- trois');
  assert.equal(textChanges(text, down).length, 2);
  inEditor(text, down);
  assert.equal(textChanges(down, text).length, 2);
  inEditor(down, text);
});

test('repère devenu principal : l’ancien principal s’en va, rien d’autre ne change', () => {
  let text = placeBookmark(NOTE, 11, 'main').text;
  text = placeBookmark(text, 101, 'mark').text;
  const next = editBookmark(text, findBookmarks(text).find((b) => b.kind === 'mark'), { kind: 'main' });
  assert.equal(textChanges(text, next).length, 2);
  inEditor(text, next);
});

test('un emoji n’est jamais coupé en deux', () => {
  // 📌 et 🚩 commencent par la même moitié ; 📌 et U+1F8CC finissent par la même.
  const twin = '\u{1F8CC}';
  assert.equal(twin[1], '📌'[1]);
  for (const [a, b] of [['x📌y', 'x🚩y'], ['x📌y', `x${twin}y`], ['x📌y', 'x📌📌y']]) {
    assert.equal(textChanges(a, b).length, 1);
    for (const c of textChanges(a, b)) {
      assert.ok(c.insert.isWellFormed(), JSON.stringify(c));
      assert.ok(a.slice(c.from, c.to).isWellFormed(), JSON.stringify(c));
    }
    inEditor(a, b);
  }
});

test('autre application : deux endroits éloignés modifiés, lignes ajoutées et retirées', () => {
  const lines = NOTE.split('\n');
  lines[4] += ' Corrigé.';
  lines.splice(20, 2);
  lines.splice(90, 0, 'Ajout 1', 'Ajout 2');
  const next = lines.join('\n');
  assert.equal(textChanges(NOTE, next).length, 3);
  inEditor(NOTE, next);
});

test('note réécrite : un seul remplacement', () => {
  const a = Array.from({ length: 3000 }, (_, i) => `ancienne ${i}`).join('\n');
  const b = Array.from({ length: 3000 }, (_, i) => `${i} nouvelle`).join('\n');
  assert.equal(textChanges(a, b).length, 1);
  inEditor(a, b);
});

test('textes tirés au hasard : le résultat est toujours exact', () => {
  let seed = 42;
  const rand = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const words = ['', 'a', 'b', 'ab', '%%📌%%a', '%%🚩%%a', '📌', '🚩', '# b'];
  const text = () => Array.from({ length: rand(12) }, () => words[rand(words.length)]).join('\n');
  for (let i = 0; i < 5000; i++) {
    const a = text();
    const b = text();
    assert.equal(applied(a, textChanges(a, b)), b);
    inEditor(a, b);
  }
});
