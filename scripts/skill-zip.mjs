// Archive de la skill pour les assistants IA, jointe à chaque publication sous un nom fixe :
//   node scripts/skill-zip.mjs <fichier.zip>
// Contenu : vitrum/SKILL.md, le dossier de la skill au premier niveau de l'archive, comme le demandent
// l'import de l'appli Claude (Personnaliser › Skills) et la norme Agent Skills. Fichiers stockés sans
// compression, date fixe : la même skill donne toujours le même fichier.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // 2026-01-01

/** Archive zip (méthode « stockée », noms en UTF-8) des entrées données ; un nom finissant par / est un dossier. */
export function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data = Buffer.alloc(0) } of entries) {
    const nom = Buffer.from(name, "utf8");
    const dossier = name.endsWith("/");
    const crc = dossier ? 0 : crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nom.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nom.length, 28);
    central.writeUInt32LE(dossier ? 0x10 : 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nom, data);
    centrals.push(central, nom);
    offset += local.length + nom.length + data.length;
  }
  const annuaire = Buffer.concat(centrals);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(entries.length, 8);
  fin.writeUInt16LE(entries.length, 10);
  fin.writeUInt32LE(annuaire.length, 12);
  fin.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, annuaire, fin]);
}

export function skillZip(skill) {
  return zip([{ name: "vitrum/" }, { name: "vitrum/SKILL.md", data: Buffer.from(skill, "utf8") }]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const sortie = process.argv[2];
  if (!sortie) {
    console.error("Usage : node scripts/skill-zip.mjs <fichier.zip>");
    process.exit(2);
  }
  const racine = join(dirname(fileURLToPath(import.meta.url)), "..");
  writeFileSync(sortie, skillZip(readFileSync(join(racine, "skills", "vitrum", "SKILL.md"), "utf8")));
  console.log(`    ${sortie}`);
}
