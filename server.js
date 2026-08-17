/**
 * Point d'entrée unique du conteneur Docker.
 * Lance dans le même process :
 *  - le worker d'archivage WhatsApp (index.js -> Baileys)
 *  - l'interface web de consultation + QR code (viewer.js -> Express)
 *
 * Un seul process = un seul conteneur simple à gérer depuis CasaOS,
 * un seul port à exposer, un seul healthcheck.
 */
const { startViewer } = require('./viewer');
const { start: startWhatsapp } = require('./index');

console.log('[INFO] Démarrage de l\'archive WhatsApp...');

startViewer();

startWhatsapp().catch((err) => {
  console.error('[ERREUR FATALE] worker WhatsApp:', err);
  process.exit(1);
});

process.on('SIGINT', () => {
  console.log('\nArrêt en cours...');
  process.exit(0);
});
process.on('SIGTERM', () => {
  console.log('\nArrêt (SIGTERM) en cours...');
  process.exit(0);
});
