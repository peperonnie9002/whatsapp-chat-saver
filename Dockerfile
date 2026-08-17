# syntax=docker/dockerfile:1
# Fonctionne nativement sur ARM (Raspberry Pi 3/4/5, 32 ou 64 bits) et sur x86_64.
# Buildx / docker build choisit automatiquement l'image de base pour la bonne
# architecture -> pas besoin de préciser --platform pour un usage normal.

FROM node:20-bookworm-slim AS build

# Nécessaire pour compiler le module natif better-sqlite3 sur Raspberry Pi
# (pas toujours de binaire précompilé disponible pour toutes les archi ARM).
# git est nécessaire car certaines dépendances de Baileys sont résolues
# depuis un dépôt git (npm appelle `git` en interne pour ça).
# ca-certificates est nécessaire pour que git puisse vérifier le certificat
# SSL de github.com en HTTPS (sans lui : "server certificate verification failed").
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    git \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Force git à utiliser HTTPS au lieu de SSH pour GitHub : le lockfile pointe
# vers une URL ssh://git@github.com/... pour une sous-dépendance de Baileys
# (libsignal-node), mais l'image ne contient pas de client SSH (et on ne
# veut surtout pas de clé SSH dans un conteneur). Avec cette règle, git
# réécrit automatiquement ssh://git@github.com/ en https://github.com/.
RUN git config --global url."https://github.com/".insteadOf "ssh://git@github.com/"

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .

# ---- Image finale, allégée (pas de toolchain de compilation) ----
FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    tini \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build /app /app

# Volumes persistants : session WhatsApp, base de données, médias téléchargés, exports JSON.
# Montés depuis CasaOS / docker-compose pour survivre aux mises à jour du conteneur.
# On réutilise l'utilisateur "node" déjà fourni par l'image officielle
# (UID/GID 1000) plutôt que d'en créer un nouveau : sur certaines variantes
# de l'image (notamment ARM/Raspberry Pi), le GID 1000 existe déjà et
# `groupadd -g 1000` échoue avec "GID already exists".
RUN mkdir -p /app/.baileys_auth /app/db /app/media /app/exports \
    && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV VIEWER_PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.VIEWER_PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# tini gère correctement SIGTERM/reap des processus zombies -> arrêt propre du conteneur
ENTRYPOINT ["tini", "--"]
CMD ["node", "server.js"]
