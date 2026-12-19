// Skill pour les assistants IA (skills/vitrum/SKILL.md) : format de la norme Agent Skills, et
// exemples de marque-pages conformes à ce que fait Vitrum (src/bookmarks.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { findBookmarks, markerText, placeBookmark, removeBookmark } from '../src/bookmarks.ts';

const skill = readFileSync(new URL('../skills/vitrum/SKILL.md', import.meta.url), 'utf8');

test('en-tête conforme à la norme Agent Skills', () => {
  const head = /^---\n([\s\S]*?)\n---\n/.exec(skill);
  assert.ok(head, 'en-tête YAML');
  const name = /^name: (.+)$/m.exec(head[1])?.[1];
  const description = /^description: (.+)$/m.exec(head[1])?.[1] ?? '';
  // Le nom : minuscules, chiffres, tirets, identique au dossier.
  assert.equal(name, 'vitrum');
  assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(description.length > 0 && description.length <= 1024, `description : ${description.length} caractères`);
  assert.ok(skill.split('\n').length < 500, 'moins de 500 lignes');
});

test('les marqueurs de la skill sont ceux de Vitrum', () => {
  assert.ok(skill.includes(markerText('main')));
  assert.ok(skill.includes(markerText('mark')));
  assert.ok(skill.includes(markerText('mark', 'à retravailler')));
});

test('les exemples de placement sont ceux que Vitrum produit', () => {
  const block = /\*\*Où les placer\*\*[\s\S]*?```\n([\s\S]*?)```/.exec(skill)?.[1];
  assert.ok(block, 'bloc d’exemples');
  const lines = block.trim().split('\n');
  assert.ok(lines.length >= 5);
  for (const line of lines) {
    const [b] = findBookmarks(line);
    assert.ok(b, `marqueur reconnu : ${line}`);
    const placed = placeBookmark(removeBookmark(line, b), 1, b.kind).text;
    assert.equal(findBookmarks(placed)[0].from, b.from, `même place que Vitrum : ${line}`);
  }
});
