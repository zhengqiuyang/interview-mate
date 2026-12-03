/* 模拟面试：AI 面试官逐题追问 + 评估报告 + 语音 */
import { $, $$, esc, md, icon, toast, downloadFile, printHtml, fmtTime, confetti, animateRing, downloadShareCard, confirmModal } from '../core.js';
import { S, persist } from '../state.js';
import { streamChat, hasKey } from '../api.js';
import { switchView } from '../router.js';
import { markActivity } from '../srs.js';
import { awardXP } from '../gamify.js';
import { getPracticeTarget, setPracticeTarget, editPracticeTarget, updatePracticeResume, openPracticeReportActions } from '../application-practice.js';

const ROLE_NAMES = {
  fe: '前端工程师', java: '后端（Java）', go: '后端（Go）', cpp: 'C++ 研发工程师',
  ai: 'AI / LLM 工程师', algo: '算法工程师', test: '测试工程师', pm: '产品经理',
  general: '通用软件工程师',
};
const TYPE_NAMES = {
  basics: '技术基础面', project: '项目深挖面', system: '系统设计面',
  behavior: '行为面试', mixed: '综合模拟',
};
const LEVEL_NAMES = { intern: '实习/校招', junior: '初级', senior: '中高级' };

let mock = null; // 进行中的面试会话
let displayedTarget;

/* ---------- 四轮闯关（面试故事线） ---------- */
const CAMPAIGN_ROUNDS = [
  { label: '技术一面', type: 'basics', level: 'junior', count: 3 },
  { label: '项目二面', type: 'project', level: 'junior', count: 4 },
  { label: '系统设计三面', type: 'system', level: 'senior', count: 3 },
  { label: 'HR 终面', type: 'behavior', level: 'junior', count: 3 },
];

function renderRoundChips() {
  const box = $('#chat-rounds');
  const c = S.campaign;
  if (!box) return;
  if (!c?.active || mock?.roundIndex == null) { box.innerHTML = ''; return; }
  box.innerHTML = c.rounds.map((r, i) => {
    const cls = r.status === 'done' ? 'ok' : i === c.idx && mock ? 'warn' : '';
    const ico = r.status === 'done' ? '✓' : i === c.idx && mock ? '●' : String(i + 1);
    return `<span class="badge ${cls}" title="${esc(r.label)}">${ico} ${esc(r.label)}${r.score != null ? ` ${r.score}分` : ''}</span>`;
  }).join(' ');
}

export function init() {
  $('#btn-goto-settings').addEventListener('click', () => switchView('settings'));
  $('#mock-count').addEventListener('input', (e) => { $('#mock-count-out').textContent = e.target.value; });
  $('#btn-start-mock').addEventListener('click', startMock);
  $('#btn-send').addEventListener('click', sendAnswer);
  $('#btn-stop').addEventListener('click', () => mock?._ctrl?.abort());
  $('#btn-end-mock').addEventListener('click', () => {
    if (!mock || mock.ended || (mock.busy && mock.phase === 'report')) return;
    if (mock.busy) mock._ctrl?.abort();
    requestMock('report');
  });
  $('#btn-restart-mock').addEventListener('click', discardMock);
  $('#mock-discard-draft').addEventListener('click', discardMock);
  $('#mock-resume-draft').addEventListener('click', resumeMock);
  $('#mock-clear-target').addEventListener('click', () => { setPracticeTarget(null); onShow(); });
  $('#mock-edit-target').addEventListener('click', () => editPracticeTarget(onShow));
  $('#mock-resume').addEventListener('change', (event) => updatePracticeResume(event.target.value));
  $('#btn-speak').addEventListener('click', toggleSpeak);
  $('#btn-mic').addEventListener('click', toggleMic);
  $('#btn-voice').addEventListener('click', toggleVoiceLoop);

  // 单场 / 闯关 模式切换
  $$('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      $$('[data-mode]').forEach((x) => x.classList.toggle('active', x === b));
      const isC = b.dataset.mode === 'campaign';
      ['mock-role', 'mock-level', 'mock-lang'].forEach((id) => $('#' + id).disabled = isC);
      $('#mock-type').disabled = isC;
      $('#mock-count').disabled = isC;
    });
  });

  const chatInput = $('#chat-input');
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendAnswer(); }
  });
  chatInput.addEventListener('input', () => { autoGrow(chatInput); saveInput(); });
  window.addEventListener('pagehide', saveDraft);
}

