/* 全局状态单例 */
import { store, safeStorageSet, onStoreChange } from './core.js';
import { isDemoMode, readRaw, removeStored, storageKey, writeRaw } from './storage.js';

const PROVIDERS = [
  { key: 'zhipu', name: '智谱 GLM（推荐）', baseURL: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { key: 'openai', name: 'OpenAI', baseURL: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { key: 'deepseek', name: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { key: 'moonshot', name: '月之暗面 Kimi', baseURL: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { key: 'ollama', name: 'Ollama（本地，无需 Key）', baseURL: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
  { key: 'custom', name: '自定义（OpenAI 兼容）', baseURL: '', model: '' },
];

/* 旧版 im_bank_mastered（掌握列表）迁移到 SRS box4 */
function migrateMastered() {
  const old = store.get('im_bank_mastered', []);
  if (!old.length) return;
  const srs = store.get('im_srs', {});
  let changed = false;
  for (const id of old) {
    if (!srs[id]) { srs[id] = { box: 4, due: 0, reps: 1, lapses: 0, last: 0 }; changed = true; }
  }
  if (changed) {
    S.srs = srs;
    if (!store.set('im_srs', srs)) return;
  }
  removeStored('im_bank_mastered');
}

const defaults = new Map();
function initialValue(key, fallback) {
  defaults.set(key, JSON.stringify(fallback));
  return store.get(key, fallback);
}

export const S = {
  view: 'dashboard',
  providers: PROVIDERS,
  settings: initialValue('im_settings', {
    provider: 'zhipu',
    baseURL: PROVIDERS[0].baseURL,
    model: PROVIDERS[0].model,
    apiKey: '',
    temperature: 0.7,
  }),
  theme: initialValue('im_theme', 'auto'),
  style: initialValue('im_style', 'aurora'),
  questions: [],
  categories: [],
  custom: initialValue('im_custom', []),
  bankFilter: { cat: 'all', q: '', diff: 'all', flag: 'all' },
  srs: initialValue('im_srs', {}),
  notes: initialValue('im_notes', {}),
  favs: initialValue('im_bank_favs', []),
  activity: initialValue('im_activity', {}),
  daily: initialValue('im_daily', {}),
  sessions: initialValue('im_sessions', []),
  knowledge: initialValue('im_knowledge', []),
  resumes: initialValue('im_resumes', []),
  campaign: initialValue('im_campaign', null),
  mockDraft: initialValue('im_mock_draft', null),
  dailyBrief: initialValue('im_daily_brief', null),
  gamify: initialValue('im_gamify', { xp: 0, unlocked: [] }),
  customTools: initialValue('im_custom_tools', []),
  customExperts: initialValue('im_custom_experts', []),
  panelPick: initialValue('im_panel_pick', ['interviewer', 'strategist', 'coach']),
  targetDate: initialValue('im_target_date', ''),
  profile: initialValue('im_profile', { cards: [] }),
  apps: initialValue('im_apps', []),
  codeDrafts: initialValue('im_code_drafts', {}),
  serverKey: false,
  bankLoaded: false,
};

export const KEYMAP = {
  settings: 'im_settings',
  theme: 'im_theme',
  style: 'im_style',
  srs: 'im_srs',
  notes: 'im_notes',
  favs: 'im_bank_favs',
  activity: 'im_activity',
  daily: 'im_daily',
  sessions: 'im_sessions',
  custom: 'im_custom',
  knowledge: 'im_knowledge',
  resumes: 'im_resumes',
  campaign: 'im_campaign',
  mockDraft: 'im_mock_draft',
  dailyBrief: 'im_daily_brief',
  gamify: 'im_gamify',
  customTools: 'im_custom_tools',
  customExperts: 'im_custom_experts',
  panelPick: 'im_panel_pick',
  targetDate: 'im_target_date',
  profile: 'im_profile',
  apps: 'im_apps',
  codeDrafts: 'im_code_drafts',
};

// 全量备份/恢复覆盖的全部持久化 key（含 tokens 用量日志）
export const BACKUP_KEYS = [...Object.values(KEYMAP), 'im_tokens'];

export const syncMeta = { status: 'idle', updatedAt: 0, lastError: '' };
const REVISION_KEY = 'im_disk_revision';
const PENDING_KEY = 'im_disk_pending';
const GENERATION_KEY = 'im_storage_generation';
const practiceKeys = ['im_srs', 'im_notes', 'im_bank_favs', 'im_activity', 'im_daily', 'im_sessions', 'im_mock_draft', 'im_campaign'];
const ownedKeys = [...BACKUP_KEYS, 'im_onboarded', 'im_bank_mastered', 'im_demo_seeded'];
let diskRevision = store.get(REVISION_KEY, null);
let generation = readRaw(GENERATION_KEY);
let syncTimer;
let diskQueue = Promise.resolve();
let replacing = false;
let unresolvedConflict = false;

function currentPage() {
  return generation === readRaw(GENERATION_KEY);
}

if (typeof window !== 'undefined') {
  window.addEventListener?.('storage', (event) => {
    if (event.key === storageKey(GENERATION_KEY) && !currentPage()) {
      clearTimeout(syncTimer);
      location.reload();
    }
  });
}

function isSyncAllowed() {
  return typeof window !== 'undefined' && typeof fetch === 'function'
    && !isDemoMode()
    && !/\.github\.io$/i.test(globalThis.location?.hostname || '');
}

function notifySync(status, error = '') {
  syncMeta.status = status;
  syncMeta.lastError = error;
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent?.(new CustomEvent('im:sync-updated'));
  }
}

export function collectSyncSnapshot() {
  const data = {};
  for (const key of BACKUP_KEYS) {
    const raw = readRaw(key);
    if (raw !== null) data[key] = raw;
  }
  return data;
}

export function exportBackup() {
  const data = {};
  for (const key of BACKUP_KEYS) data[key] = store.get(key, null);
  return { app: 'interview-mate', version: 2, exportedAt: new Date().toISOString(), data };
}

function enqueue(operation) {
  const next = diskQueue.then(operation);
  diskQueue = next.catch(() => {});
  return next;
}

async function readDisk() {
  const response = await fetch('/api/sync/state');
  const result = await response.json();
  if (!response.ok || result.corrupt) throw new Error(result.error || '无法读取本机存档');
  return result;
}

function rememberRevision(result) {
  diskRevision = result.revision ?? 0;
  setMetadata(REVISION_KEY, String(diskRevision));
  syncMeta.updatedAt = result.updatedAt || 0;
}

function setMetadata(key, raw) {
  if (readRaw(key) === raw) return;
  try { writeRaw(key, raw); } catch (_) { /* Pending memory copy is kept until space is available. */ }
}

function sameSnapshot(left, right) {
  return BACKUP_KEYS.every((key) => left[key] === right[key]);
}

function recordSavedSnapshot(data) {
  if (sameSnapshot(data, collectSyncSnapshot())) setMetadata(PENDING_KEY, '0');
  else scheduleDiskSync();
}

async function writeDisk(data) {
  if (!currentPage()) throw new Error('另一个标签页已更换存档，请刷新后重试');
  if (unresolvedConflict) throw new Error('浏览器和磁盘的存档有冲突，请先导出当前修改，再从磁盘恢复');
  notifySync('saving');
  const res = await fetch('/api/sync/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseRevision: diskRevision ?? 0, data }),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || `HTTP ${res.status}`);
  if (!currentPage()) throw new Error('其他标签页已更换存档，请刷新后重试');
  rememberRevision(result);
  notifySync('synced');
  return result;
}

export async function pushDiskSync() {
  if (!isSyncAllowed() || replacing) return { ok: false, skipped: true };
  clearTimeout(syncTimer);
  try {
    return await enqueue(async () => {
      const data = collectSyncSnapshot();
      const result = await writeDisk(data);
      recordSavedSnapshot(data);
      return result;
    });
  } catch (err) {
    notifySync('error', err.message);
    return { ok: false, error: err.message };
  }
}

export function scheduleDiskSync() {
  if (!isSyncAllowed() || !currentPage()) return;
  setMetadata(PENDING_KEY, '1');
  clearTimeout(syncTimer);
  notifySync('pending');
  syncTimer = setTimeout(() => { pushDiskSync(); }, 1500);
}

onStoreChange((key) => {
  if (BACKUP_KEYS.includes(key)) scheduleDiskSync();
}, currentPage);

// Disk v1 normally contains JSON strings. Older files can contain decoded values.
function diskData(result) {
  const data = {};
  for (const [key, value] of Object.entries(result.data || {})) {
    if (!BACKUP_KEYS.includes(key) || value == null) continue;
    if (typeof value === 'string') {
      try { JSON.parse(value); data[key] = value; continue; } catch (_) { /* decoded string */ }
    }
    data[key] = JSON.stringify(value);
  }
  return data;
}

function applyBrowserData(data, removed = []) {
  let saved = true;
  for (const key of removed) removeStored(key);
  for (const [key, raw] of Object.entries(data)) {
    if (!safeStorageSet(key, raw)) saved = false;
  }
  for (const [prop, key] of Object.entries(KEYMAP)) {
    if (key in data || removed.includes(key)) S[prop] = store.get(key, JSON.parse(defaults.get(key)));
  }
  return saved;
}

async function replaceData(operation) {
  if (replacing || !currentPage()) throw new Error('存档正在变更，请刷新后重试');
  replacing = true;
  clearTimeout(syncTimer);
  try {
    return await enqueue(async () => {
      if (!currentPage()) throw new Error('其他标签页已变更存档，请刷新后重试');
      const result = await operation();
      generation = JSON.stringify(String(Date.now()) + '-' + Math.random());
      setMetadata(GENERATION_KEY, generation);
      return result;
    });
  } catch (err) {
    notifySync('error', err.message);
    throw err;
  } finally {
    replacing = false;
  }
}

export function clearSavedData(scope) {
  if (scope !== 'all' && scope !== 'practice') throw new Error('未识别的清理范围');
  return replaceData(async () => {
    const keys = scope === 'all' ? ownedKeys : practiceKeys;
    const data = collectSyncSnapshot();
    for (const key of keys) delete data[key];
    if (isSyncAllowed()) await writeDisk(data);
    applyBrowserData({}, keys);
    if (isSyncAllowed()) recordSavedSnapshot(data);
  });
}

export function importBackup(backup) {
  if (!backup || backup.app !== 'interview-mate' || !backup.data
      || typeof backup.data !== 'object' || Array.isArray(backup.data)) {
    throw new Error('不是 InterviewMate 的备份文件');
  }
  const patch = {};
  for (const [key, value] of Object.entries(backup.data)) {
    if (BACKUP_KEYS.includes(key) && value != null) patch[key] = JSON.stringify(value);
  }
  return replaceData(async () => {
    const data = { ...collectSyncSnapshot(), ...patch };
    if (isSyncAllowed()) await writeDisk(data);
    const saved = applyBrowserData(patch);
    if (isSyncAllowed()) recordSavedSnapshot(data);
    return { saved, restored: Object.keys(patch).length };
  });
}

export async function pullDiskSync() {
  if (!isSyncAllowed()) return { exists: false, restored: 0, skipped: true };
  return replaceData(async () => {
    const result = await readDisk();
    if (!currentPage()) throw new Error('其他标签页已变更存档，请刷新后重试');
    if (!result.exists && !result.revision) throw new Error('本机尚无存档');
    const data = diskData(result);
    const removed = BACKUP_KEYS.filter((key) => !(key in data));
    const saved = applyBrowserData(data, removed);
    unresolvedConflict = false;
    rememberRevision(result);
    recordSavedSnapshot(data);
    notifySync('synced');
    return { exists: true, saved, restored: Object.keys(data).length, updatedAt: result.updatedAt };
  });
}

export async function hydrateFromDiskIfEmpty() {
  if (!isSyncAllowed()) return { restored: 0 };
  try {
    const result = await readDisk();
    const data = diskData(result);
    const local = collectSyncSnapshot();
    const empty = Object.keys(local).length === 0;
    const same = sameSnapshot(data, local);
    const revision = result.revision ?? 0;
    // After a successful sync, disk also contains edits that exceeded the browser quota.
    const cleanReplica = diskRevision !== null && readRaw(PENDING_KEY) === '0'
      && revision >= diskRevision && (result.exists || revision > 0);
    const restore = !same && (empty || cleanReplica);
    const legacy = diskRevision === null && revision === 0;
    const conflictingLegacyData = legacy && Object.keys(local).some((key) => key in data && local[key] !== data[key]);
    if (!same && !restore && (revision !== (diskRevision ?? 0) || conflictingLegacyData)) {
      unresolvedConflict = true;
      notifySync('error', '本机磁盘有另一版本。请先导出当前修改，再从磁盘恢复。');
      return { restored: 0, conflict: true };
    }
    let restored = 0;
    if (restore) {
      applyBrowserData(data, BACKUP_KEYS.filter((key) => !(key in data)));
      restored = Object.keys(data).length;
    } else if (legacy) {
      // An old browser and a v1 disk file may each contain distinct records.
      const missing = Object.fromEntries(Object.entries(data).filter(([key]) => !(key in local)));
      applyBrowserData(missing);
      restored = Object.keys(missing).length;
    }
    unresolvedConflict = false;
    rememberRevision(result);
    if (!same && !restore) scheduleDiskSync();
    else {
      setMetadata(PENDING_KEY, '0');
      notifySync('synced');
    }
    return { restored };
  } catch (err) {
    notifySync('error', err.message);
    return { restored: 0 };
  }
}

export function persist(key) {
  return store.set(KEYMAP[key] || 'im_' + key, S[key]);
}

/* 合并内置题库 + 自定义题库 */
let builtinCatsCache = null;

export function mergeBank(builtin) {
  builtinCatsCache = [...builtin.categories];
  const cats = [...builtin.categories];
  if (S.custom.length && !cats.find((c) => c.key === 'custom')) {
    cats.push({ key: 'custom', name: '自定义' });
  }
  S.categories = cats;
  S.questions = [...builtin.questions, ...S.custom];
  S.bankLoaded = true;
}

/* 自定义题变化后重新合并（内置分类定义保持稳定） */
export const BUILTIN_CATS = [
  { key: 'net', name: '计算机网络' }, { key: 'os', name: '操作系统' }, { key: 'db', name: '数据库 & 缓存' },
  { key: 'algo', name: '算法与数据结构' }, { key: 'code', name: '手写代码' }, { key: 'fe', name: '前端' },
  { key: 'be', name: '后端 & 分布式' }, { key: 'java', name: 'Java 专项' }, { key: 'go', name: 'Go / Python 专项' },
  { key: 'cpp', name: 'C++ 专项' }, { key: 'ai', name: 'AI / LLM 工程' }, { key: 'sys', name: '系统设计' },
  { key: 'behavior', name: '行为面试' }, { key: 'project', name: '项目复盘' },
];

export function remergeBank() {
  const builtinQs = S.questions.filter((q) => !String(q.id).startsWith('custom-'));
  mergeBank({ categories: builtinCatsCache || BUILTIN_CATS, questions: builtinQs });
}

export function initMigrations() {
  migrateMastered();
}
