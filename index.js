/**
 * Sauvegarde automatique et continue de SON PROPRE compte WhatsApp.
 * Version Baileys : pas de navigateur Chromium, parle directement le
 * protocole WhatsApp Web via WebSocket -> beaucoup plus léger,
 * adapté à un Raspberry Pi avec peu de RAM (2 Go).
 *
 * - Capture chaque message (texte, média) dès réception/envoi
 * - Détecte les suppressions et les marque (sans perdre le contenu déjà archivé)
 * - Détecte les éditions de message et garde l'historique
 */
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  Browsers,
} = require('@whiskeysockets/baileys');
const qrcode = require('qrcode-terminal');
const QRCode = require('qrcode');
const { insertMessage, markDeleted, recordEdit, updateBody, getMessageById, fixChatName } = require('./db');
const { setStatus } = require('./status');

const MEDIA_DIR = path.join(__dirname, 'media');
const AUTH_DIR = path.join(__dirname, '.baileys_auth');
if (!fs.existsSync(MEDIA_DIR)) fs.mkdirSync(MEDIA_DIR, { recursive: true });

// Cache des noms de groupes/canaux/newsletters (le pushName d'un message
// n'est JAMAIS le nom du groupe, c'est le nom de l'expéditeur -> il ne faut
// donc pas s'en servir comme chat_name pour un groupe/canal).
const chatNameCache = new Map();

async function resolveChatName(chatId, msg, sock) {
  if (chatNameCache.has(chatId)) return chatNameCache.get(chatId);

  let name = chatId;
  let resolved = false;
  try {
    if (chatId.endsWith('@g.us')) {
      const meta = await sock.groupMetadata(chatId);
      if (meta?.subject) { name = meta.subject; resolved = true; }
    } else if (chatId.endsWith('@newsletter')) {
      if (typeof sock.newsletterMetadata === 'function') {
        const meta = await sock.newsletterMetadata('jid', chatId);
        const n = meta?.name || meta?.thread_metadata?.name?.text || meta?.subject;
        if (n) { name = n; resolved = true; }
      }
    } else {
      // conversation privée -> pushName de l'autre personne (fromMe=false)
      if (!msg.key.fromMe && msg.pushName) { name = msg.pushName; resolved = true; }
    }
  } catch (err) {
    console.warn(`[ATTENTION] impossible de résoudre le nom pour ${chatId}: ${err.message}`);
  }

  // On ne met en cache QUE les résolutions réussies : sinon un échec ponctuel
  // (pas encore dans le store, pas abonné au canal, timeout...) fige
  // définitivement le nom brut (ex: 120363...@newsletter) pour toujours.
  if (resolved) {
    chatNameCache.set(chatId, name);
    // corrige aussi les messages déjà archivés avec le jid brut comme nom
    fixChatName.run(name, chatId, chatId);
  }
  return name;
}

// Logger silencieux par défaut. Mets LOG_LEVEL=debug dans .env (ou en variable
// d'environnement) si tu dois diagnostiquer un problème de connexion.
const logger = pino({ level: process.env.LOG_LEVEL || 'warn' });

