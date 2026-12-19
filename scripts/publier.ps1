# Fabrique Vitrum sur ce PC et envoie Vitrum-Setup.exe dans la publication GitHub.
#
#   .\scripts\publier.ps1                 fabrique origin/main et publie
#   .\scripts\publier.ps1 -Essai          fabrique et copie l'installateur, sans rien envoyer
#   .\scripts\publier.ps1 -Notes F.md     notes (en français) si c'est cette machine qui crée la publication
#
# La fabrication se fait dans une copie propre, hors du dépôt : $env:VITRUM_BUILD_DIR s'il existe, sinon
# $env:VENACITY_BUILD\vitrum (dossier commun aux fabrications de toutes les applis, réglé sur chaque
# machine), sinon %LOCALAPPDATA%\venacity-build\vitrum. node_modules et target y sont gardés d'une version
# à l'autre. Fichiers produits : sorties\vitrum-<version>\, à côté de la copie propre.
#
# Publication : la première machine crée la version en brouillon, la seconde la publie quand les deux
# fichiers (Vitrum-Setup.exe et Vitrum-macOS.dmg) sont présents. « latest » ne bouge donc qu'une fois la
# version complète.
#
# Mises à jour automatiques : chaque machine signe aussi son fichier de mise à jour (Vitrum-Setup.exe.sig
# ici, Vitrum-macOS.app.tar.gz et sa .sig sur le Mac) avec la clé de signature de Vitrum. Sur ce PC, la clé
# est gardée chiffrée par Windows (DPAPI, liée à la session) dans %LOCALAPPDATA%\venacity-build\cles\
# vitrum-maj.dpapi, jamais en clair. La seconde machine écrit latest.json, que lisent les copies installées.
param([switch]$Essai, [string]$Notes = "")

$ErrorActionPreference = "Stop"
# Accents corrects aussi quand la sortie est redirigée vers un journal (sinon page de code de la console).
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()
$Fichier = "Vitrum-Setup.exe"
$Autre = "Vitrum-macOS.dmg"
# Tout ce qu'une version complète doit contenir avant d'écrire latest.json et de la publier.
$Attendus = "Vitrum-Setup.exe", "Vitrum-Setup.exe.sig", "Vitrum-macOS.dmg", "Vitrum-macOS.app.tar.gz", "Vitrum-macOS.app.tar.gz.sig"
function Etape($t) { Write-Host "`n[*] $t" -ForegroundColor Cyan }
function Alerte($t) { Write-Host "    !! $t" -ForegroundColor Yellow }
function Arreter($t) { Write-Host "`n[!] $t" -ForegroundColor Red; exit 1 }
# Commande dont l'échec est une réponse attendue (« pas de publication ») : sous Windows PowerShell 5.1,
# rediriger sa sortie d'erreur avec $ErrorActionPreference = "Stop" arrêterait le script.
function Reussit([scriptblock]$Commande) {
    $avant = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { & $Commande *> $null } finally { $ErrorActionPreference = $avant }
    return $LASTEXITCODE -eq 0
}
function Verifier($quoi) { if ($LASTEXITCODE -ne 0) { Arreter "$quoi a échoué (code $LASTEXITCODE)" } }

$Depot = Split-Path -Parent $PSScriptRoot
# VENACITY_BUILD est aussi lue dans les réglages de l'utilisateur : un programme ouvert avant qu'elle soit
# posée ne l'a pas dans son environnement.
$Racine = if ($env:VENACITY_BUILD) { $env:VENACITY_BUILD } else { [Environment]::GetEnvironmentVariable("VENACITY_BUILD", "User") }
if (-not $Racine) { $Racine = Join-Path $env:LOCALAPPDATA "venacity-build" }
$Cible = if ($env:VITRUM_BUILD_DIR) { $env:VITRUM_BUILD_DIR } else { Join-Path $Racine "vitrum" }

Etape "Outils"
foreach ($c in "git", "gh", "node", "npm", "cargo") {
    if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { Arreter "$c introuvable (voir « Publier une version » dans le README)." }
}
$Distant = git -C $Depot remote get-url origin
$Nom = $Distant -replace '^.*github\.com[:/]', '' -replace '\.git$', ''
if (-not $Essai -and -not (Reussit { gh auth status })) { Arreter "gh n'est pas connecté : gh auth login" }

