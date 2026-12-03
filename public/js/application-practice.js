import { S, persist, remergeBank } from './state.js';
import { $, $$, esc, openModal, toast } from './core.js';
import { hasKey, streamChat } from './api.js';
import { startFlashcards } from './views/flashcards.js';

let practiceTarget = null;

export function setPracticeTarget(app, stage = '') {
  practiceTarget = app ? {
    applicationId: app.id, company: app.company, position: app.position,
    stage, jdText: app.jdText || '', resumeId: app.resumeId || null,
  } : null;
}

export function getPracticeTarget() {
  return practiceTarget;
}

export function updatePracticeResume(id) {
  if (practiceTarget) practiceTarget = { ...practiceTarget, resumeId: id || null };
}

export function editPracticeTarget(onUpdated) {
  if (!practiceTarget) return;
  const target = practiceTarget;
  const form = openModal(`
    <label class="field"><span>公司</span><input class="input" data-name="company" value="${esc(target.company)}"></label>
    <label class="field"><span>岗位</span><input class="input" data-name="position" value="${esc(target.position)}"></label>
    <label class="field"><span>本场轮次</span><input class="input" data-name="stage" value="${esc(target.stage)}"></label>
    <label class="field"><span>本场岗位描述</span><textarea rows="6" data-name="jdText">${esc(target.jdText)}</textarea></label>
    <div class="actions"><button class="btn primary" data-save>用于本场面试</button></div>`,
  { title: '调整本场岗位', width: 620 });
  $('[data-save]', form.el).onclick = () => {
    const changes = Object.fromEntries($$('[data-name]', form.el).map((field) => [field.dataset.name, field.value.trim()]));
    if (!changes.position) { toast('请填写本场岗位', 'err'); return; }
    practiceTarget = { ...target, ...changes };
    form.close();
    onUpdated();
  };
}

// Some older radar imports kept only the JD URL. Enrich the same application when it is selected again.
export function importRadarJob(apps, job, resumeId = null) {
  const existing = apps.find((a) => (job.key && a.jobKey === job.key) ||
    (!a.jobKey && job.url && a.jdUrl === job.url && a.note === '来自岗位雷达导入'));
  if (existing) {
    if (!existing.jobKey) existing.jobKey = job.key;
    if (!existing.jdText) existing.jdText = job.body || '';
    if (!existing.resumeId && resumeId) existing.resumeId = resumeId;
    return { app: existing, added: false };
  }
  const now = Date.now();
  const app = {
    id: 'app-' + now.toString(36) + Math.random().toString(36).slice(2, 8),
    company: job.company || '未知公司', position: job.title, channel: '其他',
    salary: job.salary || '', date: now, interviewDate: '', resumeId: resumeId || null,
    jobKey: job.key, jdUrl: job.url || '', jdText: job.body || '', note: '来自岗位雷达导入',
    status: 'applied', history: [{ status: 'applied', date: now, note: '雷达导入' }],
  };
  apps.unshift(app);
  return { app, added: true };
}

function normalizeReportCards(session, pairs) {
  const cards = [];
  for (const item of pairs) {
    if (typeof item?.q !== 'string' || typeof item.a !== 'string') continue;
    const q = item.q.trim();
    const a = item.a.trim();
    if (!q || !a || cards.some((card) => card.q === q)) continue;
    cards.push({ q, a, id: `custom-review-${session.id}-${cards.length}`, cat: 'custom', diff: 2,
      tags: ['面试复盘'], sessionId: session.id, applicationId: session.applicationId || null });
    if (cards.length === 3) break;
  }
  return cards;
}

export function reportReviewCards(session) {
  if (session.reviewSuggestions?.length) return normalizeReportCards(session, session.reviewSuggestions);
  const pairs = [];
  let section = '';
  let question = '';
  for (const raw of String(session.reportMd || '').split(/\r?\n/)) {
    const line = raw.trim().replace(/\*\*/g, '');
    if (/^#{1,6}\s/.test(line)) {
      section = line.replace(/^#+\s*/, '');
      question = '';
      continue;
    }
    const entry = line.replace(/^[-*•]\s+|^\d+[.)、]\s*/, '').trim();
    if (/复习卡片|review cards|flashcards/i.test(section)) {
      const q = entry.match(/^(?:问|问题|Q|Question)\s*[：:]\s*(.+)/i);
      const a = entry.match(/^(?:答|答案|A|Answer)\s*[：:]\s*(.+)/i);
      if (q) question = q[1];
      if (a && question) {
        pairs.push({ q: question, a: a[1] });
        question = '';
      }
    }
  }
  return normalizeReportCards(session, pairs);
}

