#!/bin/bash
# Prépare les dossiers de données avec les bonnes permissions AVANT le
# premier "docker compose up". Le conteneur tourne en utilisateur non-root
# (UID/GID 1000), donc les volumes montés doivent lui appartenir, sinon
# l'app plante au démarrage avec une erreur SQLITE_CANTOPEN.
#
# Usage : ./setup.sh   (une seule fois, avant le premier démarrage)
set -e

echo "[INFO] Création des dossiers de données..."
mkdir -p data/auth data/db data/media data/exports

echo "[INFO] Attribution des droits à l'UID/GID 1000 (utilisateur du conteneur)..."
if [ "$(id -u)" -ne 0 ]; then
  sudo chown -R 1000:1000 data/
else
  chown -R 1000:1000 data/
fi

echo "[OK] Dossiers prêts. Tu peux maintenant lancer :"
echo "  docker compose up -d --build"