function sanitize(str) {
  return String(str || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Les messages éphémères / vue unique enveloppent le vrai contenu dans
 * m.ephemeralMessage.message ou m.viewOnceMessage(V2)?.message.
 * Sans ce déballage, body/type restent vides -> bulles vides côté viewer.
 */
function unwrap(m) {
  if (!m) return m;
  if (m.ephemeralMessage?.message) return unwrap(m.ephemeralMessage.message);
  if (m.viewOnceMessage?.message) return unwrap(m.viewOnceMessage.message);
  if (m.viewOnceMessageV2?.message) return unwrap(m.viewOnceMessageV2.message);
  if (m.viewOnceMessageV2Extension?.message) return unwrap(m.viewOnceMessageV2Extension.message);
  if (m.documentWithCaptionMessage?.message) return unwrap(m.documentWithCaptionMessage.message);
  return m;
}

/** Extrait le texte d'un message, quel que soit son type (texte simple, légende, etc.) */
function extractBody(msg) {
  const m = unwrap(msg.message);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.reactionMessage?.text ||
    ''
  );
}

/** Détermine le type de message (chat, image, video, audio, document, sticker...) */
function extractType(msg) {
  const m = unwrap(msg.message);
  if (!m) return 'unknown';
  if (m.conversation || m.extendedTextMessage) return 'chat';
  if (m.imageMessage) return 'image';
  if (m.videoMessage) return 'video';
  if (m.audioMessage) return 'audio';
  if (m.documentMessage) return 'document';
  if (m.stickerMessage) return 'sticker';
  if (m.reactionMessage) return 'reaction';
  if (m.protocolMessage) return 'protocol';
  return Object.keys(m)[0] || 'unknown';
}

function hasMedia(msg) {
  const m = unwrap(msg.message);
  if (!m) return false;
  return !!(m.imageMessage || m.videoMessage || m.audioMessage || m.documentMessage || m.stickerMessage);
}

/** true si le message ne doit PAS être archivé comme message normal
 * (réactions et protocoles/édition/révocation sont traités à part). */
function isMetaMessage(msg) {
  const m = msg.message;
  if (!m) return true;
  const u = unwrap(m);
  return !!(u.reactionMessage || m.protocolMessage);
}

async function saveMediaIfAny(msg, sock, attempt = 1) {
  if (!hasMedia(msg)) return null;
  try {
    const buffer = await downloadMediaMessage(
      msg,
      'buffer',
      {},
      { logger, reuploadRequest: sock.updateMediaMessage }
    );

    const type = extractType(msg);
    const extMap = { image: 'jpg', video: 'mp4', audio: 'ogg', document: 'bin', sticker: 'webp' };
    const ext = extMap[type] || 'bin';

    const chatId = msg.key.remoteJid;
    const chatFolder = path.join(MEDIA_DIR, sanitize(chatId));
    if (!fs.existsSync(chatFolder)) fs.mkdirSync(chatFolder, { recursive: true });

    const filename = `${sanitize(msg.key.id)}_${Date.now()}.${ext}`;
    const filepath = path.join(chatFolder, filename);
    fs.writeFileSync(filepath, buffer);

    return path.relative(__dirname, filepath);
  } catch (err) {
    // clé média expirée / réseau -> un seul retry après pause, sinon abandon.
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 1500));
      return saveMediaIfAny(msg, sock, attempt + 1);
    }
    console.error(`[ERREUR] téléchargement média (id: ${msg.key.id}):`, err.message);
    return null;
  }
}

