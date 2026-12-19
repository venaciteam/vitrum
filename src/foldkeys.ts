// Clés des lignes repliées (voir folds.ts). Sans DOM : testé par tests/foldkeys.test.mjs.

// --- Clés : une ligne repliée est retenue par son texte, pas par son numéro ---
// Le numéro change dès qu'on ajoute une ligne plus haut (ou qu'une autre application modifie la
// note) ; le texte, lui, reste. Une case cochée ou décochée garde la même clé, le retrait aussi.

/**
 * Texte qui identifie une ligne repliable : sans retrait, ni état de la case à cocher, ni
 * marque-page (`%%📌%%`, `%%🚩 note%%` : en poser un sur un titre replié le garde replié).
 */
export function foldLineText(line: string): string {
  return line
    .replace(/%%(?:📌|🚩)(?:(?!%%)[^\n])*%%/gu, '')
    .trim()
    .replace(/^((?:>\s*)*(?:[-*+]|\d+[.)])\s+\[).\]/, '$1 ]');
}

/** Parcourt les lignes avec leur clé (`rang:texte`, le rang départage deux lignes identiques). */
function eachKey(text: string, fn: (key: string, line: number) => void): void {
  const seen = new Map<string, number>();
  text.split('\n').forEach((raw, i) => {
    const t = foldLineText(raw);
    if (!t) return;
    const n = seen.get(t) ?? 0;
    seen.set(t, n + 1);
    fn(`${n}:${t}`, i + 1);
  });
}

export function keysForLines(text: string, lines: Iterable<number>): string[] {
  const wanted = new Set(lines);
  const out: string[] = [];
  if (wanted.size) eachKey(text, (key, line) => wanted.has(line) && out.push(key));
  return out;
}

export function linesForKeys(text: string, keys: Iterable<string>): number[] {
  const wanted = new Set(keys);
  const out: number[] = [];
  if (wanted.size) eachKey(text, (key, line) => wanted.has(key) && out.push(line));
  return out;
}