Etape "Clé de signature des mises à jour"
$CleFichier = Join-Path $env:LOCALAPPDATA "venacity-build\cles\vitrum-maj.dpapi"
$SansCle = $false
if (Test-Path $CleFichier) {
    try { $Secure = Get-Content $CleFichier | ConvertTo-SecureString }
    catch { Arreter "clé illisible ($CleFichier) : elle ne se déchiffre que dans la session Windows qui l'a rangée." }
    $env:TAURI_SIGNING_PRIVATE_KEY = [Net.NetworkCredential]::new("", $Secure).Password
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
    Write-Host "    trouvée"
} elseif ($Essai) {
    Alerte "pas de clé ($CleFichier) : essai sans fichier de mise à jour signé"
    $SansCle = $true
} else {
    Arreter "pas de clé de signature ($CleFichier). Elle se restaure depuis .claude\secrets\vitrum-maj.key.age (voir le README, « Clé de signature des mises à jour »)."
}

Etape "État du dépôt ($Depot)"
git -C $Depot fetch -q origin; Verifier "git fetch"
$Commit = git -C $Depot rev-parse origin/main
$Probleme = @()
if (git -C $Depot status --porcelain) { $Probleme += "modifications non commitées dans le dépôt local" }
if ((git -C $Depot rev-parse main) -ne $Commit) { $Probleme += "main local différent de origin/main" }
if ($Probleme) {
    $texte = $Probleme -join " ; "
    if ($Essai) { Alerte "$texte (ignoré en essai : la fabrication part de origin/main)" }
    else { Arreter "$texte. Les deux machines doivent fabriquer le même commit : commiter, pousser ou tirer d'abord." }
}
Write-Host "    commit fabriqué : $(git -C $Depot log -1 --format='%h %s' $Commit)"

Etape "Copie propre dans $Cible"
if (-not (Test-Path (Join-Path $Cible ".git"))) {
    New-Item -ItemType Directory -Force (Split-Path $Cible) | Out-Null
    gh repo clone $Nom $Cible -- --quiet; Verifier "gh repo clone"
}
git -C $Cible fetch -q origin; Verifier "git fetch (copie)"
git -C $Cible checkout -q --force --detach $Commit; Verifier "git checkout"
git -C $Cible clean -q -ffdx -e node_modules -e src-tauri/target; Verifier "git clean"

Etape "Version"
Set-Location $Cible
$Version = (Get-Content src-tauri\tauri.conf.json -Raw | ConvertFrom-Json).version
$VPkg = (Get-Content package.json -Raw | ConvertFrom-Json).version
$VCargo = (Select-String -Path src-tauri\Cargo.toml -Pattern '^version\s*=\s*"(.+)"' | Select-Object -First 1).Matches[0].Groups[1].Value
if ($Version -ne $VPkg -or $Version -ne $VCargo) {
    Arreter "versions différentes : tauri.conf.json $Version, package.json $VPkg, Cargo.toml $VCargo (node scripts/version.mjs X.Y.Z)"
}
$Etiquette = "v$Version"
Write-Host "    $Etiquette"

Etape "Chemins de la machine retirés des programmes"
# rustc écrit dans le programme les chemins des sources (messages d'erreur internes des crates) : le dossier
# personnel devient /home, la copie de fabrication /build (rustc applique la dernière correspondance : le plus
# précis en dernier). Changer ces options recompile une fois toutes les dépendances.
$Perso = [Environment]::GetFolderPath("UserProfile")
$Copie = (Resolve-Path $Cible).Path
$Existantes = if ($env:CARGO_ENCODED_RUSTFLAGS) { @($env:CARGO_ENCODED_RUSTFLAGS -split [char]0x1f) }
    elseif ($env:RUSTFLAGS) { @($env:RUSTFLAGS -split '\s+' | Where-Object { $_ }) } else { @() }
$env:CARGO_ENCODED_RUSTFLAGS = (@($Existantes) + "--remap-path-prefix=$Perso=/home" + "--remap-path-prefix=$Copie=/build") -join [char]0x1f
Write-Host "    $Perso -> /home, $Copie -> /build"

Etape "Dépendances et tests du cœur (npm ci, cargo test)"
npm ci --no-audit --no-fund; Verifier "npm ci"
Push-Location src-tauri; cargo test --locked; Verifier "cargo test"; Pop-Location

