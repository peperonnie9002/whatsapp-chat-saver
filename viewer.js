/**
 * Interface web légère (lecture seule) pour parcourir les messages et médias
 * archivés par index.js. Conçu pour tourner en parallèle du script d'archivage,
 * sans jamais écrire dans la base.
 *
 * Usage: node viewer.js
 * Puis ouvre http://<ip-du-pi>:3000 depuis n'importe quel appareil de ton réseau local.
 */
const express = require('express');
const path = require('path');
const { db } = require('./db');
const { getStatus } = require('./status');

const PORT = process.env.VIEWER_PORT || 3000;
const app = express();

app.use('/media', express.static(path.join(__dirname, 'media')));

// État de connexion + QR code à scanner, consommé par la page d'accueil
app.get('/api/status', (req, res) => {
  res.json(getStatus());
});

// Utilisé par le HEALTHCHECK Docker : répond 200 tant que le process est vivant
app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

// Liste des conversations avec compteur de messages et dernier message
app.get('/api/chats', (req, res) => {
  const rows = db.prepare(`
    SELECT chat_id, chat_name,
           COUNT(*) as message_count,
           SUM(is_deleted) as deleted_count,
           MAX(timestamp) as last_timestamp
    FROM messages
    GROUP BY chat_id
    ORDER BY last_timestamp DESC
  `).all();
  res.json(rows);
});

// Messages d'une conversation, avec recherche optionnelle
app.get('/api/chats/:chatId/messages', (req, res) => {
  const { chatId } = req.params;
  const { q, deletedOnly } = req.query;

  let query = `SELECT * FROM messages WHERE chat_id = ?`;
  const params = [chatId];

  if (q) {
    query += ` AND body LIKE ?`;
    params.push(`%${q}%`);
  }
  if (deletedOnly === '1') {
    query += ` AND is_deleted = 1`;
  }
  query += ` ORDER BY timestamp ASC`;

  const rows = db.prepare(query).all(...params);
  res.json(rows);
});

// Recherche globale tous chats confondus
app.get('/api/search', (req, res) => {
  const { q } = req.query;
  if (!q) return res.json([]);
  const rows = db.prepare(`
    SELECT * FROM messages WHERE body LIKE ? ORDER BY timestamp DESC LIMIT 200
  `).all(`%${q}%`);
  res.json(rows);
});

app.get('/', (req, res) => {
  res.send(HTML_PAGE);
});

function startViewer() {
  return app.listen(PORT, () => {
    console.log(`[OK] Interface de consultation disponible sur http://localhost:${PORT}`);
    console.log(`[INFO] Depuis un autre appareil du réseau: http://<ip-du-pi>:${PORT}`);
  });
}

module.exports = { app, startViewer };

// Lancement autonome (node viewer.js) si le fichier n'est pas importé.
if (require.main === module) {
  startViewer();
}