export function onShow() {
  $('#mock-nokey').classList.toggle('hidden', hasKey());
  const target = getPracticeTarget();
  const campaignInProgress = S.campaign?.active && S.campaign.idx < S.campaign.rounds.length;
  if (target !== displayedTarget && target && mock?.ended && !mock._needsSave && !campaignInProgress) {
    resetMock();
    return;
  }
  refreshResumeSelect(target);
  $('#mock-target-banner').classList.toggle('hidden', !target);
  $('#mock-application-target').textContent = target ? [target.company, target.position, target.stage].filter(Boolean).join(' · ') : '';
  if (target !== displayedTarget && mock && target && mock.cfg.applicationTarget?.applicationId !== target.applicationId) {
    toast('当前仍显示上一场面试，结束或放弃后即可开始所选岗位的面试。');
  }
  displayedTarget = target;
  showRecovery();
}

function showRecovery() {
  const hasDraft = !mock && Boolean(S.mockDraft || S.campaign?.active);
  $('#mock-recovery').classList.toggle('hidden', !hasDraft);
  $('#btn-start-mock').disabled = hasDraft;
  if (!hasDraft) return;
  const draft = S.mockDraft;
  $('#mock-recovery-title').textContent = draft
    ? `上次面试已保存 · ${ROLE_NAMES[draft.cfg?.role] || '模拟面试'} · 已答 ${draft.answers} 题`
    : `四轮闯关已保存 · 已完成 ${S.campaign.idx}/${S.campaign.rounds.length} 轮`;
}

function refreshResumeSelect(target) {
  const sel = $('#mock-resume');
  if (!sel) return;
  const current = sel.value;
  const initial = !sel.options.length || displayedTarget === undefined;
  sel.innerHTML = '<option value="">不关联简历</option>' +
    S.resumes.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('');
  const desired = target !== displayedTarget && target ? target.resumeId
    : initial && !target ? S.resumes[0]?.id : current;
  sel.value = S.resumes.some((r) => r.id === desired) ? desired : '';
}

function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 180) + 'px';
}

/* ---------- 语音：朗读面试官提问 ---------- */
function speakable(text) {
  return text
    .replace(/[#*`>-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function speakText(text, onend) {
  if (!('speechSynthesis' in window)) { onend?.(); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(speakable(text).slice(0, 600));
  u.lang = mock?.cfg?.lang === 'en' ? 'en-US' : 'zh-CN';
  u.rate = 1.02;
  u.onend = () => onend?.();
  u.onerror = () => onend?.();
  speechSynthesis.speak(u);
}

function toggleSpeak() {
  const btn = $('#btn-speak');
  const on = !btn.classList.contains('on');
  btn.classList.toggle('on', on);
  if (!on && 'speechSynthesis' in window) speechSynthesis.cancel();
  toast(on ? '已开启朗读，面试官提问将自动播报' : '已关闭朗读');
}

/* ---------- 语音：整场语音面试（自动朗读 → 聆听 → 自动发送） ---------- */
let voiceOn = false;
let voiceRecog = null;
let voiceSilence = null;

/* 录音复盘：与语音识别并行录下口述回答，面后可回放 + 口语分析 */
let voiceRecorder = null;

async function startVoiceRecording() {
  if (voiceRecorder) return;
  const round = mock;
  const messageIndex = round.messages.length;
  try {
    const voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!voiceOn || mock !== round || round.phase !== 'answer' || voiceRecorder) {
      voiceStream.getTracks().forEach((t) => t.stop());
      return;
    }
    const voiceChunks = [];
    const voiceStartTs = Date.now();
    const recorder = new MediaRecorder(voiceStream);
    voiceRecorder = recorder;
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) voiceChunks.push(e.data); };
    recorder.onstop = async () => {
      const dur = Math.round((Date.now() - voiceStartTs) / 1000);
      try { voiceStream.getTracks().forEach((t) => t.stop()); } catch (_) { /* noop */ }
      const blob = new Blob(voiceChunks, { type: recorder.mimeType || 'audio/webm' });
      if (voiceRecorder === recorder) voiceRecorder = null;
      const answer = round.messages[messageIndex];
      if (blob.size < 2000 || answer?.role !== 'user') return;
      try {
        const up = await fetch('/api/files/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent('answer.webm') },
          body: blob,
        });
        const j = await up.json();
        if (up.ok && j.url) {
          answer.audio = { url: j.url, dur };
          if (S.sessions.some((s) => s.id === round.id)) persist('sessions');
          else if (mock === round) saveDraft();
          toast(`本段回答已录音（${dur}s），面后可在「面试记录」复盘`, 'ok');
        }
      } catch (_) { /* 上传失败不影响面试 */ }
    };
    recorder.start();
  } catch (_) {
    voiceRecorder = null; // 无麦克风或拒绝授权：静默跳过录音
  }
}

