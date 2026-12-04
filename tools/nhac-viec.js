// =========================================================================
// CÔNG CỤ: DANH SÁCH CÔNG VIỆC & GHI NHỚ HỌC (GITHUB SYNC + GEMINI AI)
// Tương thích 2 chiều 100% với Tampermonkey HIS BVTW Huế v3.1.0
// =========================================================================

const GH_REPO = {
  owner: 'phanthieuhuan175-coder',
  repo: 'WEB-APP',
  branch: 'main',
  filePath: 'data/sticky-notes.json'
};

const STORAGE_NOTES_KEY = 'PWA_STICKY_NOTES_V2';
const STORAGE_DELETED_KEY = 'PWA_STICKY_DELETED_V2';
const STORAGE_TOKEN_KEY = 'PWA_GITHUB_PAT_V1';
const STORAGE_GEMINI_KEY = 'PWA_GEMINI_API_KEY_V1';
const STORAGE_GEMINI_MODEL = 'PWA_GEMINI_MODEL_V1';
const STORAGE_GEMINI_AUTO = 'PWA_GEMINI_AUTO_V1';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEPRECATED_GEMINI_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.0-flash']);
const DELETED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const AI_BATCH_SIZE = 8;

const LEVELS = {
  red: { id: 'red', label: 'Tối cấp', short: 'Đỏ', priority: 0, intervalMs: 90 * 1000, color: '#ef4444', soft: '#fef2f2' },
  yellow: { id: 'yellow', label: 'Gấp', short: 'Vàng', priority: 1, intervalMs: 180 * 1000, color: '#eab308', soft: '#fefce8' },
  green: { id: 'green', label: 'Không gấp', short: 'Xanh lá', priority: 2, intervalMs: 600 * 1000, color: '#22c55e', soft: '#f0fdf4' },
  blue: { id: 'blue', label: 'Vô hạn', short: 'Xanh dương', priority: 3, intervalMs: 24 * 3600 * 1000, color: '#2563EB', soft: '#EFF6FF' }
};

const LEVEL_ORDER = ['blue', 'green', 'yellow', 'red'];

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const binary = atob((b64 || '').replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pruneDeleted(map) {
  const cutoff = Date.now() - DELETED_TTL_MS;
  const out = {};
  for (const [id, ts] of Object.entries(map || {})) {
    if (typeof ts === 'number' && ts >= cutoff) out[id] = ts;
  }
  return out;
}

function getLocalDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getWeekdayVi(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][dt.getDay()] || '';
}

function getDateDiffDays(dueDateStr) {
  if (!dueDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dueDateStr)) return null;
  const now = new Date();
  const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const [y, m, d] = dueDateStr.split('-').map(Number);
  const dueMid = new Date(y, m - 1, d).getTime();
  return Math.round((dueMid - todayMid) / 86400000);
}

function formatShortDate(dueDateStr) {
  if (!dueDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dueDateStr)) return '';
  const [, m, d] = dueDateStr.split('-');
  return `${d}/${m}`;
}

