/**
 * Exporte la base de sauvegarde en JSON lisible, par conversation.
 * Usage: node export.js            -> exporte tout dans ./exports/
 *        node export.js --deleted  -> exporte uniquement les messages supprimés
 */
const fs = require('fs');
const path = require('path');
const { db } = require('./db');

const onlyDeleted = process.argv.includes('--deleted');
const OUT_DIR = path.join(__dirname, 'exports');
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

const query = onlyDeleted
  ? `SELECT * FROM messages WHERE is_deleted = 1 ORDER BY chat_id, timestamp`
  : `SELECT * FROM messages ORDER BY chat_id, timestamp`;

const rows = db.prepare(query).all();

const byChat = {};
for (const row of rows) {
  const key = row.chat_name || row.chat_id;
  if (!byChat[key]) byChat[key] = [];
  byChat[key].push({
    date: new Date(row.timestamp * 1000).toISOString(),
    from: row.from_me ? 'Moi' : (row.sender_name || row.sender),
    body: row.body,
    type: row.type,
    media: row.media_path,
    supprime: !!row.is_deleted,
    edite: !!row.is_edited,
  });
}

for (const [chatName, messages] of Object.entries(byChat)) {
  const safeName = chatName.replace(/[^a-zA-Z0-9_-]/g, '_');
  const filepath = path.join(OUT_DIR, `${safeName}.json`);
  fs.writeFileSync(filepath, JSON.stringify(messages, null, 2), 'utf-8');
}

console.log(`[OK] Export terminé : ${Object.keys(byChat).length} conversation(s) -> ${OUT_DIR}`);
if (onlyDeleted) {
  console.log(`[INFO] ${rows.length} message(s) supprimé(s) exporté(s).`);
}
