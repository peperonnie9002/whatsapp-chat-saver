# Sauvegarde WhatsApp — Raspberry Pi / CasaOS

Archive en continu et automatiquement **ton propre compte WhatsApp**
(textes, photos, vidéos, audios, documents) sur un serveur que tu
contrôles — ton Raspberry Pi.

Contrairement à un simple export ponctuel, l'outil reste connecté en
permanence via le protocole WhatsApp Web officiel ("Appareils liés") et
capture chaque message au fil de l'eau, y compris :

- 🗑️ **les messages supprimés** ("supprimer pour tous") — le contenu déjà
  archivé est conservé et marqué, pas perdu ;
- ✏️ **les messages édités** — l'historique des versions est gardé ;
- 📎 **les médias** (photos, vidéos, audios, documents, stickers),
  téléchargés et stockés localement.

Tout est stocké dans une base SQLite locale, avec une interface web légère
pour parcourir les conversations, rechercher dans l'historique et filtrer
les messages supprimés.

## Fonctionnement

- Basé sur [Baileys](https://github.com/WhiskeySockets/Baileys), qui parle
  directement le protocole WhatsApp Web (pas de navigateur Chromium) —
  léger, adapté à un Raspberry Pi.
- Connexion via QR code affiché **directement dans le navigateur**
  (pas besoin de terminal).
- Tourne dans un conteneur Docker unique, prêt pour CasaOS.
- Aucune donnée n'est envoyée à un tiers : tout reste sur ta machine.

## Stack technique

Node.js · Baileys · better-sqlite3 · Express · Docker

## Ce qui a changé par rapport à la version de base

- **QR code affiché dans le navigateur** (plus besoin de terminal / logs) :
  à la première connexion, ouvre simplement `http://<ip-du-pi>:3000` et
  scanne le QR code affiché à l'écran.
- **Un seul process/conteneur** (`server.js`) qui lance à la fois l'archivage
  et l'interface web — plus simple à gérer depuis CasaOS.
- **Dockerfile + docker-compose.yml** prêts à l'emploi, compatibles
  Raspberry Pi (ARM 32/64 bits) et labellisés pour l'App Store CasaOS.
- **Volumes persistants** : session WhatsApp, base de données, médias et
  exports survivent aux redémarrages/mises à jour du conteneur.
- **Healthcheck** intégré (Docker redémarre le conteneur si besoin).
- **Utilisateur non-root** dans le conteneur, image finale allégée.

## Installation sur CasaOS

### Option A — via un fichier docker-compose (recommandé)

1. Copie tout le dossier du projet sur ton Raspberry Pi, par exemple dans
   `/DATA/AppData/whatsapp-backup/`.
2. Depuis CasaOS : **App Store → Installer une app personnalisée
   (Custom Install)** ou **Importer un docker-compose.yml**, puis pointe
   vers le fichier `docker-compose.yml` fourni.
3. CasaOS build l'image automatiquement (première fois : quelques minutes
   sur un Pi, le temps de compiler `better-sqlite3`).
4. Une fois démarré, ouvre l'app depuis CasaOS (ou `http://<ip-du-pi>:3000`)
   et scanne le QR code avec WhatsApp : **Réglages → Appareils liés →
   Lier un appareil**.

### Option B — en ligne de commande (SSH sur le Pi)

```bash
cd /DATA/AppData/whatsapp-backup   # ou l'emplacement que tu préfères
./setup.sh                         # prépare les dossiers de données avec les bons droits
docker compose up -d --build
```

Puis va sur `http://<ip-du-pi>:3000` et scanne le QR code.

**Important : lance `./setup.sh` avant le tout premier `docker compose up`.**
Le conteneur tourne en utilisateur non-root (UID 1000) ; si les dossiers
`data/*` sont créés par Docker avant d'avoir les bons droits, l'app plante
au démarrage avec une erreur `SQLITE_CANTOPEN` (visible dans `docker logs`).

### Changer le port

Si le port 3000 est déjà utilisé sur ton Pi, modifie la ligne `ports:`
dans `docker-compose.yml`, par exemple :

```yaml
ports:
  - "3010:3000"
```

### Permissions des dossiers de données