async function archiveMessage(msg, sock) {
  try {
    if (!msg.message) return; // message vide (ex: notification système)

    const chatId = msg.key.remoteJid;

    // Édition de message : WhatsApp envoie un protocolMessage type=14 (EDIT)
    // contenant le nouveau texte dans editedMessage. On met à jour le message
    // existant + on garde l'historique dans message_edits, au lieu de l'ignorer.
    const proto = msg.message.protocolMessage;
    if (proto && proto.editedMessage) {
      const targetId = proto.key?.id;
      const existing = targetId && getMessageById.get(targetId);
      if (existing) {
        const newBody = extractBody({ message: proto.editedMessage });
        recordEdit.run(targetId, existing.body, newBody);
        updateBody.run(newBody, targetId);
        console.log(`[INFO] Message édité et archivé (id: ${targetId})`);
      } else {
        console.warn(`[ATTENTION] edit reçu pour id=${targetId} mais message original introuvable en base`);
      }
      return; // ne pas insérer le protocolMessage lui-même
    }

    // Révocation ("supprimer pour tous") : protocolMessage sans editedMessage
    if (proto && proto.key) {
      const targetId = proto.key.id;
      if (targetId && getMessageById.get(targetId)) markDeleted.run(targetId);
      else console.log(`[INFO] protocolMessage (type=${proto.type}) reçu pour id inconnu: ${targetId}`);
      return;
    }

    // Réactions emoji : pas un "message" au sens archive, on les ignore
    // plutôt que de créer une ligne vide dans messages.
    if (isMetaMessage(msg)) return;

    const mediaPath = await saveMediaIfAny(msg, sock);
    const chatName = await resolveChatName(chatId, msg, sock);

    insertMessage.run({
      id: msg.key.id,
      chat_id: chatId,
      chat_name: chatName,
      from_me: msg.key.fromMe ? 1 : 0,
      sender: msg.key.participant || chatId,
      sender_name: msg.pushName || '',
      body: extractBody(msg),
      type: extractType(msg),
      has_media: mediaPath ? 1 : 0,
      media_path: mediaPath,
      timestamp: typeof msg.messageTimestamp === 'number'
        ? msg.messageTimestamp
        : msg.messageTimestamp?.low || Math.floor(Date.now() / 1000),
      raw_json: JSON.stringify(msg),
    });
  } catch (err) {
    console.error('[ERREUR] archivage message:', err.message);
  }
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

  // Récupère la dernière version connue de WhatsApp Web pour limiter le risque de 405
  const { version, isLatest } = await fetchLatestBaileysVersion();
  console.log(`[INFO] Utilisation de WhatsApp Web v${version.join('.')} (isLatest: ${isLatest})`);

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    printQRInTerminal: false, // on gère le QR nous-mêmes ci-dessous
    syncFullHistory: false,   // évite de tout retélécharger -> économise RAM/disque au démarrage
    browser: Browsers.macOS('Desktop'),
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log('Scanne ce QR code avec WhatsApp (Appareils liés) :');
      qrcode.generate(qr, { small: true }); // toujours utile si on consulte les logs du conteneur
      QRCode.toDataURL(qr, { margin: 1, scale: 6 })
        .then((dataUrl) => setStatus({ connection: 'qr', qrDataUrl: dataUrl, lastError: null }))
        .catch((err) => console.error('[ERREUR] génération QR image:', err.message));
    }

    if (connection === 'open') {
      console.log('[OK] Connecté à WhatsApp. Archivage en cours...');
      setStatus({ connection: 'open', qrDataUrl: null, lastError: null, connectedAt: new Date().toISOString() });
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const errorMsg = lastDisconnect?.error?.message;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.warn(`[ATTENTION] Connexion fermée. Code: ${statusCode} | Message: ${errorMsg} | Reconnexion: ${shouldReconnect}`);
      setStatus({ connection: 'close', lastError: errorMsg || `code ${statusCode}` });
      if (shouldReconnect) {
        setTimeout(() => start(), 3000); // petite pause pour éviter de spammer le serveur WhatsApp
      } else {
        console.error('[ERREUR] Déconnecté définitivement (logout depuis le téléphone). Re-scanne le QR code.');
        setStatus({ connection: 'close', lastError: 'Déconnecté (logout). Re-scanne le QR code depuis le téléphone.' });
      }
    }
  });

  // Nom de groupe changé -> on invalide le cache pour le recalculer au prochain message
  sock.ev.on('groups.update', (updates) => {
    for (const u of updates) {
      if (u.id && u.subject) chatNameCache.set(u.id, u.subject);
      else if (u.id) chatNameCache.delete(u.id);
    }
  });

  // Nouveaux messages (reçus ou envoyés depuis un autre appareil lié)
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages) {
      await archiveMessage(msg, sock);
    }
  });

  // Messages supprimés ("pour tous") -> on garde ce qu'on avait déjà archivé et on marque
  sock.ev.on('messages.update', async (updates) => {
    for (const update of updates) {
      const isRevoked = update.update?.messageStubType === 2 || update.update?.message === null;
      if (isRevoked) {
        const id = update.key.id;
        const existing = getMessageById.get(id);
        if (existing) {
          markDeleted.run(id);
          console.log(`[INFO] Message supprimé détecté et conservé (id: ${id})`);
        }
      }
    }
  });

  // Suppression explicite (events.delete) - certains clients envoient ce signal séparément
  sock.ev.on('messages.delete', async (item) => {
    const keys = item.keys || [];
    for (const key of keys) {
      const existing = getMessageById.get(key.id);
      if (existing) {
        markDeleted.run(key.id);
        console.log(`[INFO] Suppression confirmée et conservée (id: ${key.id})`);
      }
    }
  });

  return sock;
}

module.exports = { start };

// Ne se lance automatiquement que si le fichier est exécuté directement
// (node index.js), pas quand il est importé par server.js.
if (require.main === module) {
  start().catch((err) => {
    console.error('[ERREUR FATALE]', err);
    process.exit(1);
  });

  process.on('SIGINT', () => {
    console.log('\nArrêt en cours...');
    process.exit(0);
  });
}
