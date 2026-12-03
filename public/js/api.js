/* LLM API 层：流式对话 + 健康检查 + Token 用量捕获 */
import { S } from './state.js';
import { showProgress, hideProgress } from './core.js';
import { recordTokens, estimateTokens } from './tokens.js';

const LOCAL_URL_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i;

export const isLocalModel = () =>
  S.settings.provider === 'ollama' || LOCAL_URL_RE.test(String(S.settings.baseURL || '').trim());

export const hasKey = () => Boolean(S.settings.apiKey) || S.serverKey || isLocalModel();

/**
 * 调用 /api/chat 并以回调逐段返回文本。
 * 服务端透传 SSE 原文，这里解析出 delta.content；
 * 同时捕获 usage（精确）或按字符估算，写入用量统计。
 */
export async function streamChat(payload, onDelta, signal, { requireComplete = false } = {}) {
  const cfg = S.settings;
  showProgress();
  let usage = null;        // 接口返回的精确 usage
  let outText = '';        // 用于估算的累计输出
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        apiKey: cfg.apiKey || undefined,
        baseURL: cfg.baseURL || undefined,
        model: cfg.model || undefined,
        temperature: typeof cfg.temperature === 'number' ? cfg.temperature : undefined,
      }),
      signal,
    });

    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { msg = (await res.json()).error || msg; } catch (_) { /* ignore */ }
      throw new Error(msg);
    }

    const promptText = (payload.messages || []).map((x) => x.content || '').join('\n');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let sawDone = false;
    let finishReason = '';
    function readLine(raw) {
      const line = raw.trim();
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (data === '[DONE]') { sawDone = true; return; }
      let j;
      try { j = JSON.parse(data); } catch (_) {
        if (requireComplete) throw new Error('模型回复格式不完整，请重试');
        return;
      }
      if (j?.error) throw new Error(j.error.message || '模型返回错误');
      if (j?.usage) usage = j.usage;
      const choice = j?.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const delta = choice?.delta?.content ?? choice?.message?.content ?? '';
      if (typeof delta === 'string' && delta) { outText += delta; onDelta(delta); }
    }
    try {
      for (;;) {
        const { done, value } = await reader.read();
        buf += decoder.decode(value, { stream: !done });
        const parts = buf.split('\n');
        buf = parts.pop();
        for (const line of parts) readLine(line);
        if (done) { if (buf) readLine(buf); break; }
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }

    // 记录用量：优先精确，否则本地估算
    try {
      if (usage && (usage.prompt_tokens || usage.completion_tokens)) {
        recordTokens(payload.mode, cfg.model, usage.prompt_tokens, usage.completion_tokens, false);
      } else if (outText) {
        recordTokens(payload.mode, cfg.model, estimateTokens(promptText), estimateTokens(outText), true);
      }
    } catch (_) { /* 统计失败不影响主流程 */ }
    if (requireComplete) {
      if (finishReason && finishReason !== 'stop') throw new Error('模型提前结束了生成');
      if (!outText.trim() || (!sawDone && finishReason !== 'stop')) throw new Error('模型回复不完整，请重试');
    }
  } finally {
    hideProgress();
  }
}

export async function checkHealth() {
  try {
    const res = await fetch('/api/health');
    const j = await res.json();
    S.serverKey = Boolean(j.serverKeyConfigured);
    return j;
  } catch (_) {
    return null;
  }
}

export async function loadBank() {
  const res = await fetch('/api/questions');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