// Page unique, simple, sans build step (juste du JS vanilla, aucune lib externe)
const HTML_PAGE = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Archive WhatsApp</title>
<style>
  :root {
    color-scheme: light dark;
    --accent: #25D366;
    --accent-dark: #1da851;
    --bg: #f5f6f7;
    --panel: #ffffff;
    --border: #e3e5e8;
    --text: #1a1a1a;
    --text-dim: #6b7076;
    --bubble: #ffffff;
    --bubble-me: #dcf8c6;
    --bubble-deleted: #fdeaea;
    --danger: #e05353;
    --radius: 14px;
    --shadow: 0 1px 3px rgba(0,0,0,0.06);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f1113;
      --panel: #171a1d;
      --border: #262a2e;
      --text: #eaeaea;
      --text-dim: #8a9096;
      --bubble: #1f2327;
      --bubble-me: #1e3a2a;
      --bubble-deleted: #3a1f1f;
      --shadow: 0 1px 4px rgba(0,0,0,0.35);
    }
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    margin: 0; height: 100vh; display: flex;
    background: var(--bg); color: var(--text);
    -webkit-font-smoothing: antialiased;
  }
  #sidebar {
    width: 320px; flex-shrink: 0; display: flex; flex-direction: column;
    background: var(--panel); border-right: 1px solid var(--border);
  }
  #sidebar-header {
    padding: 14px 16px; border-bottom: 1px solid var(--border);
    display: flex; align-items: center; gap: 10px;
  }
  #sidebar-header h1 { font-size: 1.05em; margin: 0; flex: 1; }
  #search-bar { padding: 10px 12px; border-bottom: 1px solid var(--border); }
  #search-bar input {
    width: 100%; padding: 9px 12px; border-radius: 20px; border: 1px solid var(--border);
    background: var(--bg); color: var(--text); font-size: 0.9em; outline: none;
    transition: border-color .15s;
  }
  #search-bar input:focus { border-color: var(--accent); }
  #chat-list { flex: 1; overflow-y: auto; }
  .chat-item {
    padding: 12px 16px; border-bottom: 1px solid var(--border); cursor: pointer;
    display: flex; align-items: center; gap: 12px; transition: background .12s;
  }
  .chat-item:hover { background: rgba(127,127,127,0.08); }
  .chat-item.active { background: rgba(37,211,102,0.12); }
  .avatar {
    width: 42px; height: 42px; border-radius: 50%; flex-shrink: 0;
    background: linear-gradient(135deg, var(--accent), var(--accent-dark));
    color: #fff; display: flex; align-items: center; justify-content: center;
    font-weight: 600; font-size: 0.95em; text-transform: uppercase;
  }
  .chat-info { min-width: 0; flex: 1; }
  .chat-name { font-weight: 600; font-size: 0.93em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chat-meta { font-size: 0.78em; color: var(--text-dim); margin-top: 2px; }
  .chat-meta .del-count { color: var(--danger); }
  #main { flex: 1; display: flex; flex-direction: column; overflow: hidden; min-width: 0; }
  #toolbar {
    padding: 12px 20px; border-bottom: 1px solid var(--border); background: var(--panel);
    display: flex; align-items: center; gap: 14px;
  }
  #toolbar h2 { margin: 0; font-size: 1em; font-weight: 600; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #sidebar-toggle { display: none; background: none; border: none; font-size: 1.3em; cursor: pointer; color: var(--text); }
  .toggle-label {
    display: flex; align-items: center; gap: 6px; font-size: 0.85em; color: var(--text-dim); cursor: pointer; user-select: none;
  }
  #messages {
    flex: 1; overflow-y: auto; padding: 20px;
    background-image: radial-gradient(rgba(127,127,127,0.05) 1px, transparent 1px);
    background-size: 18px 18px;
  }
  .date-sep {
    text-align: center; margin: 18px 0 12px; font-size: 0.75em; color: var(--text-dim);
  }
  .date-sep span {
    background: var(--panel); padding: 4px 12px; border-radius: 12px; box-shadow: var(--shadow);
  }
  .msg {
    margin-bottom: 10px; max-width: 68%; padding: 9px 13px; border-radius: var(--radius);
    background: var(--bubble); box-shadow: var(--shadow); animation: fade-in .15s ease-out;
  }
  @keyframes fade-in { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: translateY(0); } }
  .msg.from-me { margin-left: auto; background: var(--bubble-me); }
  .msg.deleted { background: var(--bubble-deleted); border: 1px dashed var(--danger); }
  .msg-meta { font-size: 0.72em; color: var(--text-dim); margin-bottom: 4px; display: flex; align-items: center; gap: 6px; }
  .msg-body { white-space: pre-wrap; word-break: break-word; font-size: 0.94em; line-height: 1.4; }
  .msg img, .msg video { max-width: 100%; border-radius: 8px; display: block; margin-top: 6px; }
  .msg audio { margin-top: 6px; width: 220px; max-width: 100%; }
  .msg a { color: var(--accent-dark); }
  .badge {
    display: inline-block; font-size: 0.68em; padding: 2px 7px; border-radius: 8px;
    background: var(--danger); color: white; font-weight: 600; letter-spacing: .02em;
  }
  #empty-state, #loading-state {
    height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center;
    color: var(--text-dim); gap: 10px; text-align: center; padding: 20px;
  }
  #empty-state .icon, #loading-state .icon { font-size: 2.4em; opacity: 0.5; }
  .spinner {
    width: 22px; height: 22px; border-radius: 50%;
    border: 3px solid var(--border); border-top-color: var(--accent);
    animation: spin .7s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  #connect-overlay {
    position: fixed; inset: 0; z-index: 50; background: var(--bg);
    display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 16px;
    text-align: center; padding: 24px;
  }
  #connect-overlay.hidden { display: none; }
  #connect-overlay h1 { margin: 0; font-size: 1.3em; }
  #connect-overlay p { margin: 0; color: var(--text-dim); max-width: 360px; line-height: 1.5; }
  #connect-overlay img {
    width: 260px; height: 260px; background: #fff; padding: 12px; border-radius: 12px; box-shadow: var(--shadow);
  }
  #connect-overlay .status-pill {
    font-size: 0.8em; padding: 4px 12px; border-radius: 20px; background: rgba(127,127,127,0.15); color: var(--text-dim);
  }
  #connect-overlay .status-pill.err { background: rgba(224,83,83,0.15); color: var(--danger); }
  ::-webkit-scrollbar { width: 8px; }
  ::-webkit-scrollbar-thumb { background: rgba(127,127,127,0.3); border-radius: 4px; }
  @media (max-width: 760px) {
    #sidebar {
      position: fixed; inset: 0; z-index: 20; width: 100%;
      transform: translateX(0); transition: transform .2s ease;
    }
    #sidebar.hidden { transform: translateX(-100%); }
    #sidebar-toggle { display: inline-block; }
    #main { width: 100%; }
    .msg { max-width: 85%; }
  }
