// Marque-pages rangés dans la note (src/bookmarks.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookmarkExcerpt, cleanNote, editBookmark, findBookmarks, placeBookmark, placeableLine, removeBookmark } from '../src/bookmarks.ts';

const kinds = (text) => findBookmarks(text).map((b) => `${b.kind}:${b.line}:${b.note}`);

test('lecture des marqueurs', () => {
  const text = '# Titre\n\n%%📌%%La troisième.\n\n- %%🚩 à retravailler%%point\n';
  assert.deepEqual(kinds(text), ['main:3:', 'mark:5:à retravailler']);
  const [main] = findBookmarks(text);
  assert.equal(text.slice(main.from, main.to), '%%📌%%');
});

test('pas de marqueur dans le code, les propriétés ni les commentaires', () => {
  const text = [
    '---',
    'titre: "%%📌%%"',
    '---',
    '`%%📌%%` en code',
    '```',
    '%%🚩%%',
    '```',
    '%%',
    '%%🚩%% dans un commentaire',
    'vrai %%🚩%% repère',
  ].join('\n');
  assert.deepEqual(kinds(text), ['mark:10:']);
});

test('le principal se pose au début du contenu, après la syntaxe de la ligne', () => {
  const cases = [
    ['La troisième : une clé.', '%%📌%%La troisième : une clé.'],
    ['## Titre', '## %%📌%%Titre'],
    ['- point', '- %%📌%%point'],
    ['\t- [ ] tâche', '\t- [ ] %%📌%%tâche'],
    ['> citation', '> %%📌%%citation'],
    ['| a | b |', '| %%📌%%a | b |'],
    ['> [!note] Titre', '> [!note] Titre %%📌%%'],
    ['[^1]: note', '[^1]: %%📌%%note'],
  ];
  for (const [before, after] of cases) assert.equal(placeBookmark(before, 1, 'main').text, after);
});

test('le principal se déplace avec sa note, un repère s’ajoute', () => {
  let text = 'un\n\ndeux\n\ntrois';
  text = placeBookmark(text, 1, 'main').text;
  text = editBookmark(text, findBookmarks(text)[0], { note: 'reprendre ici' });
  assert.equal(text, '%%📌 reprendre ici%%un\n\ndeux\n\ntrois');
  const moved = placeBookmark(text, 5, 'main');
  assert.equal(moved.text, 'un\n\ndeux\n\n%%📌 reprendre ici%%trois');
  assert.equal(moved.line, 5);
  text = placeBookmark(moved.text, 3, 'mark').text;
  text = placeBookmark(text, 5, 'mark').text;
  assert.deepEqual(kinds(text), ['mark:3:', 'main:5:reprendre ici', 'mark:5:']);
  assert.equal(text.split('\n')[4], '%%📌 reprendre ici%%%%🚩%%trois');
  // Deuxième repère sur la même ligne : rien ne change.
  assert.equal(placeBookmark(text, 3, 'mark').text, text);
});

test('lignes où rien ne se pose : on remonte, ou on descend depuis une ligne vide', () => {
  const text = 'avant\n```\ncode\n```\n\naprès\n---\n';
  assert.equal(placeableLine(text, 3), 1);
  assert.equal(placeableLine(text, 4), 1);
  assert.equal(placeableLine(text, 5), 6);
  assert.equal(placeableLine(text, 7), 6);
  assert.equal(placeableLine('```\ncode\n```', 2), null);
  assert.equal(placeBookmark('- \n\ntexte', 1, 'main').line, 3);
});

test('retrait sans espace en trop', () => {
  const a = 'texte %%🚩%% suite';
  assert.equal(removeBookmark(a, findBookmarks(a)[0]), 'texte suite');
  const b = '> [!note] Titre %%📌%%\n> corps';
  assert.equal(removeBookmark(b, findBookmarks(b)[0]), '> [!note] Titre\n> corps');
  const c = '- %%🚩%%point';
  assert.equal(removeBookmark(c, findBookmarks(c)[0]), '- point');
});

test('repère promu principal : l’ancien principal s’en va', () => {
  const text = '%%📌%%un\n%%🚩 important%%deux';
  const mark = findBookmarks(text)[1];
  assert.equal(editBookmark(text, mark, { kind: 'main' }), 'un\n%%📌 important%%deux');
});

test('notes : une ligne, jamais de fermeture du commentaire', () => {
  assert.equal(cleanNote('  à   revoir\n demain '), 'à revoir demain');
  assert.equal(cleanNote('fini à 50%'), 'fini à 50% ');
  assert.equal(cleanNote('a %% b'), 'a % b');
  const text = placeBookmark('texte', 1, 'mark').text;
  const edited = editBookmark(text, findBookmarks(text)[0], { note: 'fini à 50%' });
  assert.deepEqual(kinds(edited), ['mark:1:fini à 50%']);
});

test('nom dans la liste : le texte de la ligne, sans syntaxe', () => {
  const text = '- %%🚩%%**Gras** et [[Note|alias]], ==surligné== %%caché%%';
  assert.equal(bookmarkExcerpt(text, 1), 'Gras et alias, surligné');
  assert.equal(bookmarkExcerpt('## %%📌%%Titre', 1), 'Titre');
  assert.equal(bookmarkExcerpt("%%📌%%L'énergie $E = mc^2$, coût 5 $", 1), "L'énergie E = mc^2, coût 5 $");
});