function normalizeDateStr(val) {
  if (!val || typeof val !== 'string') return null;
  const s = val.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function normalizeTimeStr(val) {
  if (!val || typeof val !== 'string') return null;
  const s = val.trim();
  return /^\d{2}:\d{2}$/.test(s) ? s : null;
}

function normalizeNote(n) {
  const cfg = LEVELS[n.level] || LEVELS.blue;
  const now = Date.now();
  return {
    id: n.id || ('sn_' + now + '_' + Math.random().toString(36).slice(2, 7)),
    text: String(n.text || '').trim(),
    rawText: typeof n.rawText === 'string' ? n.rawText : '',
    patient: String(n.patient || '').trim(),
    level: cfg.id,
    intervalMs: n.intervalMs || cfg.intervalMs,
    category: n.category === 'study' ? 'study' : 'task',
    dueDate: normalizeDateStr(n.dueDate),
    dueTime: normalizeTimeStr(n.dueTime),
    aiParsed: !!n.aiParsed,
    groupId: n.groupId || null,
    createdAt: n.createdAt || now,
    updatedAt: n.updatedAt || n.createdAt || now,
    completed: !!n.completed,
    pinned: typeof n.pinned === 'boolean' ? n.pinned : true
  };
}

function getDueBadgeInfo(note) {
  if (!note.dueDate) return null;
  const diff = getDateDiffDays(note.dueDate);
  const wd = getWeekdayVi(note.dueDate);
  const dm = formatShortDate(note.dueDate);
  const timePart = note.dueTime ? ` • ${note.dueTime}` : '';

  if (diff < 0) {
    return {
      kind: 'past',
      label: `⚠️ Đã qua • ${wd} ${dm}${timePart}`,
      border: '#dc2626', bg: '#fef2f2', color: '#b91c1c'
    };
  }
  if (diff === 0) {
    return {
      kind: 'today',
      label: `🔥 Hôm nay (${wd} ${dm})${timePart}`,
      border: '#ea580c', bg: '#fff7ed', color: '#c2410c'
    };
  }
  if (diff === 1) {
    return {
      kind: 'tomorrow',
      label: `⏰ Ngày mai (${wd} ${dm})${timePart}`,
      border: '#d97706', bg: '#fffbeb', color: '#b45309'
    };
  }
  return {
    kind: 'upcoming',
    label: `📅 ${wd} ${dm}${timePart}`,
    border: '#0284c7', bg: '#f0f9ff', color: '#0369a1'
  };
}

function injectScopedStyles() {
  if (document.getElementById('nv-scoped-styles')) return;
  const style = document.createElement('style');
  style.id = 'nv-scoped-styles';
  style.textContent = `
    .nv-sync-row {
      display: flex; align-items: center; justify-content: space-between;
      gap: 8px; flex-wrap: wrap;
    }
    .nv-status-pill {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 12px; font-weight: 700; color: var(--river-deep);
      background: var(--river-soft); border: 1px solid var(--river-border);
      padding: 5px 10px; border-radius: 999px;
    }
    .nv-status-pill[data-state="error"] {
      background: var(--danger-bg); color: var(--danger-text); border-color: var(--danger-border);
    }
    .nv-status-pill[data-state="ok"] {
      background: var(--success-bg); color: var(--success-text); border-color: var(--success-border);
    }
    .nv-sync-actions { display: flex; gap: 6px; flex-wrap: wrap; }
    .nv-btn-ai {
      border: 1px solid #c4b5fd; background: #f5f3ff; color: #6d28d9;
      padding: 5px 10px; border-radius: 9px; font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .nv-btn-ai:disabled { opacity: 0.55; cursor: not-allowed; }
    .nv-token-box {
      margin-top: 12px; padding-top: 12px;
      border-top: 1px dashed var(--border-soft);
      display: none;
    }
    .nv-token-box.open { display: block; }
    .nv-two-col {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px;
    }
    .nv-cat-row {
      display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px;
    }
    .nv-cat-btn {
      border: 1.5px solid var(--border-soft); background: #FFFFFF;
      border-radius: 10px; padding: 8px 6px; font-size: 12.5px; font-weight: 700;
      color: var(--text-muted); cursor: pointer;
    }
    .nv-cat-btn.active {
      border-color: var(--river-deep); background: var(--river-soft); color: var(--river-deep);
    }
    .nv-cat-btn.active.study {
      border-color: #7c3aed; background: #f5f3ff; color: #6d28d9;
    }
    .nv-level-row {
      display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 6px; margin-top: 2px;
    }
    .nv-level-btn {
      border: 1.5px solid var(--border-soft);
      background: #FFFFFF; border-radius: 10px;
      padding: 8px 4px; font-size: 11.5px; font-weight: 700;
      color: var(--text-main); cursor: pointer;
      display: flex; align-items: center; justify-content: center; gap: 4px;
      transition: all 0.14s ease;
    }
    .nv-level-dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
    .nv-level-btn.active {
      border-color: var(--lvl-color);
      background: var(--lvl-soft);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--lvl-color) 22%, transparent);
    }
    .nv-filter-tabs {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
      margin-bottom: 10px;
    }
    .nv-filter-btn {
      border: 1px solid var(--border-soft); background: var(--bg-page);
      color: var(--text-muted); border-radius: 10px;
      padding: 8px 4px; font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .nv-filter-btn.active {
      background: var(--river-deep); color: #FFFDF9; border-color: var(--river-deep);
    }
    .nv-search-input {
      width: 100%; box-sizing: border-box; border: 1px solid var(--border-soft);
      border-radius: 10px; padding: 9px 12px; font-size: 13.5px;
      margin-bottom: 10px; background: #FFFFFF; color: var(--text-main);
    }
    .nv-section-hdr {
      font-size: 11.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px;
      padding: 6px 10px; border-radius: 8px; margin-top: 4px;
      display: flex; justify-content: space-between; align-items: center;
    }
    .nv-section-hdr.upcoming { background: #e0f2fe; color: #0369a1; }
    .nv-section-hdr.undated { background: #f1f5f9; color: #475569; }
    .nv-section-hdr.past { background: #fee2e2; color: #b91c1c; }

    .nv-list { display: flex; flex-direction: column; gap: 9px; }
    .nv-item {
      background: #FFFFFF;
      border: 1px solid var(--border-soft);
      border-left: 5px solid var(--item-color, #2563EB);
      border-radius: 12px;
      padding: 11px 12px;
      display: flex; flex-direction: column; gap: 7px;
    }
    .nv-item.past-due { background: #fff7f7; border-color: #fecaca; }
    .nv-item.due-today { background: #fffaf0; border-color: #fed7aa; }
    .nv-item.done { opacity: 0.65; background: #FAF7F2; }
    .nv-item-top { display: flex; align-items: flex-start; gap: 10px; }
    .nv-checkbox {
      width: 20px; height: 20px; margin-top: 2px;
      accent-color: var(--river-deep); cursor: pointer; flex-shrink: 0;
    }
    .nv-item-main { flex: 1; min-width: 0; }
    .nv-badges { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 5px; align-items: center; }
    .nv-due-badge {
      font-size: 11px; font-weight: 800; padding: 2px 8px; border-radius: 999px;
      border: 1px solid transparent; display: inline-flex; align-items: center;
    }
    .nv-item-patient {
      font-size: 12px; font-weight: 700; color: var(--river-main);
      margin-bottom: 3px; word-break: break-word;
    }
    .nv-item-text {
      font-size: 14.5px; font-weight: 600; color: var(--text-main);
      line-height: 1.45; word-break: break-word;
    }
    .nv-item-raw {
      font-size: 11.5px; color: var(--text-muted); margin-top: 3px;
      font-style: italic; word-break: break-word;
    }
    .nv-item.done .nv-item-text { text-decoration: line-through; color: var(--text-muted); }
    .nv-item-foot {
      display: flex; align-items: center; justify-content: space-between;
      gap: 6px; padding-top: 6px; border-top: 1px dashed var(--border-soft);
      flex-wrap: wrap;
    }
    .nv-meta {
      display: flex; align-items: center; gap: 6px;
      font-size: 11px; color: var(--text-muted);
    }
    .nv-lvl-tag {
      font-size: 10.5px; font-weight: 700; padding: 2px 7px;
      border-radius: 999px; color: #FFFFFF;
    }
    .nv-item-btns { display: flex; gap: 5px; flex-wrap: wrap; }
    .nv-btn-del {
      border: 1px solid var(--danger-border); background: var(--danger-bg);
      color: var(--danger-text); padding: 4px 9px; font-size: 12px;
      font-weight: 700; border-radius: 8px; cursor: pointer;
    }
    .nv-textarea {
      width: 100%; box-sizing: border-box; border: 1px solid var(--border-soft);
      border-radius: 10px; padding: 9px 11px; font-size: 14px; font-family: inherit;
      resize: vertical; min-height: 62px; color: var(--text-main); background: #FFFFFF;
    }
    .nv-dp-backdrop {
      position: fixed; inset: 0; background: rgba(15, 23, 42, 0.48);
      z-index: 9999; display: none; align-items: center; justify-content: center;
      padding: 12px;
    }
    .nv-dp-backdrop.open { display: flex; }
    .nv-dp-modal {
      width: 340px; max-width: 100%; background: #FFFFFF;
      border: 2px solid var(--river-deep); border-radius: 14px;
      box-shadow: 0 18px 40px rgba(0,0,0,0.32); overflow: hidden;
      display: flex; flex-direction: column; color: var(--text-main);
    }
    .nv-dp-header {
      background: var(--river-deep); color: #FFFDF9; padding: 10px 14px;
      display: flex; justify-content: space-between; align-items: center;
      font-size: 14px; font-weight: 700;
    }
    .nv-dp-close {
      background: rgba(255,255,255,0.2); border: none; color: #FFFDF9;
      border-radius: 6px; padding: 2px 8px; font-size: 13px; font-weight: 700; cursor: pointer;
    }
    .nv-dp-body {
      padding: 12px; display: flex; flex-direction: column; gap: 10px;
    }
    .nv-dp-preview {
      font-size: 12px; color: var(--text-muted); background: var(--bg-page);
      border: 1px solid var(--border-soft); border-radius: 8px; padding: 6px 9px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .nv-dp-presets {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px;
    }
    .nv-dp-chip {
      border: 1px solid var(--border-soft); background: var(--bg-page); color: var(--text-main);
      border-radius: 8px; padding: 6px 4px; font-size: 11.5px; font-weight: 700;
      cursor: pointer; text-align: center;
    }
    .nv-dp-chip.active {
      background: var(--river-deep); border-color: var(--river-deep); color: #FFFDF9;
    }
    .nv-dp-nav {
      display: flex; justify-content: space-between; align-items: center;
    }
    .nv-dp-nav-btn {
      border: 1px solid var(--border-soft); background: #FFFFFF; color: var(--text-main);
      border-radius: 8px; width: 32px; height: 30px; font-size: 16px; font-weight: 700; cursor: pointer;
    }
    .nv-dp-month { font-size: 14px; font-weight: 800; color: var(--text-main); }
    .nv-dp-weekdays, .nv-dp-grid {
      display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; text-align: center;
    }
    .nv-dp-weekdays span { font-size: 11.5px; font-weight: 800; color: var(--text-muted); padding: 2px 0; }
    .nv-dp-weekdays span:last-child { color: #dc2626; }
    .nv-dp-day {
      height: 34px; border-radius: 8px; border: 1px solid transparent;
      background: #FFFFFF; color: var(--text-main); font-size: 13px; font-weight: 600;
      cursor: pointer; display: flex; align-items: center; justify-content: center;
    }
    .nv-dp-day.other-month { color: #cbd5e1; font-weight: 500; }
    .nv-dp-day.today { border-color: #0284c7; color: #0369a1; background: #f0f9ff; font-weight: 800; }
    .nv-dp-day.selected { background: var(--river-deep) !important; color: #FFFDF9 !important; border-color: var(--river-deep) !important; font-weight: 800; }
    .nv-dp-time-box {
      border-top: 1px dashed var(--border-soft); padding-top: 8px;
      display: flex; flex-direction: column; gap: 7px;
    }
    .nv-dp-time-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
    }
    .nv-dp-time-row label { font-size: 12.5px; font-weight: 700; color: var(--text-main); }
    .nv-dp-time-row input[type="time"] {
      border: 1px solid var(--border-soft); border-radius: 8px; padding: 5px 8px;
      font-size: 13px; font-weight: 700; color: var(--text-main); background: #FFFFFF;
    }
    .nv-dp-time-chips {
      display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px;
    }
    .nv-dp-footer {
      padding: 10px 12px; background: var(--bg-page); border-top: 1px solid var(--border-soft);
      display: flex; justify-content: space-between; align-items: center; gap: 6px;
    }
    .nv-dp-footer-right { display: flex; gap: 6px; }
  `;
  document.head.appendChild(style);
}

export default {
  id: 'nhac-viec',
  name: 'Công việc',
  title: 'Danh Sách Công Việc',
  subtitle: 'Đồng bộ HIS Edge + Gemini AI phân mốc & Ghi nhớ học',
  accent: 'river',
  icon: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M9 11l3 3L22 4"></path>
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>
    </svg>
  `,

  render(container, { showToast }) {
    injectScopedStyles();

    let notes = [];
    let deletedIds = {};
    let remoteSha = null;
    let isSyncing = false;
    let isAiBusy = false;
    let pendingPush = false;
    let selectedLevel = 'blue';
    let selectedCategory = 'task';
    let filterMode = 'tasks'; // tasks | study | done
    let searchQuery = '';
    let editingId = null;

    function loadLocal() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_NOTES_KEY) || '[]');
        notes = Array.isArray(raw) ? raw.map(normalizeNote) : [];
      } catch (_) { notes = []; }
      try {
        deletedIds = pruneDeleted(JSON.parse(localStorage.getItem(STORAGE_DELETED_KEY) || '{}'));
      } catch (_) { deletedIds = {}; }
    }

    function saveLocal() {
      try {
        localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(notes));
        localStorage.setItem(STORAGE_DELETED_KEY, JSON.stringify(pruneDeleted(deletedIds)));
      } catch (_) {}
    }

    function getToken() {
      try { return (localStorage.getItem(STORAGE_TOKEN_KEY) || '').trim(); } catch (_) { return ''; }
    }
    function setToken(val) {
      try { localStorage.setItem(STORAGE_TOKEN_KEY, (val || '').trim()); } catch (_) {}
    }
    function getGeminiKey() {
      try { return (localStorage.getItem(STORAGE_GEMINI_KEY) || '').trim(); } catch (_) { return ''; }
    }
    function setGeminiKey(val) {
      try { localStorage.setItem(STORAGE_GEMINI_KEY, (val || '').trim()); } catch (_) {}
    }
    function normalizeModelName(val) {
      return String(val || '').trim().replace(/^models\//i, '');
    }
    function getGeminiModel() {
      try {
        const saved = normalizeModelName(localStorage.getItem(STORAGE_GEMINI_MODEL));
        if (!saved || DEPRECATED_GEMINI_MODELS.has(saved)) {
          localStorage.setItem(STORAGE_GEMINI_MODEL, DEFAULT_GEMINI_MODEL);
          return DEFAULT_GEMINI_MODEL;
        }
        return saved;
      } catch (_) {
        return DEFAULT_GEMINI_MODEL;
      }
    }
    function setGeminiModel(val) {
      try {
        const clean = normalizeModelName(val) || DEFAULT_GEMINI_MODEL;
        localStorage.setItem(STORAGE_GEMINI_MODEL, clean);
      } catch (_) {}
    }
    function isAutoAi() {
      try {
        const v = localStorage.getItem(STORAGE_GEMINI_AUTO);
        return v === null ? true : v === 'true';
      } catch (_) { return true; }
    }
    function setAutoAi(v) {
      try { localStorage.setItem(STORAGE_GEMINI_AUTO, String(!!v)); } catch (_) {}
    }

    container.innerHTML = `
      <div class="card">
        <div class="nv-sync-row">
          <div id="nv-status-pill" class="nv-status-pill" data-state="idle">☁️ Chưa đồng bộ</div>
          <div class="nv-sync-actions">
            <button type="button" id="nv-btn-ai-batch" class="nv-btn-ai">✨ AI chuẩn hóa</button>
            <button type="button" id="nv-btn-sync" class="btn-mini">↻ Sync</button>
            <button type="button" id="nv-btn-token-toggle" class="btn-mini autumn">⚙ Cài đặt</button>
          </div>
        </div>
        <div id="nv-token-box" class="nv-token-box">
          <div class="form-grid one-col">
            <div class="field">
              <label for="nv-token-input">
                <span>GitHub PAT (lưu trên máy này)</span>
                <span>${GH_REPO.owner}/${GH_REPO.repo}</span>
              </label>
              <input id="nv-token-input" type="password" placeholder="Dán mã github_pat_... vào đây" autocomplete="off" />
            </div>
            <div class="field">
              <label for="nv-gemini-input">
                <span>Gemini API Key (Google AI Studio)</span>
                <span>Tách mốc & Ghi nhớ học</span>
              </label>
              <input id="nv-gemini-input" type="password" placeholder="Dán mã AIzaSy... vào đây" autocomplete="off" />
            </div>
            <div class="field">
              <label for="nv-gemini-model">Model Gemini (chọn hoặc tự gõ tên model)</label>
              <input id="nv-gemini-model" type="text" list="nv-gemini-model-list" placeholder="gemini-3.5-flash-lite" autocomplete="off" />
              <datalist id="nv-gemini-model-list">
                <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Mặc định - Khuyên dùng)</option>
                <option value="gemini-3.5-flash">gemini-3.5-flash</option>
                <option value="gemini-2.5-flash-lite">gemini-2.5-flash-lite (Tài khoản cũ)</option>
              </datalist>
            </div>
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:var(--text-main);">
              <input id="nv-gemini-auto" type="checkbox" style="width:18px;height:18px;" />
              Tự động dùng AI phân tích ngay khi thêm ghi chú mới
            </label>
          </div>
          <div class="btn-row" style="margin-top:10px;">
            <button type="button" id="nv-btn-save-token" class="btn btn-river">Lưu Cài Đặt & Đồng bộ</button>
          </div>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title">
          <span id="nv-form-heading">Thêm ghi chú mới</span>
          <span id="nv-editing-badge" class="card-title-badge" style="display:none;">Đang sửa</span>
        </h2>
        <div class="form-grid one-col">
          <div class="field warm-focus">
            <label for="nv-input-text">Nội dung (có thể gõ tắt nhiều mốc, AI tự tách)</label>
            <textarea id="nv-input-text" class="nv-textarea" placeholder="VD: Duy Hùng mai T4 RV, mốt T5 nhận thuốc, tái khám 11/12..."></textarea>
          </div>
          <div class="field">
            <label for="nv-input-patient">Bệnh nhân / Ngữ cảnh HIS (giữ nguyên, không bắt buộc)</label>
            <input id="nv-input-patient" type="text" placeholder="VD: HỒ VĂN KEN (VS2610773988)" />
          </div>
          <div class="field">
            <label>Phân loại</label>
            <div class="nv-cat-row">
              <button type="button" id="nv-cat-task" class="nv-cat-btn active">📋 Công việc</button>
              <button type="button" id="nv-cat-study" class="nv-cat-btn">📚 Ghi nhớ học</button>
            </div>
          </div>
          <div id="nv-date-fields" class="nv-two-col">
            <div class="field">
              <label for="nv-input-date">Ngày hạn (tùy chọn)</label>
              <input id="nv-input-date" type="date" />
            </div>
            <div class="field">
              <label for="nv-input-time">Giờ hạn (tùy chọn)</label>
              <input id="nv-input-time" type="time" />
            </div>
          </div>
          <div class="field">
            <label>Mức độ (mặc định Vô hạn để không báo thức ồn trên HIS)</label>
            <div id="nv-level-row" class="nv-level-row"></div>
          </div>
        </div>
        <div class="btn-row">
          <button type="button" id="nv-btn-submit" class="btn btn-primary">+ Thêm ghi chú</button>
          <button type="button" id="nv-btn-cancel-edit" class="btn btn-ghost" style="display:none;">Hủy</button>
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>Danh sách (${getWeekdayVi(getLocalDateStr())} ${formatShortDate(getLocalDateStr())})</span>
          <button type="button" id="nv-btn-clear-done" class="btn-mini autumn" style="display:none;">Dọn đã xong</button>
        </div>
        <div class="nv-filter-tabs">
          <button type="button" class="nv-filter-btn active" data-filter="tasks">Công việc (<span id="nv-cnt-tasks">0</span>)</button>
          <button type="button" class="nv-filter-btn" data-filter="study">Ghi nhớ học (<span id="nv-cnt-study">0</span>)</button>
          <button type="button" class="nv-filter-btn" data-filter="done">Đã xong (<span id="nv-cnt-done">0</span>)</button>
        </div>
        <input id="nv-search-input" class="nv-search-input" type="search" placeholder="🔍 Tìm tên BN, nội dung, ngày (VD: 11/12)..." />
        <div id="nv-list" class="nv-list"></div>
      </div>
      <div id="nv-dp-backdrop" class="nv-dp-backdrop"></div>
    `;

    const statusPill = container.querySelector('#nv-status-pill');
    const aiBatchBtn = container.querySelector('#nv-btn-ai-batch');
    const syncBtn = container.querySelector('#nv-btn-sync');
    const tokenToggleBtn = container.querySelector('#nv-btn-token-toggle');
    const tokenBox = container.querySelector('#nv-token-box');
    const tokenInput = container.querySelector('#nv-token-input');
    const geminiInput = container.querySelector('#nv-gemini-input');
    const geminiModelSelect = container.querySelector('#nv-gemini-model');
    const geminiAutoCheck = container.querySelector('#nv-gemini-auto');
    const saveTokenBtn = container.querySelector('#nv-btn-save-token');

    const formHeading = container.querySelector('#nv-form-heading');
    const editingBadge = container.querySelector('#nv-editing-badge');
    const textInput = container.querySelector('#nv-input-text');
    const patientInput = container.querySelector('#nv-input-patient');
    const catTaskBtn = container.querySelector('#nv-cat-task');
    const catStudyBtn = container.querySelector('#nv-cat-study');
    const dateFieldsWrap = container.querySelector('#nv-date-fields');
    const dateInput = container.querySelector('#nv-input-date');
    const timeInput = container.querySelector('#nv-input-time');
    const levelRow = container.querySelector('#nv-level-row');
    const submitBtn = container.querySelector('#nv-btn-submit');
    const cancelEditBtn = container.querySelector('#nv-btn-cancel-edit');

    const clearDoneBtn = container.querySelector('#nv-btn-clear-done');
    const filterBtns = container.querySelectorAll('.nv-filter-btn');
    const cntTasksEl = container.querySelector('#nv-cnt-tasks');
    const cntStudyEl = container.querySelector('#nv-cnt-study');
    const cntDoneEl = container.querySelector('#nv-cnt-done');
    const searchInput = container.querySelector('#nv-search-input');
    const listEl = container.querySelector('#nv-list');
    const dpBackdrop = container.querySelector('#nv-dp-backdrop');
    let dpState = null;

    function addDaysStr(offset) {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return getLocalDateStr(d);
    }

    function closeDateModal() {
      dpState = null;
      dpBackdrop.classList.remove('open');
      dpBackdrop.innerHTML = '';
    }

    function commitDateModal() {
      if (!dpState) return;
      const target = notes.find(n => n.id === dpState.noteId);
      if (!target) { closeDateModal(); return; }
      target.dueDate = normalizeDateStr(dpState.selectedDate);
      target.dueTime = target.dueDate ? normalizeTimeStr(dpState.selectedTime) : null;
      if (target.dueDate) target.category = 'task';
      target.updatedAt = Date.now();
      closeDateModal();
      saveLocal();
      renderList();
      showToast(target.dueDate ? `Đã đặt hạn ${formatShortDate(target.dueDate)}${target.dueTime ? ' ' + target.dueTime : ''} ✓` : 'Đã xóa ngày hạn');
      syncGitHub(true, true);
    }

    function renderDateModal() {
      if (!dpState) return;
      const { noteText, viewYear, viewMonth, selectedDate, selectedTime } = dpState;
      const todayStr = getLocalDateStr();

      const firstDay = new Date(viewYear, viewMonth, 1);
      const startOffset = (firstDay.getDay() + 6) % 7;
      const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
      const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();
      const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

      const presets = [
        { label: 'Hôm nay', date: addDaysStr(0) },
        { label: 'Ngày mai', date: addDaysStr(1) },
        { label: 'Ngày mốt', date: addDaysStr(2) },
        { label: '+7 ngày', date: addDaysStr(7) }
      ];
      const timePresets = ['06:00', '08:00', '14:00', '16:00', ''];

      dpBackdrop.innerHTML = '';
      const modal = document.createElement('div');
      modal.className = 'nv-dp-modal';

      const hdr = document.createElement('div');
      hdr.className = 'nv-dp-header';
      hdr.innerHTML = `<span>📅 Chọn ngày & giờ hạn</span>`;
      const xBtn = document.createElement('button');
      xBtn.type = 'button';
      xBtn.className = 'nv-dp-close';
      xBtn.textContent = '✕';
      xBtn.addEventListener('click', closeDateModal);
      hdr.appendChild(xBtn);
      modal.appendChild(hdr);

      const body = document.createElement('div');
      body.className = 'nv-dp-body';

      if (noteText) {
        const pv = document.createElement('div');
        pv.className = 'nv-dp-preview';
        pv.textContent = noteText;
        body.appendChild(pv);
      }

      const presetRow = document.createElement('div');
      presetRow.className = 'nv-dp-presets';
      for (const p of presets) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `nv-dp-chip ${selectedDate === p.date ? 'active' : ''}`;
        b.textContent = p.label;
        b.addEventListener('click', () => {
          const [y, m] = p.date.split('-').map(Number);
          dpState.selectedDate = p.date;
          dpState.viewYear = y;
          dpState.viewMonth = m - 1;
          renderDateModal();
        });
        presetRow.appendChild(b);
      }
      body.appendChild(presetRow);

      const nav = document.createElement('div');
      nav.className = 'nv-dp-nav';
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'nv-dp-nav-btn';
      prevBtn.textContent = '‹';
      prevBtn.addEventListener('click', () => {
        if (dpState.viewMonth === 0) { dpState.viewMonth = 11; dpState.viewYear -= 1; }
        else dpState.viewMonth -= 1;
        renderDateModal();
      });
      const mLabel = document.createElement('div');
      mLabel.className = 'nv-dp-month';
      mLabel.textContent = `Tháng ${String(viewMonth + 1).padStart(2, '0')} / ${viewYear}`;
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'nv-dp-nav-btn';
      nextBtn.textContent = '›';
      nextBtn.addEventListener('click', () => {
        if (dpState.viewMonth === 11) { dpState.viewMonth = 0; dpState.viewYear += 1; }
        else dpState.viewMonth += 1;
        renderDateModal();
      });
      nav.appendChild(prevBtn);
      nav.appendChild(mLabel);
      nav.appendChild(nextBtn);
      body.appendChild(nav);

      const wds = document.createElement('div');
      wds.className = 'nv-dp-weekdays';
      wds.innerHTML = '<span>T2</span><span>T3</span><span>T4</span><span>T5</span><span>T6</span><span>T7</span><span>CN</span>';
      body.appendChild(wds);

      const grid = document.createElement('div');
      grid.className = 'nv-dp-grid';
      for (let idx = 0; idx < totalCells; idx++) {
        let y = viewYear, m = viewMonth, dayNum, isOther = false;
        if (idx < startOffset) {
          isOther = true;
          dayNum = prevMonthDays - startOffset + idx + 1;
          if (m === 0) { m = 11; y -= 1; } else m -= 1;
        } else if (idx >= startOffset + daysInMonth) {
          isOther = true;
          dayNum = idx - (startOffset + daysInMonth) + 1;
          if (m === 11) { m = 0; y += 1; } else m += 1;
        } else {
          dayNum = idx - startOffset + 1;
        }
        const dStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'nv-dp-day'
          + (isOther ? ' other-month' : '')
          + (dStr === todayStr ? ' today' : '')
          + (dStr === selectedDate ? ' selected' : '');
        cell.textContent = String(dayNum);
        cell.addEventListener('click', () => {
          dpState.selectedDate = dStr;
          dpState.viewYear = y;
          dpState.viewMonth = m;
          renderDateModal();
        });
        grid.appendChild(cell);
      }
      body.appendChild(grid);

      const tBox = document.createElement('div');
      tBox.className = 'nv-dp-time-box';
      const tRow = document.createElement('div');
      tRow.className = 'nv-dp-time-row';
      const tLab = document.createElement('label');
      tLab.textContent = '🕒 Giờ (tùy chọn):';
      const tInp = document.createElement('input');
      tInp.type = 'time';
      tInp.value = selectedTime || '';
      tInp.addEventListener('change', (e) => {
        dpState.selectedTime = e.target.value || '';
        renderDateModal();
      });
      tRow.appendChild(tLab);
      tRow.appendChild(tInp);
      tBox.appendChild(tRow);

      const tChips = document.createElement('div');
      tChips.className = 'nv-dp-time-chips';
      for (const tp of timePresets) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `nv-dp-chip ${(selectedTime || '') === tp && tp !== '' ? 'active' : ''}`;
        b.textContent = tp || 'Bỏ giờ';
        b.addEventListener('click', () => {
          dpState.selectedTime = tp;
          renderDateModal();
        });
        tChips.appendChild(b);
      }
      tBox.appendChild(tChips);
      body.appendChild(tBox);
      modal.appendChild(body);

      const foot = document.createElement('div');
      foot.className = 'nv-dp-footer';
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'nv-btn-del';
      clearBtn.textContent = 'Xóa ngày';
      clearBtn.addEventListener('click', () => {
        dpState.selectedDate = null;
        dpState.selectedTime = '';
        commitDateModal();
      });

      const rightWrap = document.createElement('div');
      rightWrap.className = 'nv-dp-footer-right';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn-mini';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', closeDateModal);

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn-mini';
      saveBtn.style.background = 'var(--river-deep)';
      saveBtn.style.color = '#FFFDF9';
      saveBtn.style.borderColor = 'var(--river-deep)';
      saveBtn.textContent = selectedDate
        ? `✓ Lưu (${formatShortDate(selectedDate)}${selectedTime ? ' ' + selectedTime : ''})`
        : '✓ Lưu';
      saveBtn.addEventListener('click', commitDateModal);

      rightWrap.appendChild(cancelBtn);
      rightWrap.appendChild(saveBtn);
      foot.appendChild(clearBtn);
      foot.appendChild(rightWrap);
      modal.appendChild(foot);

      dpBackdrop.appendChild(modal);
      dpBackdrop.classList.add('open');
    }

    function openDateModal(note) {
      const baseDate = normalizeDateStr(note.dueDate) || getLocalDateStr();
      const [y, m] = baseDate.split('-').map(Number);
      dpState = {
        noteId: note.id,
        noteText: (note.patient ? `[${note.patient}] ` : '') + note.text,
        viewYear: y,
        viewMonth: m - 1,
        selectedDate: baseDate,
        selectedTime: normalizeTimeStr(note.dueTime) || ''
      };
      renderDateModal();
    }

    dpBackdrop.addEventListener('click', (e) => {
      if (e.target === dpBackdrop) closeDateModal();
    });

    function setStatus(state, text) {
      statusPill.dataset.state = state;
      statusPill.textContent = text;
    }

    function updateCategoryUI() {
      catTaskBtn.className = `nv-cat-btn ${selectedCategory === 'task' ? 'active' : ''}`;
      catStudyBtn.className = `nv-cat-btn ${selectedCategory === 'study' ? 'active study' : ''}`;
      dateFieldsWrap.style.display = selectedCategory === 'study' ? 'none' : 'grid';
    }

    function renderLevelButtons() {
      levelRow.innerHTML = '';
      for (const key of LEVEL_ORDER) {
        const cfg = LEVELS[key];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `nv-level-btn ${selectedLevel === key ? 'active' : ''}`;
        btn.style.setProperty('--lvl-color', cfg.color);
        btn.style.setProperty('--lvl-soft', cfg.soft);
        btn.innerHTML = `<span class="nv-level-dot" style="background:${cfg.color}"></span><span>${cfg.label}</span>`;
        btn.addEventListener('click', () => {
          selectedLevel = key;
          renderLevelButtons();
        });
        levelRow.appendChild(btn);
      }
    }

    function resetForm() {
      editingId = null;
      textInput.value = '';
      patientInput.value = '';
      dateInput.value = '';
      timeInput.value = '';
      selectedCategory = 'task';
      updateCategoryUI();
      formHeading.textContent = 'Thêm ghi chú mới';
      editingBadge.style.display = 'none';
      submitBtn.textContent = '+ Thêm ghi chú';
      cancelEditBtn.style.display = 'none';
    }

    function startEdit(note) {
      editingId = note.id;
      textInput.value = note.text || '';
      patientInput.value = note.patient || '';
      selectedCategory = note.category === 'study' ? 'study' : 'task';
      dateInput.value = note.dueDate || '';
      timeInput.value = note.dueTime || '';
      selectedLevel = LEVELS[note.level] ? note.level : 'blue';
      updateCategoryUI();
      renderLevelButtons();
      formHeading.textContent = 'Chỉnh sửa ghi chú';
      editingBadge.style.display = 'inline-block';
      submitBtn.textContent = 'Lưu thay đổi';
      cancelEditBtn.style.display = 'inline-flex';
      textInput.focus();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // =========================================================================
    // GEMINI AI ENGINE (ĐỒNG BỘ LOGIC VỚI TAMPERMONKEY)
    // =========================================================================
    function buildGeminiPrompt(batchNotes) {
      const today = getLocalDateStr();
      const payload = batchNotes.map(n => {
        const cDate = getLocalDateStr(new Date(n.createdAt || Date.now()));
        return {
          sourceId: n.id,
          createdDate: `${cDate} (${getWeekdayVi(cDate)})`,
          text: n.rawText || n.text
        };
      });

      return `Bạn là trợ lý quản lý công việc lâm sàng cho bác sĩ bệnh viện tại Việt Nam.
Ngày hiện tại: ${today} (${getWeekdayVi(today)}).

Nhiệm vụ: Phân tích mảng ghi chú đầu vào và trả về JSON theo đúng schema yêu cầu.

QUY TẮC BẮT BUỘC:
1. PHÂN LOẠI "category":
   - "study": Kiến thức y khoa, công thức/liều thuốc tổng quát, cách pha/truyền thuốc, quy trình/quy định khoa phòng, ghi chú học tập không phải công việc hẹn làm cụ thể (VD: "manitol là bỏ vào chai rỗng truyền 30p", "gạn tách ghi là khoa truyền máu", "Fluconazole dạng truyền không cần BBKS", "Atropin 0.01mg/kg tiêm tĩnh mạch sau irinotecan", "Metoclopramide 0.1mg/kg x3 lần/ngày"). Với "study": đặt dueDate = null, dueTime = null và KHÔNG tách nhỏ.
   - "task": Công việc cần làm, xét nghiệm, thủ thuật, tái khám, ra viện, vào thuốc, nhận thuốc, đặt sonde, liên hệ bác sĩ, làm hồ sơ/file, theo dõi bệnh nhân.
2. CHIA NHỎ GHI CHÚ DÀI / NHIỀU MỐC:
   - Nếu 1 ghi chú "task" chứa nhiều mốc ngày/giờ khác nhau hoặc nhiều bệnh nhân/đầu việc tách biệt, tách thành từng phần tử riêng trong mảng "items" kèm dueDate và dueTime tương ứng.
   - Giữ rõ tên người được nhắc trong câu gốc ở mỗi phần tử tách ra để không mất ngữ cảnh.
3. KHÔNG CAN THIỆP TÊN BỆNH NHÂN ĐÃ GẮN SẴN TRÊN HIS:
   - Chỉ xử lý nội dung "text", không tự bịa hoặc đổi trường bệnh nhân gắn sẵn.
4. TRÍCH XUẤT NGÀY/GIỜ (dueDate: "YYYY-MM-DD" hoặc null, dueTime: "HH:mm" hoặc null):
   - Tính mốc tương đối ("mai", "mốt", "chiều mai", "sáng t2", "thứ 5", "t2 tuần sau", "T3", "t6") theo "createdDate".
   - Ngày viết tắt ("9/12", "4.12", "3.12", "24/11", "15", "17"): suy năm/tháng hợp lý theo "createdDate".
   - Khoảng ngày ("3-4/12 thu", "từ ngày 7 tới 13"): lấy ngày bắt đầu làm dueDate và giữ rõ khoảng ngày trong text.
   - CẢNH GIÁC BẪY SỐ LÂM SÀNG: KHÔNG nhầm chỉ số/số lượng thành ngày tháng ("dưới 9.6 truyền", "0.01mg/kg", "xạ lọc 350", "Sốt kéo dài 8 ngày", "2 sonde", "nhập 7 lần", "thêm 1 vòng CADO", "2khánh mi 3 thái hà") => dueDate = null.
5. LÀM RÕ VIẾT TẮT NGẮN GỌN:
   - Sửa lỗi gõ nhanh và mở rộng vừa đủ dễ đọc lướt (XN -> Xét nghiệm, RV -> Ra viện, TK -> Tái khám, VV -> Vào viện, SA tim -> Siêu âm tim, TBG -> Tế bào gốc, BBKS -> Biên bản kháng sinh, LH -> Liên hệ).

Danh sách ghi chú:
${JSON.stringify(payload, null, 2)}`;
    }

    async function callGeminiBatch(batchNotes) {
      const apiKey = getGeminiKey();
      if (!apiKey) throw new Error('Chưa nhập Gemini API Key');
      const model = getGeminiModel();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: buildGeminiPrompt(batchNotes) }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                results: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      sourceId: { type: 'STRING' },
                      items: {
                        type: 'ARRAY',
                        items: {
                          type: 'OBJECT',
                          properties: {
                            text: { type: 'STRING' },
                            category: { type: 'STRING', enum: ['task', 'study'] },
                            dueDate: { type: 'STRING', nullable: true },
                            dueTime: { type: 'STRING', nullable: true }
                          },
                          required: ['text', 'category']
                        }
                      }
                    },
                    required: ['sourceId', 'items']
                  }
                }
              },
              required: ['results']
            }
          }
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error?.message || `HTTP ${res.status}`);
      }
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      if (!Array.isArray(parsed?.results)) throw new Error('JSON Gemini không hợp lệ');
      return parsed.results;
    }

    function applyAiResults(results) {
      const now = Date.now();
      let count = 0;

      for (const entry of results) {
        const idx = notes.findIndex(n => n.id === entry.sourceId);
        if (idx === -1) continue;
        const src = notes[idx];
        const items = Array.isArray(entry.items) && entry.items.length > 0 ? entry.items : null;
        if (!items) continue;

        const originalRaw = src.rawText || src.text;
        const built = items.map((it, i) => {
          const cat = it.category === 'study' ? 'study' : 'task';
          const dueDate = cat === 'study' ? null : normalizeDateStr(it.dueDate);
          const dueTime = cat === 'study' ? null : normalizeTimeStr(it.dueTime);
          const diff = dueDate ? getDateDiffDays(dueDate) : null;

          let shouldPin = src.pinned;
          if (cat === 'study') shouldPin = false;
          else if (items.length > 1 && diff !== null && diff > 1) shouldPin = false;

          return normalizeNote({
            ...src,
            id: i === 0 ? src.id : (`sn_${now}_${i}_${Math.random().toString(36).slice(2, 6)}`),
            text: (it.text || src.text).trim(),
            rawText: originalRaw,
            patient: src.patient, // GIỮ NGUYÊN TUYỆT ĐỐI
            category: cat,
            dueDate,
            dueTime,
            aiParsed: true,
            groupId: items.length > 1 ? (src.groupId || src.id) : (src.groupId || null),
            pinned: shouldPin,
            updatedAt: now + i
          });
        });

        notes.splice(idx, 1, ...built);
        count += built.length;
      }
      return count;
    }

    async function runAiOnIds(targetIds, silent = false) {
      if (isAiBusy) return;
      if (!getGeminiKey()) {
        tokenBox.classList.add('open');
        if (!silent) showToast('Vui lòng nhập Gemini API Key trong ⚙ Cài đặt');
        return;
      }
      if (!navigator.onLine) {
        if (!silent) showToast('Đang offline, không thể gọi Gemini AI');
        return;
      }

      const targets = notes.filter(n => targetIds.includes(n.id) && !n.completed);
      if (targets.length === 0) {
        if (!silent) showToast('Không có ghi chú nào cần chuẩn hóa');
        return;
      }

      isAiBusy = true;
      aiBatchBtn.disabled = true;
      let processed = 0;
      let produced = 0;

      try {
        for (let i = 0; i < targets.length; i += AI_BATCH_SIZE) {
          const chunk = targets.slice(i, i + AI_BATCH_SIZE);
          setStatus('idle', `✨ AI đang xử lý ${Math.min(i + chunk.length, targets.length)}/${targets.length}...`);
          const results = await callGeminiBatch(chunk);
          produced += applyAiResults(results);
          processed += chunk.length;
          saveLocal();
          renderList();
        }
        setStatus('ok', `✨ AI xong (${processed} → ${produced} mục)`);
        if (!silent) showToast(`Đã chuẩn hóa ${processed} ghi chú → ${produced} mục ✓`);
        syncGitHub(true, true);
      } catch (err) {
        console.error('PWA Gemini Error:', err);
        setStatus('error', '✕ Lỗi Gemini AI');
        if (!silent) showToast(`Lỗi AI: ${err.message}`);
      } finally {
        isAiBusy = false;
        aiBatchBtn.disabled = false;
        renderList();
      }
    }

    // =========================================================================
    // GITHUB SYNC (SCHEMA V3)
    // =========================================================================
    function mergePayload(remotePayload) {
      const remoteNotes = Array.isArray(remotePayload?.notes) ? remotePayload.notes : [];
      const remoteDeleted = remotePayload?.deletedIds || {};

      const mergedDeleted = pruneDeleted({ ...deletedIds });
      for (const [id, ts] of Object.entries(remoteDeleted)) {
        if (!mergedDeleted[id] || ts > mergedDeleted[id]) mergedDeleted[id] = ts;
      }

      const localMap = new Map(notes.map(n => [n.id, n]));
      const remoteMap = new Map(remoteNotes.map(n => [n.id, n]));
      const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);
      const mergedNotes = [];

      for (const id of allIds) {
        const loc = localMap.get(id);
        const rem = remoteMap.get(id);
        const locUpd = loc ? (loc.updatedAt || loc.createdAt || 0) : -1;
        const remUpd = rem ? (rem.updatedAt || rem.createdAt || 0) : -1;
        const maxUpd = Math.max(locUpd, remUpd);

        if (mergedDeleted[id] && mergedDeleted[id] >= maxUpd) continue;

        const winner = (remUpd > locUpd ? rem : loc) || rem || loc;
        mergedNotes.push(normalizeNote(winner));
      }

      const sig = (list, del) => JSON.stringify({
        n: list
          .map(i => [i.id, i.text, i.rawText || '', i.patient || '', i.level, i.category || 'task', i.dueDate || null, i.dueTime || null, !!i.aiParsed, !!i.completed, !!i.pinned, i.updatedAt])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        d: Object.entries(del).sort()
      });

      const changedRemote = sig(remoteNotes, pruneDeleted(remoteDeleted)) !== sig(mergedNotes, mergedDeleted);
      notes = mergedNotes;
      deletedIds = mergedDeleted;
      return { changedRemote };
    }

    async function fetchRemote(token) {
      const url = `https://api.github.com/repos/${GH_REPO.owner}/${GH_REPO.repo}/contents/${GH_REPO.filePath}?ref=${encodeURIComponent(GH_REPO.branch)}&_t=${Date.now()}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28'
        }
      });

      if (res.status === 404) {
        return { sha: null, payload: { version: 3, updatedAt: 0, notes: [], deletedIds: {} } };
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.content) throw new Error(data.message || `HTTP ${res.status}`);
      return { sha: data.sha, payload: JSON.parse(base64ToUtf8(data.content)) };
    }

    async function putRemote(token, sha) {
      const url = `https://api.github.com/repos/${GH_REPO.owner}/${GH_REPO.repo}/contents/${GH_REPO.filePath}`;
      const payload = {
        version: 3,
        updatedAt: Date.now(),
        notes,
        deletedIds: pruneDeleted(deletedIds)
      };
      const body = {
        message: `sync(mobile): ${notes.filter(n => !n.completed && n.category !== 'study').length} tasks`,
        content: utf8ToBase64(JSON.stringify(payload, null, 2)),
        branch: GH_REPO.branch
      };
      if (sha) body.sha = sha;

      const res = await fetch(url, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, ok: res.ok, data };
    }

    async function syncGitHub(pushIfNeeded = false, silent = false, attempt = 1) {
      const token = getToken();
      if (!token) {
        setStatus('error', '⚠️ Chưa nhập GitHub Token');
        tokenBox.classList.add('open');
        if (!silent) showToast('Vui lòng dán GitHub PAT để đồng bộ');
        return;
      }
      if (!navigator.onLine) {
        setStatus('idle', '📵 Đang offline (lưu trên máy)');
        if (pushIfNeeded) pendingPush = true;
        return;
      }
      if (isSyncing) {
        if (pushIfNeeded) pendingPush = true;
        return;
      }

      isSyncing = true;
      setStatus('idle', '🔄 Đang đồng bộ...');

      try {
        const remote = await fetchRemote(token);
        remoteSha = remote.sha;
        const { changedRemote } = mergePayload(remote.payload);
        saveLocal();
        renderList();

        if (pushIfNeeded || changedRemote || !remoteSha) {
          const putRes = await putRemote(token, remoteSha);
          if (putRes.ok) {
            remoteSha = putRes.data?.content?.sha || remoteSha;
          } else if ((putRes.status === 409 || putRes.status === 422) && attempt < 3) {
            isSyncing = false;
            return syncGitHub(true, silent, attempt + 1);
          } else {
            throw new Error(putRes.data?.message || `HTTP ${putRes.status}`);
          }
        }

        const timeStr = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        setStatus('ok', `✓ Đã đồng bộ ${timeStr}`);
        if (!silent) showToast('Đồng bộ GitHub thành công ✓');
      } catch (err) {
        console.error('PWA GitHub Sync Error:', err);
        setStatus('error', '✕ Lỗi đồng bộ GitHub');
        if (!silent) showToast(`Lỗi đồng bộ: ${err.message}`);
      } finally {
        isSyncing = false;
        if (pendingPush) {
          pendingPush = false;
          syncGitHub(true, true);
        }
      }
    }

    // =========================================================================
    // SẮP XẾP & RENDER 3 TAB
    // =========================================================================
    function matchesSearch(note) {
      if (!searchQuery) return true;
      const q = searchQuery.toLowerCase();
      return (note.text || '').toLowerCase().includes(q)
        || (note.rawText || '').toLowerCase().includes(q)
        || (note.patient || '').toLowerCase().includes(q)
        || (note.dueDate || '').toLowerCase().includes(q)
        || formatShortDate(note.dueDate).includes(q);
    }

    function buildCardEl(note) {
      const cfg = LEVELS[note.level] || LEVELS.blue;
      const dueInfo = note.category !== 'study' ? getDueBadgeInfo(note) : null;

      let extraCls = '';
      if (note.completed) extraCls = 'done';
      else if (dueInfo?.kind === 'past') extraCls = 'past-due';
      else if (dueInfo?.kind === 'today') extraCls = 'due-today';

      let borderCol = cfg.color;
      if (note.category === 'study') borderCol = '#7c3aed';
      else if (dueInfo?.kind === 'past') borderCol = '#dc2626';
      else if (dueInfo?.kind === 'today') borderCol = '#ea580c';
      else if (dueInfo?.kind === 'tomorrow') borderCol = '#d97706';

      const item = document.createElement('div');
      item.className = `nv-item ${extraCls}`;
      item.style.setProperty('--item-color', borderCol);

      const timeStr = new Date(note.updatedAt || note.createdAt || Date.now())
        .toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });

      let badgeHtml = '';
      if (dueInfo && !note.completed) {
        badgeHtml += `<span class="nv-due-badge" style="background:${dueInfo.bg};color:${dueInfo.color};border-color:${dueInfo.border}">${escapeHtml(dueInfo.label)}</span>`;
      } else if (note.completed && note.dueDate) {
        badgeHtml += `<span class="nv-due-badge" style="background:#e2e8f0;color:#475569">✓ ${escapeHtml(formatShortDate(note.dueDate))}${note.dueTime ? ' ' + escapeHtml(note.dueTime) : ''}</span>`;
      }
      if (note.category === 'study') {
        badgeHtml += `<span class="nv-due-badge" style="background:#f5f3ff;color:#6d28d9;border-color:#ddd6fe">📚 Ghi nhớ học</span>`;
      }

      const rawDiff = note.rawText && note.rawText.trim() !== note.text.trim();

      item.innerHTML = `
        <div class="nv-item-top">
          <input type="checkbox" class="nv-checkbox" ${note.completed ? 'checked' : ''} aria-label="Đánh dấu hoàn thành" />
          <div class="nv-item-main">
            ${badgeHtml ? `<div class="nv-badges">${badgeHtml}</div>` : ''}
            ${note.patient ? `<div class="nv-item-patient">👤 ${escapeHtml(note.patient)}</div>` : ''}
            <div class="nv-item-text">${escapeHtml(note.text)}</div>
            ${rawDiff ? `<div class="nv-item-raw">Gốc: ${escapeHtml(note.rawText)}</div>` : ''}
          </div>
        </div>
        <div class="nv-item-foot">
          <div class="nv-meta">
            <span class="nv-lvl-tag" style="background:${note.category === 'study' ? '#7c3aed' : cfg.color}">${note.category === 'study' ? 'Học' : cfg.label}</span>
            <span>${timeStr}</span>
          </div>
          <div class="nv-item-btns">
            ${!note.completed ? `<button type="button" class="btn-mini nv-cat-toggle">${note.category === 'study' ? '📋 Việc' : '📚 Học'}</button>` : ''}
            ${!note.completed && note.category !== 'study' ? `<button type="button" class="btn-mini nv-date-btn">📅 Ngày</button>` : ''}
            ${!note.completed ? `<button type="button" class="btn-mini nv-ai-one">✨ AI</button>` : ''}
            <button type="button" class="btn-mini nv-edit-btn">Sửa</button>
            <button type="button" class="nv-btn-del nv-del-btn">Xóa</button>
          </div>
        </div>
      `;

      item.querySelector('.nv-checkbox').addEventListener('change', () => {
        note.completed = !note.completed;
        note.updatedAt = Date.now();
        saveLocal();
        renderList();
        syncGitHub(true, true);
      });

      const catToggle = item.querySelector('.nv-cat-toggle');
      if (catToggle) {
        catToggle.addEventListener('click', () => {
          note.category = note.category === 'study' ? 'task' : 'study';
          if (note.category === 'study') {
            note.dueDate = null;
            note.dueTime = null;
            note.pinned = false;
          }
          note.aiParsed = true;
          note.updatedAt = Date.now();
          saveLocal();
          renderList();
          syncGitHub(true, true);
        });
      }

      const dateBtn = item.querySelector('.nv-date-btn');
      if (dateBtn) {
        dateBtn.addEventListener('click', () => openDateModal(note));
      }

      const aiOneBtn = item.querySelector('.nv-ai-one');
      if (aiOneBtn) {
        aiOneBtn.disabled = isAiBusy;
        aiOneBtn.addEventListener('click', () => runAiOnIds([note.id], false));
      }

      item.querySelector('.nv-edit-btn').addEventListener('click', () => startEdit(note));

      item.querySelector('.nv-del-btn').addEventListener('click', () => {
        if (editingId === note.id) resetForm();
        notes = notes.filter(n => n.id !== note.id);
        deletedIds[note.id] = Date.now();
        saveLocal();
        renderList();
        syncGitHub(true, true);
      });

      return item;
    }

    function renderList() {
      const taskAll = notes.filter(n => !n.completed && n.category !== 'study');
      const studyAll = notes.filter(n => !n.completed && n.category === 'study');
      const doneAll = notes.filter(n => n.completed);
      const unparsedCount = notes.filter(n => !n.completed && !n.aiParsed).length;

      cntTasksEl.textContent = taskAll.length;
      cntStudyEl.textContent = studyAll.length;
      cntDoneEl.textContent = doneAll.length;
      clearDoneBtn.style.display = (filterMode === 'done' && doneAll.length > 0) ? 'inline-block' : 'none';
      aiBatchBtn.textContent = isAiBusy
        ? '⏳ AI...'
        : (unparsedCount > 0 ? `✨ AI (${unparsedCount})` : '✨ AI tất cả');

      listEl.innerHTML = '';

      if (filterMode === 'tasks') {
        const todayStr = getLocalDateStr();
        const visible = taskAll.filter(matchesSearch);
        if (visible.length === 0) {
          listEl.innerHTML = `<div class="placeholder-text">Không có công việc nào.</div>`;
          return;
        }

        const upcoming = [];
        const undated = [];
        const past = [];
        for (const n of visible) {
          if (!n.dueDate) undated.push(n);
          else if (n.dueDate >= todayStr) upcoming.push(n);
          else past.push(n);
        }

        upcoming.sort((a, b) => {
          if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
          const ta = a.dueTime || '99:99';
          const tb = b.dueTime || '99:99';
          if (ta !== tb) return ta.localeCompare(tb);
          const pa = LEVELS[a.level]?.priority ?? 3;
          const pb = LEVELS[b.level]?.priority ?? 3;
          if (pa !== pb) return pa - pb;
          return (b.createdAt || 0) - (a.createdAt || 0);
        });

        undated.sort((a, b) => {
          const pa = LEVELS[a.level]?.priority ?? 3;
          const pb = LEVELS[b.level]?.priority ?? 3;
          if (pa !== pb) return pa - pb;
          return (b.createdAt || 0) - (a.createdAt || 0);
        });

        past.sort((a, b) => {
          if (a.dueDate !== b.dueDate) return b.dueDate.localeCompare(a.dueDate);
          return (b.dueTime || '00:00').localeCompare(a.dueTime || '00:00');
        });

        if (upcoming.length > 0) {
          const hdr = document.createElement('div');
          hdr.className = 'nv-section-hdr upcoming';
          hdr.innerHTML = `<span>📅 Sắp tới & Hôm nay (tăng dần)</span><span>${upcoming.length}</span>`;
          listEl.appendChild(hdr);
          upcoming.forEach(n => listEl.appendChild(buildCardEl(n)));
        }
        if (undated.length > 0) {
          const hdr = document.createElement('div');
          hdr.className = 'nv-section-hdr undated';
          hdr.innerHTML = `<span>📌 Chưa có ngày cụ thể</span><span>${undated.length}</span>`;
          listEl.appendChild(hdr);
          undated.forEach(n => listEl.appendChild(buildCardEl(n)));
        }
        if (past.length > 0) {
          const hdr = document.createElement('div');
          hdr.className = 'nv-section-hdr past';
          hdr.innerHTML = `<span>⏳ Ngày đã qua</span><span>${past.length}</span>`;
          listEl.appendChild(hdr);
          past.forEach(n => listEl.appendChild(buildCardEl(n)));
        }
      } else if (filterMode === 'study') {
        const visible = studyAll.filter(matchesSearch).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        if (visible.length === 0) {
          listEl.innerHTML = `<div class="placeholder-text">Chưa có mục Ghi nhớ học nào.</div>`;
          return;
        }
        visible.forEach(n => listEl.appendChild(buildCardEl(n)));
      } else {
        const visible = doneAll.filter(matchesSearch).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        if (visible.length === 0) {
          listEl.innerHTML = `<div class="placeholder-text">Chưa có mục nào đã hoàn thành.</div>`;
          return;
        }
        visible.forEach(n => listEl.appendChild(buildCardEl(n)));
      }
    }

    // Sự kiện form
    catTaskBtn.addEventListener('click', () => { selectedCategory = 'task'; updateCategoryUI(); });
    catStudyBtn.addEventListener('click', () => { selectedCategory = 'study'; updateCategoryUI(); });

    submitBtn.addEventListener('click', () => {
      const text = textInput.value.trim();
      const patient = patientInput.value.trim();
      if (!text) {
        showToast('Vui lòng nhập nội dung');
        textInput.focus();
        return;
      }
      const cfg = LEVELS[selectedLevel] || LEVELS.blue;
      const now = Date.now();
      const manualDate = selectedCategory === 'study' ? null : normalizeDateStr(dateInput.value);
      const manualTime = selectedCategory === 'study' ? null : normalizeTimeStr(timeInput.value);

      if (editingId) {
        const target = notes.find(n => n.id === editingId);
        if (target) {
          target.text = text;
          target.rawText = text;
          target.patient = patient;
          target.category = selectedCategory;
          target.dueDate = manualDate;
          target.dueTime = manualTime;
          target.level = cfg.id;
          target.intervalMs = cfg.intervalMs;
          target.aiParsed = !!(manualDate || selectedCategory === 'study');
          target.updatedAt = now;
        }
        resetForm();
        saveLocal();
        renderList();
        showToast('Đã cập nhật ✓');
        syncGitHub(true, true);
      } else {
        const newNote = normalizeNote({
          id: 'sn_' + now + '_' + Math.random().toString(36).slice(2, 7),
          text,
          rawText: text,
          patient,
          category: selectedCategory,
          dueDate: manualDate,
          dueTime: manualTime,
          aiParsed: !!(manualDate || selectedCategory === 'study'),
          level: cfg.id,
          intervalMs: cfg.intervalMs,
          createdAt: now,
          updatedAt: now,
          completed: false,
          pinned: selectedCategory !== 'study' && cfg.id !== 'blue'
        });
        notes.unshift(newNote);
        resetForm();
        saveLocal();
        renderList();
        showToast('Đã thêm ghi chú ✓');
        syncGitHub(true, true);

        // Nếu chưa đặt ngày/phân loại thủ công và đã bật Auto-AI -> phân tích tự động
        if (!manualDate && selectedCategory === 'task' && getGeminiKey() && isAutoAi()) {
          runAiOnIds([newNote.id], true);
        }
      }
    });

    cancelEditBtn.addEventListener('click', resetForm);

    clearDoneBtn.addEventListener('click', () => {
      const now = Date.now();
      notes.filter(n => n.completed).forEach(n => { deletedIds[n.id] = now; });
      notes = notes.filter(n => !n.completed);
      saveLocal();
      renderList();
      showToast('Đã dọn việc hoàn thành');
      syncGitHub(true, true);
    });

    filterBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        filterMode = btn.dataset.filter;
        filterBtns.forEach(b => b.classList.toggle('active', b === btn));
        renderList();
      });
    });

    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderList();
    });

    aiBatchBtn.addEventListener('click', () => {
      const unparsedIds = notes.filter(n => !n.completed && !n.aiParsed).map(n => n.id);
      if (unparsedIds.length > 0) {
        runAiOnIds(unparsedIds, false);
      } else {
        const allIds = notes.filter(n => !n.completed).map(n => n.id);
        if (allIds.length > 0 && confirm(`Tất cả đã chuẩn hóa. Chạy lại AI cho toàn bộ ${allIds.length} mục đang mở?`)) {
          runAiOnIds(allIds, false);
        }
      }
    });

    syncBtn.addEventListener('click', () => syncGitHub(true, false));

    tokenToggleBtn.addEventListener('click', () => {
      tokenBox.classList.toggle('open');
      if (tokenBox.classList.contains('open')) {
        tokenInput.value = getToken();
        geminiInput.value = getGeminiKey();
        geminiModelSelect.value = getGeminiModel();
        geminiAutoCheck.checked = isAutoAi();
      }
    });

    saveTokenBtn.addEventListener('click', () => {
      setToken(tokenInput.value);
      setGeminiKey(geminiInput.value);
      setGeminiModel(geminiModelSelect.value);
      setAutoAi(geminiAutoCheck.checked);
      tokenBox.classList.remove('open');
      showToast('Đã lưu cài đặt ✓');
      if (getToken()) syncGitHub(true, false);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && getToken()) syncGitHub(false, true);
    });
    window.addEventListener('online', () => {
      if (getToken()) syncGitHub(pendingPush, true);
    });

    // Khởi tạo
    loadLocal();
    updateCategoryUI();
    renderLevelButtons();
    renderList();

    if (getToken()) {
      syncGitHub(false, true);
    } else {
      setStatus('error', '⚠️ Nhấn ⚙ Cài đặt để kết nối');
      tokenBox.classList.add('open');
    }
  }
};