Etape "Fabrication (tauri build)"
$Sortie = Join-Path (Split-Path $Cible) "sorties\vitrum-$Version"
New-Item -ItemType Directory -Force $Sortie | Out-Null
Remove-Item (Join-Path $Sortie "*") -Force -ErrorAction SilentlyContinue
if ($SansCle) {
    $SansMaj = Join-Path $Sortie "sans-maj.conf.json"
    Set-Content -Encoding ascii $SansMaj '{ "bundle": { "createUpdaterArtifacts": false } }'
    npm run tauri build -- --config $SansMaj; Verifier "tauri build"
    Remove-Item $SansMaj
} else {
    npm run tauri build; Verifier "tauri build"
}
Etape "Contrôle : aucun chemin de la machine dans le programme"
$Programme = "src-tauri\target\release\vitrum.exe"
# Octet pour octet (Latin-1) : les chemins y sont écrits en ASCII.
$Contenu = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes((Resolve-Path $Programme).Path))
foreach ($c in $Perso, ($Perso -replace '\\', '/'), $Copie, ($Copie -replace '\\', '/')) {
    $n = [regex]::Matches($Contenu, [regex]::Escape($c), "IgnoreCase").Count
    if ($n) { Arreter "« $c » figure $n fois dans $Programme : chemins de la machine non retirés" }
}
Write-Host "    aucun chemin de $Perso ni de $Copie"

$Exe = Get-ChildItem src-tauri\target\release\bundle\nsis\*-setup.exe -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $Exe) { Arreter "aucun installateur dans src-tauri\target\release\bundle\nsis" }
Copy-Item $Exe.FullName (Join-Path $Sortie $Fichier) -Force
Write-Host "    $(Join-Path $Sortie $Fichier)"
if (-not $SansCle) {
    $Sig = "$($Exe.FullName).sig"
    if (-not (Test-Path $Sig) -or $Exe.LastWriteTime -gt (Get-Item $Sig).LastWriteTime.AddMinutes(1)) { Arreter "signature absente ou périmée : $Sig" }
    Copy-Item $Sig (Join-Path $Sortie "$Fichier.sig") -Force
    Write-Host "    $(Join-Path $Sortie "$Fichier.sig")"
}

# Skill pour les assistants IA, sous un nom fixe (lien « latest » de la vitrine et du README). Seul ce PC
# l'envoie : chaque version passe par les deux machines, dans un ordre ou dans l'autre.
$Skill = Join-Path $Sortie "Vitrum-skill.zip"
node scripts\skill-zip.mjs $Skill; Verifier "skill-zip.mjs"

if ($Essai) { Write-Host "`nEssai terminé, rien n'est envoyé : $(Join-Path $Sortie $Fichier)" -ForegroundColor Green; exit 0 }

Etape "Publication $Etiquette sur $Nom"
if (Reussit { gh release view $Etiquette -R $Nom }) {
    $CiblePub = gh release view $Etiquette -R $Nom --json targetCommitish -q .targetCommitish
    if ($CiblePub -ne $Commit -and $CiblePub -ne "main") { Arreter "la publication $Etiquette vise $CiblePub, pas $Commit : l'autre machine a fabriqué un autre commit." }
} else {
    if ($Notes) { gh release create $Etiquette -R $Nom --draft --target $Commit --title "Vitrum $Version" --notes-file $Notes }
    else { Alerte "pas de -Notes : notes minimales, à compléter sur GitHub"; gh release create $Etiquette -R $Nom --draft --target $Commit --title "Vitrum $Version" --notes "Vitrum $Version." }
    Verifier "gh release create"
    Write-Host "    brouillon créé"
}
gh release upload $Etiquette (Join-Path $Sortie $Fichier) (Join-Path $Sortie "$Fichier.sig") $Skill -R $Nom --clobber; Verifier "gh release upload"
$Fichiers = gh release view $Etiquette -R $Nom --json assets -q '.assets[].name'
$Manquants = $Attendus | Where-Object { $Fichiers -notcontains $_ }
if (-not $Manquants) {
    Etape "latest.json (mises à jour automatiques)"
    gh release download $Etiquette -R $Nom -p "Vitrum-macOS.app.tar.gz.sig" -D $Sortie --clobber; Verifier "gh release download"
    node scripts\latest-json.mjs $Version $Nom $Sortie (Join-Path $Sortie "latest.json"); Verifier "latest-json.mjs"
    gh release upload $Etiquette (Join-Path $Sortie "latest.json") -R $Nom --clobber; Verifier "gh release upload latest.json"
    gh release edit $Etiquette -R $Nom --draft=false --latest; Verifier "gh release edit"
    Write-Host "`nPubliée : $Etiquette est la dernière version, avec $Fichier et $Autre. Les copies installées vont la proposer." -ForegroundColor Green
} elseif ($Fichiers -contains $Autre) {
    Arreter "le Mac a envoyé $Autre mais pas tout : manque $($Manquants -join ', '). Relancer publier.sh sur le Mac."
} else {
    Write-Host "`n$Fichier envoyé. La version reste en brouillon jusqu'à l'envoi de $Autre par le Mac." -ForegroundColor Green
}