export async function prepareReportCards(session, signal, chat = streamChat) {
  const embedded = reportReviewCards(session);
  if (embedded.length) return embedded;
  const dialogue = (session.messages || []).filter((m) => ['user', 'assistant'].includes(m.role) && m.content !== session.reportMd)
    .map((m) => `${m.role === 'user' ? '候选人' : '面试官'}：${m.content}`).join('\n').slice(-6500);
  const content = `从这次面试的问题和实际反馈生成最多 3 张针对薄弱点的问答复习卡。\n评估报告：\n${String(session.reportMd || '').slice(0, 5500)}\n历史问答：\n${dialogue}`;
  let full = '';
  await chat({ mode: 'cards', messages: [{ role: 'user', content }] }, (delta) => { full += delta; }, signal, { requireComplete: true });
  const result = JSON.parse(full.slice(full.indexOf('{'), full.lastIndexOf('}') + 1));
  const cards = normalizeReportCards(session, Array.isArray(result.cards) ? result.cards : []);
  if (!cards.length) throw new Error('未生成有效的问答，请重试');
  return cards;
}

export function queueReportCards(cards, now = Date.now()) {
  const existingIds = new Set(S.custom.map((q) => q.id));
  let added = 0;
  for (const card of cards) {
    if (!existingIds.has(card.id)) {
      S.custom.push(card);
      existingIds.add(card.id);
      added++;
    }
    if (!S.srs[card.id]) S.srs[card.id] = { box: 0, due: now, reps: 0, lapses: 0, last: 0 };
  }
  persist('custom');
  persist('srs');
  remergeBank();
  return added;
}

export function openPracticeReportActions(session, container, onNavigate = () => {}) {
  if (!container) return;
  const preview = document.createElement('button');
  preview.className = 'btn small primary';
  preview.textContent = '从本场报告制作复习卡';
  preview.onclick = () => previewReportCards(session, container, preview, onNavigate);
  container.appendChild(preview);
  if (session.applicationId && S.apps.some((a) => a.id === session.applicationId)) {
    const back = document.createElement('button');
    back.className = 'btn small ghost';
    back.textContent = '查看关联投递';
    back.onclick = async () => {
      onNavigate();
      const { showApplication } = await import('./views/apps.js');
      showApplication(session.applicationId);
    };
    container.appendChild(back);
  }
}

async function previewReportCards(session, container, trigger, onNavigate) {
  const panel = document.createElement('section');
  panel.className = 'card';
  panel.innerHTML = `<h3>选择要复习的问题</h3><div data-preview aria-live="polite">正在准备本场复习卡…</div>
    <div class="actions"><button class="btn small ghost" data-cancel>取消</button></div>`;
  container.after(panel);
  trigger.disabled = true;
  const controller = new AbortController();
  const close = () => { controller.abort(); panel.remove(); trigger.disabled = false; };
  $('[data-cancel]', panel).onclick = close;
  const out = $('[data-preview]', panel);
  try {
    if (!reportReviewCards(session).length && !hasKey()) throw new Error('这份报告需要先连接模型才能生成复习卡。');
    const cards = await prepareReportCards(session, controller.signal);
    if (!panel.isConnected || controller.signal.aborted) return;
    out.innerHTML = cards.map((card, i) => `
      <label class="field"><span><input type="checkbox" data-card="${i}" checked> ${esc(card.q)}</span>
        <small style="white-space:pre-wrap">${esc(card.a)}</small></label>`).join('');
    const save = document.createElement('button');
    save.className = 'btn small primary';
    save.textContent = '将选中项加入复习';
    save.onclick = () => {
      const selected = $$('[data-card]:checked', panel).map((el) => cards[Number(el.dataset.card)]);
      if (!selected.length) { toast('请勾选要复习的问题'); return; }
      // Keep the generated suggestions stable across later visits, including unchecked questions.
      if (!session.reviewSuggestions && !reportReviewCards(session).length) {
        session.reviewSuggestions = cards.map(({ q, a }) => ({ q, a }));
        persist('sessions');
      }
      const added = queueReportCards(selected);
      toast(added ? `已将 ${added} 张卡片加入复习中心` : '所选卡片已在复习队列中', 'ok');
      out.textContent = `已选择 ${selected.length} 张卡片。`;
      save.textContent = '立即练习';
      save.onclick = () => { close(); onNavigate(); startFlashcards(selected, { source: 'review', title: '本场面试复盘' }); };
      $('[data-cancel]', panel).textContent = '完成';
    };
    $('.actions', panel).appendChild(save);
  } catch (error) {
    if (!controller.signal.aborted && panel.isConnected) {
      out.textContent = `生成失败：${error.message}`;
      $('[data-cancel]', panel).textContent = '关闭';
    }
  }
}