function stopVoiceRecording() {
  if (voiceRecorder && voiceRecorder.state !== 'inactive') {
    try { voiceRecorder.stop(); } catch (_) { voiceRecorder = null; }
  } else {
    voiceRecorder = null;
  }
}

function toggleVoiceLoop() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('语音整场面试需要 Chrome / Edge', 'err'); return; }
  voiceOn = !voiceOn;
  $('#btn-voice').classList.toggle('on', voiceOn);
  if (!voiceOn) {
    stopVoiceListen();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    toast('语音整场面试已关闭');
    return;
  }
  toast('语音模式开启：自动播报 + 聆听，回答同步录音供面后复盘', 'ok');
  // 立即播报最新一条面试官消息
  const last = mock?.messages[mock.messages.length - 1];
  if (mock && !mock.ended && last?.role === 'assistant' && !mock.busy) {
    speakText(last.content, () => startVoiceListen());
  }
}

function stopVoiceListen() {
  clearTimeout(voiceSilence);
  stopVoiceRecording();
  if (voiceRecog) { try { voiceRecog.onend = null; voiceRecog.stop(); } catch (_) { /* noop */ } voiceRecog = null; }
}

function startVoiceListen() {
  if (!voiceOn || !mock || mock.ended || mock.busy) return;
  if ('speechSynthesis' in window && speechSynthesis.speaking) {
    setTimeout(startVoiceListen, 400);
    return;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  stopVoiceListen();
  startVoiceRecording(); // 同步开麦录音
  const r = new SR();
  voiceRecog = r;
  r.lang = mock.cfg.lang === 'en' ? 'en-US' : 'zh-CN';
  r.continuous = true;
  r.interimResults = true;
  const ta = $('#chat-input');
  let base = '';
  ta.placeholder = '🎤 正在聆听…（停顿即自动发送，点击语音模式按钮退出）';
  r.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) base += e.results[i][0].transcript;
      else interim += e.results[i][0].transcript;
    }
    ta.value = (base + interim).trim();
    saveInput();
    clearTimeout(voiceSilence);
    // 停顿 1.6s 视为回答完毕
    voiceSilence = setTimeout(() => {
      stopVoiceListen();
      ta.placeholder = '输入你的回答（Enter 发送，Shift + Enter 换行）';
      if (ta.value.trim().length >= 2) sendAnswer();
      else startVoiceListen();
    }, 1600);
  };
  r.onerror = (e) => {
    if (e.error === 'no-speech') return;
    ta.placeholder = '输入你的回答（Enter 发送，Shift + Enter 换行）';
    voiceRecog = null;
  };
  r.onend = () => { voiceRecog = null; };
  try { r.start(); } catch (_) { /* 已在运行 */ }
}
let recog = null;
function toggleMic() {
  const btn = $('#btn-mic');
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('当前浏览器不支持语音识别，建议使用 Chrome / Edge', 'err'); return; }
  if (recog) { recog.stop(); return; }
  recog = new SR();
  recog.lang = mock?.cfg?.lang === 'en' ? 'en-US' : 'zh-CN';
  recog.continuous = true;
  recog.interimResults = true;
  let finalText = $('#chat-input').value ? $('#chat-input').value + ' ' : '';
  recog.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
      else interim += e.results[i][0].transcript;
    }
    $('#chat-input').value = (finalText + interim).trim();
    saveInput();
    autoGrow($('#chat-input'));
  };
  recog.onend = () => { recog = null; btn.classList.remove('recording', 'on'); };
  recog.onerror = (e) => {
    recog = null; btn.classList.remove('recording', 'on');
    if (e.error !== 'aborted') toast('语音识别出错：' + e.error, 'err');
  };
  recog.start();
  btn.classList.add('recording', 'on');
  toast('正在聆听…再点一次结束', 'ok');
}

