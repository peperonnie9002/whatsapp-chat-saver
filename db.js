const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_DIR = path.join(__dirname, 'db');
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

let db;
try {
  db = new Database(path.join(DB_DIR, 'whatsapp.sqlite'));
} catch (err) {
  if (err.code === 'SQLITE_CANTOPEN') {
    console.error(
      '[ERREUR FATALE] Impossible d\'ouvrir/créer la base SQLite dans ' + DB_DIR + '.\n' +
      'Cause la plus probable : le dossier monté en volume (ex: ./data/db sur ' +
      'l\'hôte) appartient à root alors que le conteneur tourne en utilisateur ' +
      'non-root (UID 1000).\n' +
      'Corrige les droits sur le Raspberry Pi puis relance le conteneur :\n' +
      '  sudo chown -R 1000:1000 ./data\n' +
      '  docker compose up -d --force-recreate'
    );
  }
  throw err;
}
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS messages (
  id            TEXT PRIMARY KEY,      -- id WhatsApp du message
  chat_id       TEXT NOT NULL,         -- id de la conversation
  chat_name     TEXT,
  from_me       INTEGER,               -- 1 si envoyé par toi, 0 sinon
  sender        TEXT,                  -- numéro/contact de l'expéditeur
  sender_name   TEXT,
  body          TEXT,                  -- texte du message
  type          TEXT,                  -- chat, image, video, audio, document, sticker...
  has_media     INTEGER DEFAULT 0,
  media_path    TEXT,                  -- chemin local du fichier média sauvegardé
  timestamp     INTEGER,               -- timestamp WhatsApp (epoch seconds)
  received_at   TEXT DEFAULT (datetime('now')), -- quand TON Pi l'a reçu/archivé
  is_deleted    INTEGER DEFAULT 0,     -- 1 si supprimé après coup
  deleted_at    TEXT,                  -- quand la suppression a été détectée
  is_edited     INTEGER DEFAULT 0,
  raw_json      TEXT                   -- objet message brut complet, au cas où
);

CREATE TABLE IF NOT EXISTS message_edits (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id    TEXT,
  old_body      TEXT,
  new_body      TEXT,
  edited_at     TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id);
CREATE INDEX IF NOT EXISTS idx_messages_deleted ON messages(is_deleted);
CREATE INDEX IF NOT EXISTS idx_messages_timestamp ON messages(timestamp);
`);

// Migration one-shot : d'anciennes versions marquaient has_media=1 même quand
// le téléchargement échouait (media_path resté NULL) -> bulles cassées.
db.exec(`UPDATE messages SET has_media = 0 WHERE has_media = 1 AND (media_path IS NULL OR media_path = '')`);

const insertMessage = db.prepare(`
INSERT OR IGNORE INTO messages
(id, chat_id, chat_name, from_me, sender, sender_name, body, type, has_media, media_path, timestamp, raw_json)
VALUES (@id, @chat_id, @chat_name, @from_me, @sender, @sender_name, @body, @type, @has_media, @media_path, @timestamp, @raw_json)
`);

const markDeleted = db.prepare(`
UPDATE messages SET is_deleted = 1, deleted_at = datetime('now') WHERE id = ?
`);

const recordEdit = db.prepare(`
INSERT INTO message_edits (message_id, old_body, new_body) VALUES (?, ?, ?)
`);

const updateBody = db.prepare(`
UPDATE messages SET body = ?, is_edited = 1 WHERE id = ?
`);

const getMessageById = db.prepare(`SELECT * FROM messages WHERE id = ?`);

const fixChatName = db.prepare(`
UPDATE messages SET chat_name = ? WHERE chat_id = ? AND (chat_name IS NULL OR chat_name = chat_id OR chat_name = ?)
`);

module.exports = {
  db,
  insertMessage,
  markDeleted,
  recordEdit,
  updateBody,
  getMessageById,
  fixChatName,
};