</style>
</head>
<body>
  <div id="connect-overlay" class="hidden">
    <div id="connect-icon" class="icon" style="font-size:2.4em;">📱</div>
    <h1 id="connect-title">Connexion à WhatsApp…</h1>
    <p id="connect-text">Ouvre WhatsApp sur ton téléphone → Réglages → Appareils liés → Lier un appareil, puis scanne le QR code ci-dessous.</p>
    <img id="connect-qr" alt="QR code WhatsApp" style="display:none;">
    <div class="spinner" id="connect-spinner"></div>
    <div class="status-pill" id="connect-pill">connexion en cours…</div>
  </div>
  <div id="sidebar">
    <div id="sidebar-header"><h1>💬 Archive WhatsApp</h1></div>
    <div id="search-bar">
      <input id="search-input" placeholder="Rechercher dans tous les messages...">
    </div>
    <div id="chat-list"></div>
  </div>
  <div id="main">
    <div id="toolbar">
      <button id="sidebar-toggle" aria-label="Conversations">☰</button>
      <h2 id="current-chat-name">Sélectionne une conversation</h2>
      <label class="toggle-label"><input type="checkbox" id="deleted-only"> Supprimés uniquement</label>
    </div>
    <div id="messages">
      <div id="empty-state"><div class="icon">👋</div><div>Choisis une conversation à gauche pour l'afficher ici.</div></div>
    </div>
  </div>

<script>
let currentChatId = null;

function initials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).slice(0, 2) || name[0];
}

function showLoading() {
  document.getElementById('messages').innerHTML =
    '<div id="loading-state"><div class="spinner"></div><div>Chargement…</div></div>';
}