/* ---------- 面试流程 ---------- */
function startMock() {
  if (mock || S.mockDraft || S.campaign?.active) return;
  if (!hasKey()) {
    toast('请先在「设置」中配置 API Key', 'err');
    switchView('settings');
    return;
  }
  const campaignMode = $('[data-mode].active')?.dataset.mode === 'campaign';
  const resumeId = $('#mock-resume')?.value || '';
  const resume = resumeId ? S.resumes.find((r) => r.id === resumeId) : null;
  const useProfile = $('#mock-use-profile')?.value !== '0';
  const profileContext = useProfile && S.profile?.cards?.length
    ? S.profile.cards.slice(0, 12).map((c) => `[${c.type}] ${c.content}`).join('\n')
    : '';
  const cfg = {
    role: $('#mock-role').value,
    type: $('#mock-type').value,
    level: $('#mock-level').value,
    lang: $('#mock-lang').value,
    count: Number($('#mock-count').value),
    resumeId: resume?.id || null,
    resumeSummary: resume?.content ? resume.content.slice(0, 2600) : '',
    resumeName: resume?.name || '',
    profileContext,
    applicationTarget: getPracticeTarget(),
  };
  if (campaignMode) {
    S.campaign = {
      id: newId(), active: true, idx: 0,
      rounds: CAMPAIGN_ROUNDS.map((r) => ({ ...r, status: 'pending', score: null })),
      cfg,
    };
    persist('campaign');
    startCampaignRound();
    return;
  }
  beginRound(cfg);
}

