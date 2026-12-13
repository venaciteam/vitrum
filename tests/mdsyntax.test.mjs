// Syntaxe d'Obsidian dans l'éditeur (src/mdsyntax.ts) : ==surlignage==, [[liens]], #tags.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GFM, parser } from '@lezer/markdown';
import { obsidianSyntax, parseHtmlTag, safeStyle } from '../src/mdsyntax.ts';

const md = parser.configure([GFM, ...obsidianSyntax]);

/** Nœuds `nom:texte` trouvés dans le source. */
function nodes(src, ...names) {
  const out = [];
  md.parse(src).iterate({
    enter: (n) => {
      if (names.includes(n.name)) out.push(`${n.name}:${src.slice(n.from, n.to)}`);
    },
  });
  return out;
}

test('surlignage', () => {
  assert.deepEqual(nodes('un ==mot surligné== ici', 'Highlight'), ['Highlight:==mot surligné==']);
  assert.deepEqual(nodes('a == b', 'Highlight'), []);
  assert.deepEqual(nodes('**==gras surligné==**', 'Highlight'), ['Highlight:==gras surligné==']);
});

test('liens internes et intégrations', () => {
  assert.deepEqual(nodes('voir [[Note|alias]] et ![[image.png]]', 'WikiLink', 'WikiEmbed'), [
    'WikiLink:[[Note|alias]]',
    'WikiEmbed:![[image.png]]',
  ]);
  assert.deepEqual(nodes('[[#Titre]]', 'WikiLink', 'Link'), ['WikiLink:[[#Titre]]']);
  assert.deepEqual(nodes('[[pas fermé', 'WikiLink'), []);
  assert.deepEqual(nodes('`[[dans du code]]`', 'WikiLink'), []);
});

test('tags', () => {
  assert.deepEqual(nodes('#projet et #a/b-c, pas C# ni #123', 'Hashtag'), ['Hashtag:#projet', 'Hashtag:#a/b-c']);
  assert.deepEqual(nodes('https://site.fr/#ancre', 'Hashtag'), []);
  assert.deepEqual(nodes('# Titre', 'Hashtag'), []);
  assert.deepEqual(nodes('## Titre #tag', 'Hashtag'), ['Hashtag:#tag']);
});

test('balises HTML de mise en forme', () => {
  assert.deepEqual(parseHtmlTag('<mark style="background: #3A7BFFA6;">'), { name: 'mark', closing: false, style: 'background: #3A7BFFA6' });
  assert.deepEqual(parseHtmlTag('</mark>'), { name: 'mark', closing: true, style: '' });
  assert.deepEqual(parseHtmlTag("<span style='color: red; position: fixed'>"), { name: 'span', closing: false, style: 'color: red' });
  assert.deepEqual(parseHtmlTag('<font color="#f00">'), { name: 'font', closing: false, style: 'color: #f00' });
  assert.equal(parseHtmlTag('<u>').style, 'text-decoration: underline');
  assert.equal(parseHtmlTag('<div>'), null);
  assert.equal(parseHtmlTag('<br/>'), null);
  assert.equal(safeStyle('background: url(http://x); color: blue'), 'color: blue');
});
