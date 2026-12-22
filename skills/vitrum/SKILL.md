---
name: vitrum
description: Écrire, corriger et mettre en forme des notes Markdown (.md) lues et modifiées avec Vitrum, lecteur-éditeur de Markdown façon Obsidian. Donne la syntaxe que Vitrum affiche (surlignage, surligneurs colorés, callouts, cases à cocher, liens [[…]], propriétés, formules, diagrammes Mermaid), les commentaires %%…%% invisibles en lecture et les marque-pages %%📌%% / %%🚩%% à préserver ou à poser. À utiliser quand quelqu'un dit travailler ses fichiers .md avec Vitrum, ou quand une note contient %%📌 ou %%🚩.
license: GPL-3.0-or-later
metadata:
  author: Venacity
  homepage: https://github.com/venaciteam/vitrum
---

# Notes Markdown pour Vitrum

Vitrum (https://github.com/venaciteam/vitrum) ouvre n'importe quel fichier `.md` du disque, sans coffre ni configuration, et l'affiche comme Obsidian (« Obsidian Flavored Markdown »). Deux modes :

- **Lecture** : le rendu final.
- **Édition** : avec l'aperçu en direct (réglage par défaut), la note reste mise en forme et les marques (`**`, `==`, `[[ ]]`…) ne réapparaissent que là où se trouve le curseur.

Tout ce que Vitrum retient d'une note est écrit dans le fichier, en texte : une note bien formée ici reste lisible dans Obsidian et dans tout éditeur.

## Règles d'or

1. **Ne jamais supprimer, déplacer ni « nettoyer »** les commentaires `%%…%%` et les marque-pages `%%📌…%%` / `%%🚩…%%` sans demande explicite : ce sont des notes de travail et la position de lecture de la personne, pas des restes de mise en forme.
2. **Modifier le strict nécessaire** et garder la structure, l'encodage UTF-8, les fins de ligne et les propriétés existantes.
3. **Un retour à la ligne s'affiche** (réglage par défaut, comme Obsidian) : un paragraphe tient sur une seule ligne du fichier ; une ligne vide sépare deux paragraphes.
4. **Rester dans ce que Vitrum affiche** (ci-dessous) : une syntaxe de module d'Obsidian (Dataview, Templater…) restera du texte brut.

## Ce que Vitrum affiche

| Syntaxe | Rendu |
|---|---|
| `#` à `######` + espace | Titres (repliables d'un clic) |
| `**gras**`, `*italique*`, `~~barré~~`, `` `code` `` | Mise en forme du texte |
| `==surligné==` | Surlignage jaune |
| `<mark style="background: #3A7BFFA6;">texte</mark>` | Surligneur coloré (couleur au choix, transparence comprise) |
| `<u>`, `<span style="color: #e5534b">`, `<font color>`, `<b>`, `<i>`, `<s>`, `<sub>`, `<sup>`, `<small>` | Balises de mise en forme, rendues aussi en édition (couleurs, gras, italique, soulignement) |
| `- point`, `1. point`, sous-liste par tabulation | Listes (repliables) |
| `- [ ] à faire`, `- [x] fait` | Cases à cocher, cochables en lecture et en édition |
| `> citation` | Citation |
| `> [!note] Titre` puis `> contenu` | Callout (encadré coloré avec icône) |
| `> [!warning]- Titre` / `> [!tip]+ Titre` | Callout replié / déplié au départ |
| Tableau GFM, `:---` `---:` `:---:` | Tableau aligné |
| `[texte](https://…)`, `<https://…>`, adresse nue | Liens externes |
| `[[Note]]`, `[[Note#Titre]]`, `[[#Titre]]`, `[[Note#^id]]` | Liens internes (estompés si la note n'existe pas) |
| `![[image.png]]` | Image intégrée |
| `![[son.mp3]]`, `![[film.mp4]]`, `![[doc.pdf]]` | Lecteur audio, lecteur vidéo, PDF |
| `![texte](dossier/image.png)` | Image, chemin relatif à la note |
| `#tag`, `#projet/sous-tag` | Étiquette (au moins un caractère qui n'est pas un chiffre) |
| `Phrase. ^mon-id` en fin de paragraphe | Identifiant de bloc, masqué |
| `texte[^1]` puis `[^1]: note`, ou `^[note en ligne]` | Notes de bas de page |
| `$E = mc^2$`, bloc `$$ … $$`, `\ce{H2O}` | Formules (KaTeX), chimie |
| ` ```python ` … ` ``` ` | Code coloré, bouton « Copier » |
| ` ```mermaid ` … ` ``` ` | Diagramme Mermaid |
| `---` seul sur sa ligne (entre deux lignes vides) | Séparateur |
| `%%texte%%` | Commentaire : invisible en lecture, grisé en édition |
| Propriétés YAML entre deux `---` en tout début de fichier | Panneau « Propriétés » |

Avec une barre verticale (hors tableau, elle s'écrit telle quelle) :

- `[[Note|texte affiché]]` : lien interne avec un autre texte.
- `![[image.png|300]]` ou `![[image.png|300x200]]` : largeur, ou largeur et hauteur, en pixels ; `![texte|300](image.png)` pareil.
- Images : `png`, `jpg`, `gif`, `webp`, `svg`, `avif`… ; sons : `mp3`, `wav`, `ogg`, `m4a`, `flac` ; vidéos : `mp4`, `webm`, `mov`, `mkv` ; `pdf`.

Types de callouts : `note`, `abstract` (`summary`, `tldr`), `info`, `todo`, `tip` (`hint`, `important`), `success` (`check`, `done`), `question` (`help`, `faq`), `warning` (`caution`, `attention`), `failure` (`fail`, `missing`), `danger` (`error`), `bug`, `example`, `quote` (`cite`). Un autre type prend le style par défaut.

Propriétés : `tags` et `aliases` en pastilles (liste YAML ou mots séparés), dates `AAAA-MM-JJ`, `true`/`false` en case à cocher, listes, `"[[Note]]"` en lien. Un YAML invalide s'affiche en brut, signalé comme illisible.

### Pas pris en charge

- Modules d'Obsidian : Dataview, Templater, Tasks, Excalidraw, Canvas (`.canvas`), requêtes de recherche intégrées.
- **Inclusion de contenu** : `![[Autre note]]` ou `![[Note#Titre]]` affiche une vignette cliquable, pas le texte de la note.
- `[texte]` sans adresse reste du texte ordinaire (pratique pour `[À L'ÉCRAN]` dans un script).

## Commentaires `%%`

Invisibles en lecture, grisés et toujours affichés en édition : notes de travail, anciennes versions, consignes (« avant : … », « à vérifier »). Règles de Vitrum :

- **En ligne** : ouvert et fermé sur la même ligne. `Une phrase corrigée. %% avant : l'ancienne version %% La suite.`
- **Sur plusieurs lignes** : une ligne qui commence par `%%` (sans autre `%` sur la ligne) ouvre un commentaire qui court jusqu'au `%%` suivant :

```
%%
Plan de la partie 2 :
- reprendre l'exemple du début
%%
```

- Un commentaire en ligne ouvert sur une ligne et fermé sur une autre, au milieu d'un paragraphe, n'est **pas** reconnu : il reste visible en lecture.
- Pas de `%%` à l'intérieur d'un commentaire ; un `%` seul est permis.

## Marque-pages

Vitrum range ses marque-pages dans la note, en commentaires (donc invisibles en lecture et dans Obsidian) :

| Marqueur | Rôle |
|---|---|
| `%%📌%%` | **Marque-page principal**, un seul par note : là où la personne en est. Vitrum ouvre la note en défilant jusqu'à lui. |
| `%%🚩%%` | **Repère** : passage à revoir, point important. En nombre libre. |
| `%%🚩 à retravailler%%`, `%%📌 reprendre ici%%` | Le même, avec une note courte (une ligne, sans `%%`). |

Vitrum les affiche par une icône dans la marge et les liste à droite de la note ; la personne les pose, déplace et retire depuis l'appli.

**Où les placer** : au début du contenu de la ligne, collés au texte, après la syntaxe de la ligne.

```
%%🚩 chiffre à vérifier%%En 2023, des chercheurs ont montré que…
## %%🚩%%Partie 2
- %%🚩%%Un point de liste
- [ ] %%🚩%%Une tâche
> %%🚩%%Une citation
| %%🚩%%Cellule | autre cellule |
> [!note] Titre du callout %%🚩%%
```

- Jamais **devant** `#`, `-`, `>` ou `|` : `%%🚩%%## Titre` transforme le titre en paragraphe. Sur la ligne d'en-tête d'un callout, le marqueur va **à la fin**.
- Jamais dans un bloc de code, une formule `$$`, les propriétés, un commentaire, ni sur une ligne vide.
- Plusieurs marqueurs sur une ligne : le principal d'abord, `%%📌%%%%🚩%%Texte`.

**Pour un assistant** :

- En réécrivant un paragraphe marqué, garder son marqueur au début du nouveau texte.
- Ne jamais poser, déplacer ni retirer le `%%📌%%` sans demande explicite : c'est la position de lecture de la personne.
- Des repères `%%🚩 …%%` avec une note sont une bonne façon de signaler ce que la personne doit vérifier (passage réécrit, chiffre ou source à confirmer, choix à trancher) : elle les retrouve dans la liste de Vitrum. Les mentionner aussi dans la réponse.

## Bien former une note

- Vitrum affiche le nom du fichier en titre au-dessus de la note : un `# Titre` identique au nom du fichier est facultatif.
- Titres hiérarchisés sans sauter de niveau (`##` puis `###`) ; ce sont eux qui forment le plan et se replient.
- Ligne vide autour des titres, tableaux, blocs de code, callouts et séparateurs.
- Puces `-`, sous-listes par **tabulation** (comme Obsidian) ; cases `- [ ]`.
- Liens internes par nom de fichier sans extension : `[[Nom de la note]]`. Vitrum cherche d'abord à côté de la note, puis dans le coffre Obsidian s'il y en a un (dossier parent contenant `.obsidian`), sinon dans les sous-dossiers.
- Images à côté de la note ou dans un sous-dossier, par chemin relatif ou `![[nom.png]]`.
- Propriétés en tout début de fichier seulement, en YAML valide.

## Exemple

```markdown
---
tags: [script, vidéo]
date: 2026-12-19
---

## Introduction

%%📌%%Une phrase d'accroche, ==l'idée clé surlignée==. %% avant : l'ancienne accroche %%

<mark style="background: #3A7BFFA6;">**[À L'ÉCRAN]** Titre de la vidéo</mark>

> [!warning] À vérifier
> %%🚩 source manquante%%Le chiffre cité vient de [[Sources#Étude 2023]].

- [x] Écrire le plan
- [ ] Relire la partie 2
	- [ ] Vérifier les dates
```