Le conteneur tourne avec l'utilisateur `node` (UID/GID 1000), pas root.
Si tu vois `SqliteError: unable to open database file` /
`SQLITE_CANTOPEN` dans `docker logs whatsapp-backup`, c'est que les
dossiers `data/*` appartiennent à root sur le Pi. Corrige avec :

```bash
sudo chown -R 1000:1000 data/
docker compose up -d --force-recreate
```

(C'est exactement ce que fait `./setup.sh` — à lancer avant le premier
démarrage pour éviter le problème.)

## Utilisation au quotidien

Une fois le conteneur démarré et le QR code scanné, tout se passe tout
seul : chaque message reçu ou envoyé (sur ton compte, depuis n'importe quel
appareil lié) est archivé automatiquement en arrière-plan, sans action de
ta part.

Pour consulter l'archive, ouvre `http://<ip-du-pi>:3000` dans un navigateur
(ordi, téléphone, tablette — tout appareil sur ton réseau local) :

- **Liste des conversations** à gauche, triée par dernier message reçu,
  avec le nombre de messages et le nombre de suppressions détectées.
- **Clique sur une conversation** pour afficher tous ses messages, dans
  l'ordre chronologique, avec les médias intégrés (images, vidéos, audios).
- **Barre de recherche** en haut de la liste : cherche un mot-clé dans
  *toutes* les conversations à la fois.
- **Case "Supprimés uniquement"** en haut de la fenêtre d'une conversation :
  n'affiche que les messages que l'expéditeur a supprimés après coup, mais
  que l'archive a quand même conservés.
- Les messages supprimés apparaissent avec un **badge rouge "supprimé"**
  et un fond distinct ; les messages édités gardent leur texte le plus
  récent (l'historique des versions reste en base, consultable via export).

Aucune manipulation n'est nécessaire pour que l'archivage continue : tant
que le conteneur tourne et que le Pi a du réseau, tout est capturé au fil
de l'eau, comme avec WhatsApp Web classique.

Si tu veux exporter des conversations en fichiers JSON (par exemple pour
les relire hors ligne ou les partager), utilise la commande décrite plus
bas dans **Exporter les messages en JSON**.

## Où sont stockées les données

Tout est persistant dans le dossier `./data/` (à côté du docker-compose) :

| Dossier          | Contenu                                              |
|-------------------|-------------------------------------------------------|
| `data/auth/`      | Session WhatsApp liée (⚠️ ne pas supprimer sans raison) |
| `data/db/`        | Base SQLite avec tous les messages                    |
| `data/media/`     | Photos, vidéos, audios, documents téléchargés          |
| `data/exports/`   | Exports JSON générés à la demande                      |

**Sauvegarde recommandée** : copie régulièrement le dossier `data/` sur un
support externe ou via l'outil de sauvegarde de CasaOS.

## Exporter les messages en JSON

```bash
docker exec whatsapp-backup npm run export
# ou uniquement les messages supprimés :
docker exec whatsapp-backup node export.js --deleted
```

Les fichiers apparaissent dans `data/exports/` sur le Pi.

## Voir les logs / diagnostiquer une connexion qui échoue

```bash
docker logs -f whatsapp-backup
```

Pour des logs plus détaillés côté Baileys, passe `LOG_LEVEL=debug` dans
`docker-compose.yml` puis redémarre :

```bash
docker compose up -d --force-recreate
```

## Notes importantes

- Ce projet sauvegarde **ton propre compte** WhatsApp via la fonctionnalité
  officielle "Appareils liés" (comme WhatsApp Web) — il ne s'agit pas de
  hacker un autre compte.
- Le Raspberry Pi doit rester allumé et connecté à Internet en continu pour
  que l'archivage fonctionne (comme WhatsApp Web classique).
- Si tu es déconnecté (logout depuis le téléphone, ou 14 jours sans
  connexion du téléphone principal), il faudra rescanner un nouveau QR
  code depuis `http://<ip-du-pi>:3000`.
- Il archive aussi les messages des personnes avec qui tu discutes :
  respecte leur vie privée et le cadre légal applicable (RGPD en Europe,
  notamment) selon l'usage que tu en fais.
- Recommandé de garder ce dépôt et surtout les données générées
  (dossier `data/`) **strictement privés**.