function newId() {
  return 'mock-' + (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
}

function beginRound(cfg, roundIndex = null) {
  mountMock({
    id: newId(), cfg, messages: [], answers: 0, input: '', elapsed: 0, phase: 'question',
    campaignId: roundIndex == null ? null : S.campaign.id, roundIndex,
  });
  requestMock('question');
}

function startCampaignRound() {
  const c = S.campaign;
  const r = c.rounds[c.idx];
  // 旧版闯关存档将岗位、语言和简历直接存于顶层。
  const { role, lang, resumeName, resumeSummary, profileContext } = c;
  const base = c.cfg || { role, lang, resumeName, resumeSummary, profileContext };
  if (!c.id) { c.id = newId(); c.cfg = base; persist('campaign'); }
  releaseMock();
  beginRound({ ...base, type: r.type, level: r.level, count: r.count }, c.idx);
}

function mountMock(draft) {
  mock = { ...draft, busy: false, ended: draft.phase === 'complete' };
  $('#mock-recovery').classList.add('hidden');
  $('#mock-setup').classList.add('hidden');
  $('#mock-chat').classList.remove('hidden');
  $('#chat-messages').innerHTML = '';
  const cfg = mock.cfg;
  const round = mock.roundIndex == null ? null : S.campaign?.rounds[mock.roundIndex];
  $('#chat-target').textContent = String(cfg.count);
  const ctxTag = cfg.resumeName ? ` · 简历：${cfg.resumeName}` : '';
  const targetTag = cfg.applicationTarget ? ' · ' + [cfg.applicationTarget.company, cfg.applicationTarget.position].filter(Boolean).join(' · ') : '';
  $('#chat-config-label').textContent = (round
    ? `闯关模式 · ${ROLE_NAMES[cfg.role] || cfg.role} · ${round.label}`
    : `${ROLE_NAMES[cfg.role] || cfg.role} · ${TYPE_NAMES[cfg.type] || cfg.type} · ${LEVEL_NAMES[cfg.level] || cfg.level}`) + ctxTag + targetTag;
  $('#chat-input').value = mock.input || '';
  autoGrow($('#chat-input'));
  for (const msg of mock.messages) addBubble(msg.role, msg.content);
  renderRoundChips();
  updateQNum();
  setBusy(false);
  const startedAt = Date.now() - mock.elapsed * 1000;
  $('#chat-timer').textContent = fmtTime(mock.elapsed);
  if (!mock.ended) mock._timer = setInterval(() => {
    mock.elapsed = Math.floor((Date.now() - startedAt) / 1000);
    $('#chat-timer').textContent = fmtTime(mock.elapsed);
  }, 1000);
}

function saveDraft() {
  if (!mock || mock.ended) return;
  const { id, cfg, messages, answers, elapsed, input, phase, campaignId, roundIndex } = mock;
  S.mockDraft = { id, cfg, messages, answers, elapsed, input, phase, campaignId, roundIndex };
  persist('mockDraft');
}

function saveInput() {
  if (mock?.phase !== 'answer') return;
  mock.input = $('#chat-input').value;
  saveDraft();
}

function resumeMock() {
  if (mock) return;
  const d = S.mockDraft;
  const c = S.campaign;
  const previous = c?.rounds[c.idx - 1];
  const savedId = d?.id || previous?.sessionId;
  const session = savedId && S.sessions.find((s) => s.id === savedId);
  if (session && (d || previous)) {
    const cfg = d?.cfg || { ...c.cfg, type: previous.type, level: previous.level, count: previous.count };
    const messages = session.messages || [];
    mountMock({
      id: session.id, cfg, messages, input: '', answers: messages.filter((m) => m.role === 'user').length,
      elapsed: session.elapsed || 0, phase: 'complete',
      roundIndex: d ? d.roundIndex : c.idx - 1, campaignId: d ? d.campaignId : c.id,
    });
    advanceCampaign(mock, session);
    if (d) { S.mockDraft = null; persist('mockDraft'); }
    renderMockReport(mock, session);
  } else if (d) {
    mountMock(d);
    if (d.phase !== 'answer') toast('已恢复问答，点击重试可继续生成。');
  } else if (c?.active && c.idx < c.rounds.length) {
    startCampaignRound();
  } else if (c?.active) {
    $('#mock-recovery').classList.add('hidden');
    $('#mock-setup').classList.add('hidden');
    $('#mock-chat').classList.remove('hidden');
    $('#chat-messages').innerHTML = '';
    renderCampaignVerdict();
  }
}

function addBubble(role, text = '') {
  const wrap = document.createElement('div');
  wrap.className = `msg ${role === 'user' ? 'user' : 'ai'}`;
  wrap.innerHTML = `
    <div class="avatar">${role === 'user' ? icon('user') : icon('mic')}</div>
    <div class="bubble md"></div>
    ${role === 'user' ? '' : '<button class="msg-copy" title="复制本条">⧉ 复制</button>'}`;
  $('.bubble', wrap).innerHTML = text ? md(text) : '<span class="typing"><i></i><i></i><i></i></span>';
  const box = $('#chat-messages');
  $$('.skeleton-lines', box).forEach((s) => s.remove());
  box.appendChild(wrap);
  box.scrollTop = box.scrollHeight;
  return $('.bubble', wrap);
}

function setBusy(busy) {
  if (!mock) return;
  mock.busy = busy;
  const isAnswer = mock.phase === 'answer';
  const send = $('#btn-send');
  send.textContent = isAnswer || mock.ended ? '发送' : mock.phase === 'report' ? '重试报告' : '重试提问';
  send.disabled = busy || mock.ended;
  $('#chat-input').disabled = !isAnswer || busy;
  $('#btn-mic').disabled = !isAnswer || busy;
  $('#btn-end-mock').disabled = mock.ended || (busy && mock.phase === 'report');
  $('#btn-stop').classList.toggle('hidden', !busy);
}

async function requestMock(phase) {
  if (!mock || mock.ended) return;
  const m = mock;
  m.phase = phase;
  saveDraft();
  const forceReport = phase === 'report';
  if (forceReport) { stopVoiceListen(); if (recog) recog.stop(); }
  const messages = [{ role: 'user', content: '请开始面试，提出第一道问题。' }, ...m.messages];
  if (forceReport && messages.at(-1).role === 'assistant') messages.push({ role: 'user', content: '请结束面试并生成评估报告。' });
  const bubble = addBubble('ai');
  const ctrl = new AbortController();
  m._ctrl = ctrl;
  setBusy(true);
  let full = '';
  try {
    await streamChat(
      { mode: 'mock', mockConfig: m.cfg, forceReport, messages },
      (delta) => {
        if (mock !== m || m._ctrl !== ctrl) return;
        full += delta;
        bubble.innerHTML = md(full);
        $('#chat-messages').scrollTop = $('#chat-messages').scrollHeight;
      },
      ctrl.signal, { requireComplete: true }
    );
    if (mock !== m || m._ctrl !== ctrl || ctrl.signal.aborted) return;
    m.messages.push({ role: 'assistant', content: full });
    if (forceReport) finishMock(full);
    else {
      m.phase = 'answer';
      saveDraft();
      if (voiceOn) speakText(full, () => startVoiceListen());
      else if ($('#btn-speak').classList.contains('on')) speakText(full);
    }
  } catch (e) {
    if (mock !== m || m._ctrl !== ctrl) return;
    const why = e.name === 'AbortError' ? '已停止生成' : e.message;
    bubble.innerHTML = md(full) + `<p role="status">${esc(why)}。已保留问答，可以重试。</p>`;
  } finally {
    if (mock === m && m._ctrl === ctrl) {
      m._ctrl = null;
      setBusy(false);
      updateQNum();
    }
  }
}

function updateQNum() {
  if (!mock) return;
  $('#chat-qnum').textContent = String(Math.min(mock.answers + 1, mock.cfg.count));
}

function sendAnswer() {
  if (!mock || mock.busy || mock.ended) return;
  if (mock.phase !== 'answer') { requestMock(mock.phase); return; }
  const input = $('#chat-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  mock.input = '';
  autoGrow(input);
  if (recog) recog.stop();
  addBubble('user', text);
  mock.messages.push({ role: 'user', content: text });
  mock.answers += 1;
  markActivity();
  awardXP(10);
  updateQNum();
  requestMock(mock.answers >= mock.cfg.count ? 'report' : 'question');
}

/** 从报告 Markdown 中提取总分与分项评分 */
function parseReport(text) {
  const totalM = text.match(/总体评分[：:]*\s*(\d{1,3})\s*(?:\/|分)?\s*100/) ||
    text.match(/(\d{1,3})\s*\/\s*100/);
  const dims = [];
  const re = /[-*]\s*([^\s：:（(]{2,10})[：:]\s*(\d{1,2}(?:\.\d+)?)\s*\/\s*10/g;
  let mm;
  while ((mm = re.exec(text))) dims.push({ name: mm[1], score: Number(mm[2]) });
  const body = text
    .split(/\n(?=#)/)
    .filter((sec) => !/^(#|##)\s*(面试评估报告|总体评分|分项评分)/.test(sec.trim()))
    .join('\n');
  return { total: totalM ? Number(totalM[1]) : null, dims, body, raw: text };
}

function finishMock(reportMd) {
  const m = mock;
  if (!m || m.ended) return;
  clearInterval(m._timer);
  m.phase = 'complete';
  m.ended = true;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  const { total } = parseReport(reportMd);
  let session = S.sessions.find((s) => s.id === m.id);
  if (!session) {
    const target = m.cfg.applicationTarget;
    session = {
      id: m.id, kind: 'mock', date: Date.now(), title: `${ROLE_NAMES[m.cfg.role] || ''} · ${TYPE_NAMES[m.cfg.type] || ''}`,
      score: total, reportMd, elapsed: m.elapsed, messages: m.messages,
      applicationId: target?.applicationId || null,
      applicationTarget: target ? { company: target.company, position: target.position, stage: target.stage, resumeId: m.cfg.resumeId } : null,
    };
    S.sessions = [session, ...S.sessions].slice(0, 100);
  }
  saveReport(m, session);
  renderMockReport(m, session);
}

function saveReport(m, session) {
  m._needsSave = !persist('sessions');
  if (m._needsSave) return;
  markActivity();
  awardXP(30, '完成一场模拟面试');
  if ((session.score ?? 0) >= 80) awardXP(20, '高分奖励');
  advanceCampaign(m, session);
  S.mockDraft = null;
  persist('mockDraft');
  toast('评估报告已生成，并存入「面试记录」', 'ok');
}

function advanceCampaign(m, session) {
  const c = S.campaign;
  if (!c?.active || m.campaignId !== c.id || m.roundIndex !== c.idx) return;
  Object.assign(c.rounds[c.idx], { status: 'done', score: session.score, sessionId: session.id });
  c.idx += 1;
  persist('campaign');
}

function renderMockReport(m, session) {
  const { total, dims, body, raw } = parseReport(session.reportMd);
  const card = document.createElement('div');
  card.className = 'report-card';
  card.innerHTML = `
    <div class="report-head">
      <div class="score-ring" style="--p:${total || 0}">
        <span>${total ?? '—'}<small>/100</small></span>
      </div>
      <div class="dim-list">
        ${(dims.length ? dims : [{ name: '综合', score: null }]).map((d) => `
          <div class="dim-row">
            <span>${esc(d.name)}</span>
            <div class="bar"><i style="width:${d.score ? Math.min(d.score * 10, 100) : 0}%"></i></div>
            <span class="val">${d.score ?? '—'}/10</span>
          </div>`).join('')}
      </div>
    </div>
    <div class="md">${md(body || raw)}</div>
    <div class="report-actions">
      <button class="btn small ghost" id="rp-profile" ${hasKey() ? '' : 'disabled'} title="${hasKey() ? '把本场要点沉淀为长期画像' : '需配置 API Key'}">${icon('brain', 14)}沉淀画像</button>
      <button class="btn small ghost" id="rp-share">${icon('star', 14)}生成分享图</button>
      <button class="btn small ghost" id="rp-export">${icon('download', 14)}导出 Markdown</button>
      <button class="btn small ghost" id="rp-print">${icon('printer', 14)}打印 / 存为 PDF</button>
      <button class="btn small primary" id="rp-again">${icon('rotate', 14)}再来一场</button>
    </div>`;
  $('#chat-messages').appendChild(card);
  $('#chat-messages').scrollTop = $('#chat-messages').scrollHeight;
  requestAnimationFrame(() => animateRing($('.score-ring', card), total ?? 0));
  if ((total ?? 0) >= 80) confetti(2200);
  $('#rp-profile').onclick = async () => {
    const btn = $('#rp-profile');
    btn.disabled = true;
    btn.innerHTML = '<span class="typing"><i></i><i></i><i></i></span> 沉淀中';
    let full = '';
    try {
      await streamChat(
        { mode: 'profile', messages: [{ role: 'user', content: raw }] },
        (d) => { full += d; }
      );
      const t = full.replace(/```json|```/g, '');
      const j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
      const { addCards } = await import('../profile.js');
      const n = addCards((j.cards || []).map((c) => ({ ...c, source: '模拟面试' })));
      toast(n ? `已沉淀 ${n} 条画像，Agent 更懂你了` : '没有需要新增的画像（已存在）', 'ok');
    } catch (e) {
      toast('沉淀失败：' + e.message, 'err');
    }
    btn.disabled = !hasKey();
    btn.innerHTML = `${icon('brain', 14)}沉淀画像`;
  };
  $('#rp-share').onclick = () => {
    downloadShareCard({
      title: '模拟面试成绩单',
      subtitle: `${ROLE_NAMES[m.cfg.role] || ''} · ${TYPE_NAMES[m.cfg.type] || ''}`,
      score: total ?? 0,
      dims,
    }, `面试成绩单-${new Date().toISOString().slice(0, 10)}.png`);
    toast('分享图已生成，去下载文件夹查看', 'ok');
  };
  $('#rp-export').onclick = () => downloadFile(`面试报告-${new Date().toISOString().slice(0, 10)}.md`, raw, 'text/markdown');
  $('#rp-print').onclick = () => printHtml('面试评估报告', `<h1>面试评估报告</h1>${md(raw)}`);
  $('#rp-again').onclick = resetMock;
  openPracticeReportActions(session, $('.report-actions', card));

  if (m._needsSave) {
    const act = $('#rp-again');
    act.textContent = '重试保存报告';
    act.onclick = () => {
      if (mock !== m || !m._needsSave) return;
      saveReport(m, session);
      if (!m._needsSave) { card.remove(); renderMockReport(m, session); }
    };
    return;
  }
  const c = S.campaign;
  if (c?.active && m.campaignId === c.id && m.roundIndex != null) {
    const hasNext = c.idx < c.rounds.length;
    renderRoundChips();
    const act = $('#rp-again');
    if (hasNext) {
      act.innerHTML = `${icon('play', 14)}进入下一轮：${esc(c.rounds[c.idx].label)}`;
      act.onclick = () => { if (mock === m) startCampaignRound(); };
    } else {
      act.innerHTML = `${icon('trophy', 14)}查看最终裁定`;
      act.onclick = () => { act.disabled = true; renderCampaignVerdict(); };
    }
  }
}

function releaseMock() {
  if (mock && mock.busy) mock._ctrl?.abort();
  clearInterval(mock?._timer);
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  if (recog) recog.stop();
  stopVoiceListen();
  voiceOn = false;
  $('#btn-voice')?.classList.remove('on');
  mock = null;
}

async function discardMock() {
  if ((S.mockDraft || S.campaign?.active) && !await confirmModal('放弃本次面试进度？已完成的面试记录会保留。')) return;
  resetMock();
}

function resetMock() {
  releaseMock();
  if (S.mockDraft) { S.mockDraft = null; persist('mockDraft'); }
  if (S.campaign) { S.campaign = null; persist('campaign'); }
  $('#mock-chat').classList.add('hidden');
  $('#mock-setup').classList.remove('hidden');
  onShow();
}

/* 闯关终局：本地合成最终裁定 */
function renderCampaignVerdict() {
  const c = S.campaign;
  const done = c.rounds.filter((r) => r.status === 'done' && r.score != null);
  const avg = done.length ? Math.round(done.reduce((a, r) => a + r.score, 0) / done.length) : 0;
  const verdictText = avg >= 85
    ? '表现出色，各轮稳定发挥。保持状态，重点在面试表达的自然度与反问环节的质量。'
    : avg >= 70
      ? '整体过关，离「强 offer」还差一到两个技术面的深度。针对低分轮次的主题做定向补强后可再闯一次。'
      : '当前通过率偏低——建议回到「复习中心」把基础轮覆盖的知识点过一遍，再用智能体教练生成冲刺计划，两周后再战。';
  const card = document.createElement('div');
  card.className = 'report-card';
  card.innerHTML = `
    <div class="report-head">
      <div class="score-ring" style="--p:0"><span>--<small>/100</small></span></div>
      <div class="dim-list">
        <div style="font-weight:800;font-size:16px;margin-bottom:6px">🏁 四轮闯关完成 · 最终裁定</div>
        ${done.map((r) => `
          <div class="dim-row">
            <span>${esc(r.label)}</span>
            <div class="bar"><i style="width:${r.score}%"></i></div>
            <span class="val">${r.score}/100</span>
          </div>`).join('')}
      </div>
    </div>
    <div class="md"><p>${esc(verdictText)}</p></div>
    <div class="report-actions">
      <button class="btn small ghost" id="cv-done">结束闯关</button>
    </div>`;
  $('#chat-messages').appendChild(card);
  card.scrollIntoView({ behavior: 'smooth' });
  animateRing($('.score-ring', card), avg);
  $('.score-ring span', card).innerHTML = `${avg}<small>/100</small>`;
  if (avg >= 75) confetti(2400);
  $('#cv-done', card).onclick = resetMock;
}