async function loadChats() {
  const res = await fetch('/api/chats');
  const chats = await res.json();
  const list = document.getElementById('chat-list');
  list.innerHTML = chats.map(c => \`
    <div class="chat-item" data-id="\${c.chat_id}" data-name="\${escapeHtml(c.chat_name || c.chat_id)}">
      <div class="avatar">\${escapeHtml(initials(c.chat_name || c.chat_id))}</div>
      <div class="chat-info">
        <div class="chat-name">\${escapeHtml(c.chat_name || c.chat_id)}</div>
        <div class="chat-meta">\${c.message_count} messages\${c.deleted_count > 0 ? \` · <span class="del-count">\${c.deleted_count} supprimé(s)</span>\` : ''}</div>
      </div>
    </div>
  \`).join('');

  list.querySelectorAll('.chat-item').forEach(el => {
    el.addEventListener('click', () => {
      list.querySelectorAll('.chat-item').forEach(x => x.classList.remove('active'));
      el.classList.add('active');
      currentChatId = el.dataset.id;
      document.getElementById('current-chat-name').textContent = el.dataset.name;
      loadMessages();
      if (window.innerWidth <= 760) document.getElementById('sidebar').classList.add('hidden');
    });
  });
}

async function loadMessages() {
  if (!currentChatId) return;
  showLoading();
  const deletedOnly = document.getElementById('deleted-only').checked ? '1' : '0';
  const res = await fetch(\`/api/chats/\${encodeURIComponent(currentChatId)}/messages?deletedOnly=\${deletedOnly}\`);
  const messages = await res.json();
  renderMessages(messages);
}

function renderMessages(messages) {
  const container = document.getElementById('messages');
  if (messages.length === 0) {
    container.innerHTML = '<div id="empty-state"><div class="icon">🗂️</div><div>Aucun message.</div></div>';
    return;
  }

  let html = '';
  let lastDay = null;
  for (const m of messages) {
    const d = new Date(m.timestamp * 1000);
    const dayKey = d.toDateString();
    if (dayKey !== lastDay) {
      html += \`<div class="date-sep"><span>\${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span></div>\`;
      lastDay = dayKey;
    }
    const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const classes = ['msg'];
    if (m.from_me) classes.push('from-me');
    if (m.is_deleted) classes.push('deleted');

    let mediaHtml = '';
    if (m.media_path) {
      const url = '/' + m.media_path.replace(/\\\\\\\\/g, '/');
      if (m.type === 'image' || m.type === 'sticker') {
        mediaHtml = \`<img src="\${url}" loading="lazy">\`;
      } else if (m.type === 'video') {
        mediaHtml = \`<video src="\${url}" controls preload="metadata"></video>\`;
      } else if (m.type === 'audio') {
        mediaHtml = \`<audio src="\${url}" controls preload="none"></audio>\`;
      } else {
        mediaHtml = \`<a href="\${url}" target="_blank">📎 \${url.split('/').pop()}</a>\`;
      }
    }

    html += \`
      <div class="\${classes.join(' ')}">
        <div class="msg-meta">\${m.from_me ? 'Moi' : escapeHtml(m.sender_name || m.sender)} · \${time}\${m.is_deleted ? '<span class="badge">supprimé</span>' : ''}</div>
        <div class="msg-body">\${escapeHtml(m.body || '')}</div>
        \${mediaHtml}
      </div>
    \`;
  }
  container.innerHTML = html;
  container.scrollTop = container.scrollHeight;
}

document.getElementById('deleted-only').addEventListener('change', loadMessages);

document.getElementById('sidebar-toggle').addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('hidden');
});

let searchTimeout;
document.getElementById('search-input').addEventListener('input', (e) => {
  clearTimeout(searchTimeout);
  const q = e.target.value.trim();
  searchTimeout = setTimeout(async () => {
    if (!q) { loadChats(); return; }
    showLoading();
    const res = await fetch('/api/search?q=' + encodeURIComponent(q));
    const results = await res.json();
    document.getElementById('current-chat-name').textContent = \`Résultats pour "\${q}" (\${results.length})\`;
    renderMessages(results);
  }, 300);
});

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

async function pollStatus() {
  try {
    const res = await fetch('/api/status');
    const status = await res.json();
    updateConnectOverlay(status);
  } catch (err) {
    // viewer et worker sont dans le même process normalement ; si ça échoue,
    // on réessaie simplement au prochain tick.
  }
}

function updateConnectOverlay(status) {
  const overlay = document.getElementById('connect-overlay');
  const qrImg = document.getElementById('connect-qr');
  const spinner = document.getElementById('connect-spinner');
  const pill = document.getElementById('connect-pill');
  const title = document.getElementById('connect-title');
  const text = document.getElementById('connect-text');

  if (status.connection === 'open') {
    overlay.classList.add('hidden');
    return;
  }

  overlay.classList.remove('hidden');

  if (status.connection === 'qr' && status.qrDataUrl) {
    qrImg.src = status.qrDataUrl;
    qrImg.style.display = 'block';
    spinner.style.display = 'none';
    title.textContent = 'Scanne ce QR code';
    text.textContent = 'WhatsApp sur ton téléphone → Réglages → Appareils liés → Lier un appareil.';
    pill.textContent = 'en attente du scan';
    pill.classList.remove('err');
  } else if (status.connection === 'close') {
    qrImg.style.display = 'none';
    spinner.style.display = 'none';
    title.textContent = 'Connexion interrompue';
    text.textContent = status.lastError || 'Nouvelle tentative de connexion en cours...';
    pill.textContent = 'déconnecté';
    pill.classList.add('err');
  } else {
    qrImg.style.display = 'none';
    spinner.style.display = 'block';
    title.textContent = 'Connexion à WhatsApp…';
    text.textContent = 'Initialisation en cours, un QR code va apparaître si nécessaire.';
    pill.textContent = 'connexion en cours…';
    pill.classList.remove('err');
  }
}

pollStatus();
setInterval(pollStatus, 2500);
loadChats();
</script>
</body>
</html>`;
