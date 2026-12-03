import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sync from '../lib/sync.js';

const originalFetch = globalThis.fetch;
const originalDir = process.env.INTERVIEW_MATE_DATA_DIR;
let tempDir;
let values;
let fetchCount;
let failKey;
let serial = 0;

async function freshState() {
  return import('../public/js/state.js?browser=' + ++serial);
}

async function diskFetch(url, init = {}) {
  assert.equal(url, '/api/sync/state');
  fetchCount++;
  try {
    const data = init.method === 'PUT' ? sync.writeState(JSON.parse(init.body)) : sync.readState();
    return Response.json(data);
  } catch (error) {
    return Response.json({ error: error.message }, { status: error.statusCode || 400 });
  }
}

describe('浏览器与磁盘存档生命周期', { skip: Number(process.versions.node.split('.')[0]) < 20 }, () => {
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'im-state-'));
    process.env.INTERVIEW_MATE_DATA_DIR = tempDir;
    values = new Map();
    fetchCount = 0;
    failKey = '';
    globalThis.localStorage = {
      get length() { return values.size; },
      key(index) { return [...values.keys()][index] ?? null; },
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, raw) {
        if (key === failKey) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
        values.set(key, raw);
      },
      removeItem(key) { values.delete(key); },
    };
    globalThis.window = { addEventListener() {}, dispatchEvent() {} };
    globalThis.location = { hostname: 'localhost', search: '' };
    globalThis.fetch = diskFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.localStorage;
    delete globalThis.window;
    delete globalThis.location;
    if (originalDir === undefined) delete process.env.INTERVIEW_MATE_DATA_DIR;
    else process.env.INTERVIEW_MATE_DATA_DIR = originalDir;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('演示的写入、导入、重置与清空均隔离；旧标记和正式简历逐字保留', async () => {
    values.set('im_resumes', '[{"id":"my-cv"}]');
    values.set('im_demo_seeded', '1');
    values.set('im_settings', '{"apiKey":"real"}');
    values.set('another-app', 'sentinel');
    const originals = [...values];
    const { isDemoMode, resetDemoStorage } = await import('../public/js/storage.js');
    const { seedDemoData } = await import('../public/js/demo.js');
    globalThis.location.search = '?demo=true';
    let state = await freshState();
    assert.equal(state.S.settings.apiKey, '');
    assert.deepEqual(state.S.resumes, []);
    assert.equal(seedDemoData(state.S), true);
    await state.importBackup({ app: 'interview-mate', data: { im_notes: { a: 'demo' } } });
    assert.deepEqual(state.exportBackup().data.im_notes, { a: 'demo' });
    await state.clearSavedData('all');
    resetDemoStorage();
    assert.deepEqual([...values], originals);
    assert.equal(fetchCount, 0);
    globalThis.location.search = '';
    globalThis.location.hostname = 'example.github.io';
    assert.equal(isDemoMode(), true);
    globalThis.location.search = '?demo=false';
    assert.equal(isDemoMode(), false);
    state = await freshState();
    assert.equal(state.S.resumes[0].id, 'my-cv');
  });

  test('v1 磁盘与旧 v2 部分备份均可导入；清练习和全清各自跨重开生效', async () => {
    values.set('another-app', 'sentinel');
    fs.writeFileSync(sync.getStateFile(), JSON.stringify({ version: 1, updatedAt: 1, data: {
      im_resumes: [{ id: 'cv' }], im_notes: '{"a":"legacy"}', im_theme: '"dark"',
    } }));
    let state = await freshState();
    assert.equal((await state.hydrateFromDiskIfEmpty()).restored, 3);
    assert.deepEqual(state.S.notes, { a: 'legacy' });
    await state.importBackup({ app: 'interview-mate', version: 2, data: {
      im_notes: { b: 'import' }, im_resumes: null, im_setting_unknown: 1,
    } });
    assert.deepEqual(state.exportBackup().data.im_resumes, [{ id: 'cv' }]);
    assert.deepEqual(JSON.parse(sync.readState().data.im_notes), { b: 'import' });
    await state.clearSavedData('practice');
    state = await freshState();
    await state.hydrateFromDiskIfEmpty();
    assert.deepEqual(state.S.notes, {});
    assert.equal(state.S.theme, 'dark');
    assert.equal(state.S.resumes[0].id, 'cv');
    await state.clearSavedData('all');
    assert.deepEqual(sync.readState().data, {});
    state = await freshState();
    await state.hydrateFromDiskIfEmpty();
    assert.deepEqual(state.S.resumes, []);
    assert.equal(values.get('another-app'), 'sentinel');
  });

  test('首次升级合并互不相交的旧数据；同一笔记的两版同时保留直至用户选择', async () => {
    fs.writeFileSync(sync.getStateFile(), JSON.stringify({ data: { im_notes: '{"a":"disk"}' } }));
    values.set('im_resumes', '[{"id":"local"}]');
    let state = await freshState();
    assert.equal((await state.hydrateFromDiskIfEmpty()).restored, 1);
    assert.equal(state.S.notes.a, 'disk');
    assert.equal(state.S.resumes[0].id, 'local');
    assert.equal((await state.pushDiskSync()).ok, true);
    assert.ok(sync.readState().data.im_resumes);
    values.clear();
    fs.writeFileSync(sync.getStateFile(), JSON.stringify({ data: { im_notes: '{"a":"disk"}' } }));
    values.set('im_notes', '{"a":"local"}');
    state = await freshState();
    assert.equal((await state.hydrateFromDiskIfEmpty()).conflict, true);
    assert.equal((await state.pushDiskSync()).ok, false);
    assert.equal(state.exportBackup().data.im_notes.a, 'local');
    assert.equal(JSON.parse(sync.readState().data.im_notes).a, 'disk');
    await state.pullDiskSync();
    assert.equal(state.S.notes.a, 'disk');
  });

  test('写满后的笔记与 Token 能导出、落盘，重开可从已同步的磁盘修复旧值', async () => {
    const state = await freshState();
    await state.hydrateFromDiskIfEmpty();
    values.set('im_notes', '{"a":"old"}');
    failKey = 'im_notes';
    state.S.notes = { a: 'new' };
    state.persist('notes');
    const { store } = await import('../public/js/core.js');
    store.set('im_tokens', { log: [1] });
    assert.deepEqual(state.exportBackup().data.im_notes, { a: 'new' });
    assert.deepEqual(state.exportBackup().data.im_tokens, { log: [1] });
    assert.equal((await state.pushDiskSync()).ok, true);
    assert.deepEqual(JSON.parse(sync.readState().data.im_notes), { a: 'new' });
    const { removeStored } = await import('../public/js/storage.js');
    removeStored('im_notes'); // discard the failed write's in-memory overlay to model a restart
    values.set('im_notes', '{"a":"old"}');
    failKey = '';
    const reopened = await freshState();
    await reopened.hydrateFromDiskIfEmpty();
    assert.deepEqual(reopened.S.notes, { a: 'new' });
  });

  test('清空会等待在途保存；离线失败保留原数据；旧版本和旧标签不能复活旧数据', async () => {
    const state = await freshState();
    await state.hydrateFromDiskIfEmpty();
    state.S.notes = { a: 'important' };
    state.persist('notes');
    globalThis.fetch = async () => { throw new Error('offline'); };
    await assert.rejects(state.clearSavedData('all'), /offline/);
    assert.deepEqual(state.exportBackup().data.im_notes, state.S.notes);
    let release, started;
    const entered = new Promise((resolve) => { started = resolve; });
    const delayed = new Promise((resolve) => { release = resolve; });
    globalThis.fetch = async (url, init) => {
      started();
      await delayed;
      return diskFetch(url, init);
    };
    const writing = state.pushDiskSync();
    await entered;
    const clearing = state.clearSavedData('all');
    release();
    assert.equal((await writing).ok, true);
    await clearing;
    const after = sync.readState();
    assert.equal(after.exists, false);
    assert.throws(() => sync.writeState({ baseRevision: after.revision - 1, data: { im_notes: '1' } }),
      { statusCode: 409 });
    assert.throws(() => sync.writeState({ data: { im_notes: '1' } }), { statusCode: 409 });
    values.set('im_storage_generation', '"another-tab"');
    state.S.notes = { old: 'from stale tab' };
    assert.equal(state.persist('notes'), false);
    assert.equal(values.has('im_notes'), false);
    assert.deepEqual(sync.readState().data, {});
  });
});
