/**
 * État partagé, en mémoire, entre le worker d'archivage (index.js) et
 * l'interface web (viewer.js) lorsqu'ils tournent dans le même process
 * (server.js). Permet d'afficher le QR code et l'état de connexion
 * directement dans le navigateur, sans terminal interactif -> indispensable
 * en conteneur Docker / CasaOS.
 */
const state = {
  connection: 'connecting', // connecting | qr | open | close
  qrDataUrl: null,          // QR code encodé en data URL (image), prêt à afficher en <img>
  lastError: null,
  connectedAt: null,
};

function setStatus(patch) {
  Object.assign(state, patch);
}

function getStatus() {
  return { ...state };
}

module.exports = { setStatus, getStatus };
