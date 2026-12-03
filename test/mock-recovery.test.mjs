import { describe, test, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fake-dom.mjs';

const modernNode = Number(process.versions.node.split('.')[0]) >= 20;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const report = '## 总体评分：75/100\n## 待改进\n- 补充订单幂等的具体例子。';
function sse(content, trailer = 'data: [DONE]') {
  return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n' + trailer);
}

describe('模拟面试的重试与草稿恢复', { skip: !modernNode }, () => {
  let S, store, setPracticeTarget, streamChat;
  let requests, responses, serial = 0;
  let timers;
  const saved = new Map();

  before(async () => {
    installFakeDom();
    globalThis.window = { addEventListener() {} };
    globalThis.location = { hostname: 'fixture.github.io', search: '' };
    globalThis.localStorage = {
      getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k),
    };
    ({ S } = await import('../public/js/state.js'));
    ({ store } = await import('../public/js/core.js'));
    ({ setPracticeTarget } = await import('../public/js/application-practice.js'));
    ({ streamChat } = await import('../public/js/api.js'));
  });

  beforeEach((t) => {
    timers = [];
    // Fresh page imports replace the browser's navigation lifecycle. Stop their timers on teardown.
    const interval = globalThis.setInterval;
    t.mock.method(globalThis, 'setInterval', (fn, ms) => {
      const timer = interval(fn, ms);
      timers.push(timer);
      return timer;
    });
    t.mock.method(globalThis, 'setTimeout', () => 0); // Toast animations are not part of this flow.
    saved.clear();
    Object.assign(S, { mockDraft: null, campaign: null, sessions: [], resumes: [], activity: {}, gamify: { xp: 0, unlocked: [] }, serverKey: true });
    setPracticeTarget(null);
    requests = [];
    responses = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
      requests.push(JSON.parse(options.body));
      assert.ok(responses.length, 'unexpected model request');
      const response = responses.shift();
      return typeof response === 'function' ? response(options.signal) : response;
    });
  });
  afterEach(() => { for (const timer of timers) clearInterval(timer); });

  async function page() {
    installFakeDom();
    const { document } = globalThis;
    const elements = new Map();
    function el(selector) {
      if (!elements.has(selector)) {
        const node = document.createElement('div');
        const listeners = new Map();
        node.value = '';
        node.options = [];
        node.addEventListener = (name, cb) => listeners.set(name, cb);
        node.fire = (name) => listeners.get(name)?.({ target: node }) ?? node['on' + name]?.();
        elements.set(selector, node);
      }
      return elements.get(selector);
    }
    document.querySelector = el;
    el('#mock-role').value = 'general';
    el('#mock-type').value = 'basics';
    el('#mock-count').value = '1';
    el('#mock-lang').value = 'zh';
    el('#mock-level').value = 'junior';
    const view = await import('../public/js/views/mock.js?page=' + (++serial));
    view.init();
    view.onShow();
    el.onShow = view.onShow;
    return el;
  }

  test('最后一题经历 504、裸 EOF 和停止后，刷新重试沿用同一回答，仅结算一次', async () => {
    const el = await page();
    responses.push(sse('如何避免订单重复？'));
    el('#btn-start-mock').fire('click');
    await tick();
    assert.equal(requests[0].messages.length, 1);
    assert.equal(S.mockDraft.answers, 0);
    const id = S.mockDraft.id;
    el('#chat-input').value = '使用幂等键';
    el('#chat-input').fire('input');
    assert.equal(store.get('im_mock_draft').input, '使用幂等键');
    responses.push(new Response('{"error":"timeout"}', { status: 504 }));
    el('#btn-send').fire('click');
    await tick();
    const payload = requests.at(-1).messages;
    const xp = S.gamify.xp;
    assert.equal(S.mockDraft.phase, 'report');
    assert.equal(S.mockDraft.answers, 1);
    assert.equal(S.sessions.length, 0);
    responses.push(sse('报告写了一半', ''));
    el('#btn-send').fire('click');
    await tick();
    assert.equal(S.sessions.length, 0);
    assert.deepEqual(requests.at(-1).messages, payload);
    responses.push((signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
    el('#btn-send').fire('click');
    el('#btn-stop').fire('click');
    await tick();
    assert.equal(S.gamify.xp, xp);
    assert.equal(S.mockDraft.messages.length, 2);
    S.mockDraft = store.get('im_mock_draft');
    const next = await page();
    next('#mock-resume-draft').fire('click');
    assert.equal(requests.length, 4);
    responses.push(sse(report));
    next('#btn-send').fire('click');
    next('#btn-end-mock').fire('click');
    await tick();
    assert.equal(requests.length, 5);
    assert.deepEqual(requests.at(-1).messages, payload);
    assert.equal(S.sessions[0].id, id);
    assert.equal(S.sessions[0].messages.length, 3);
    assert.equal(S.sessions[0].score, 75);
    assert.equal(store.get('im_mock_draft', null), null);
    assert.equal(store.get('im_sessions').length, 1);
    const finalXp = S.gamify.xp;
    next('#btn-end-mock').fire('click');
    assert.equal(S.sessions.length, 1);
    assert.equal(S.gamify.xp, finalXp);
  });

  test('四轮间恢复已保存报告并继续下一轮；保留绑定的岗位和手动输入草稿', async () => {
    const el = await page();
    el('[data-mode].active').dataset.mode = 'campaign';
    setPracticeTarget({ id: 'job-A', company: '甲', position: '后端' }, '技术面');
    responses.push(sse('请介绍最近的一个项目。'));
    el('#btn-start-mock').fire('click');
    await tick();
    el('#chat-input').value = '尚未发出的回答';
    el('#chat-input').fire('input');
    S.mockDraft = store.get('im_mock_draft');
    let next = await page();
    next('#mock-resume-draft').fire('click');
    assert.equal(next('#chat-input').value, '尚未发出的回答');
    assert.equal(requests.length, 1);
    responses.push(sse(report));
    next('#btn-end-mock').fire('click');
    await tick();
    const id = S.sessions[0].id;
    assert.equal(S.sessions[0].applicationId, 'job-A');
    assert.equal(S.campaign.rounds[0].sessionId, id);
    const xp = S.gamify.xp;
    setPracticeTarget({ id: 'job-B', company: '乙', position: '测试' });
    for (let idx = 1; idx < 4; idx++) {
      next = await page();
      next('#mock-resume-draft').fire('click');
      assert.equal(S.campaign.idx, idx);
      assert.equal(S.sessions.length, idx);
      if (idx === 1) assert.equal(S.gamify.xp, xp);
      responses.push(sse('本轮开场'));
      next('#rp-again').onclick();
      await tick();
      assert.equal(S.mockDraft.roundIndex, idx);
      assert.equal(requests.at(-1).mockConfig.applicationTarget.applicationId, 'job-A');
      responses.push(sse(report));
      next('#btn-end-mock').fire('click');
      await tick();
    }
    assert.equal(S.campaign.idx, 4);
    assert.equal(S.sessions.length, 4);
    assert.equal(new Set(S.sessions.map((s) => s.id)).size, 4);
    assert.equal(S.mockDraft, null);
  });

  test('换岗位时保护进行中面试，上一场结束后直接进入新配置且不会沿用旧简历', async () => {
    S.resumes = [{ id: 'r1', name: '甲的简历', content: '甲的项目' }];
    setPracticeTarget({ id: 'A', company: '甲', position: '后端', resumeId: 'r1' });
    const el = await page();
    assert.equal(el('#mock-resume').value, 'r1');
    responses.push(sse('介绍你的项目'));
    el('#btn-start-mock').fire('click');
    await tick();
    setPracticeTarget({ id: 'B', company: '乙', position: '前端' });
    el.onShow();
    assert.equal(S.mockDraft.cfg.applicationTarget.applicationId, 'A');
    assert.equal(el('#mock-resume').value, '');
    responses.push(sse(report));
    el('#btn-end-mock').fire('click');
    await tick();
    setPracticeTarget({ id: 'B', company: '乙', position: '前端', resumeId: 'deleted' });
    el.onShow();
    responses.push(sse('谈谈前端缓存'));
    el('#btn-start-mock').fire('click');
    await tick();
    assert.equal(S.sessions[0].applicationId, 'A');
    assert.equal(S.mockDraft.cfg.applicationTarget.applicationId, 'B');
    assert.equal(S.mockDraft.cfg.resumeSummary, '');
    assert.equal(S.mockDraft.cfg.resumeId, null);
  });

  test('报告保存遇配额错误，保留草稿；重试保存不再次调用模型或重复计分', async (t) => {
    const el = await page();
    responses.push(sse('第一题'));
    el('#btn-start-mock').fire('click');
    await tick();
    const write = globalThis.localStorage.setItem;
    let full = true;
    t.mock.method(console, 'error', () => {});
    t.mock.method(globalThis.localStorage, 'setItem', (k, v) => {
      if (full && k.endsWith('im_sessions')) throw new Error('QuotaExceeded');
      write(k, v);
    });
    responses.push(sse(report));
    el('#btn-end-mock').fire('click');
    await tick();
    assert.ok(store.get('im_mock_draft'));
    assert.equal(el('#rp-again').textContent, '重试保存报告');
    assert.equal(S.gamify.xp, 0);
    full = false;
    const save = el('#rp-again').onclick;
    save();
    const xp = S.gamify.xp;
    save();
    assert.ok(xp > 0);
    assert.equal(S.gamify.xp, xp);
    assert.equal(requests.length, 2);
    assert.equal(S.sessions.length, 1);
    assert.equal(store.get('im_mock_draft', null), null);
  });

  test('旧版四轮存档沿用原岗位和语言继续下一轮', async () => {
    S.campaign = { active: true, idx: 1, role: 'fe', lang: 'en', resumeName: '旧简历',
      rounds: [{ label: '技术一面', status: 'done', score: 72 }, { label: '项目二面', type: 'project', level: 'junior', count: 4 }] };
    const el = await page();
    responses.push(sse('Tell me about your project.'));
    el('#mock-resume-draft').fire('click');
    await tick();
    assert.ok(S.campaign.id);
    assert.equal(S.mockDraft.roundIndex, 1);
    assert.equal(S.mockDraft.cfg.lang, 'en');
    assert.equal(requests[0].mockConfig.role, 'fe');
  });

  test('完整性兼容无 [DONE] 的 stop，并拒绝长度截断、内容拦截、空报告及 SSE 错误', async () => {
    const check = (res) => {
      responses.push(res);
      return streamChat({ mode: 'mock' }, () => {}, undefined, { requireComplete: true });
    };
    const ending = (reason) => 'data: ' + JSON.stringify({ choices: [{ finish_reason: reason }] });
    await check(sse(report, ending('stop')));
    for (const reason of ['length', 'content_filter']) {
      await assert.rejects(check(sse(report, ending(reason) + '\n\ndata: [DONE]')), /提前结束/);
    }
    await assert.rejects(check(sse('')), /不完整/);
    await assert.rejects(check(sse('片段', 'data: {"error":{"message":"upstream failed"}}')), /upstream failed/);
  });
});
