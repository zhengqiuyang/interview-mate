import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

describe('岗位定向面试与报告复习', { skip: Number(process.versions.node.split('.')[0]) < 20 }, () => {
  let feature, S, dueList;
  before(async () => {
    feature = await import('../public/js/application-practice.js');
    ({ S } = await import('../public/js/state.js'));
    ({ dueList } = await import('../public/js/srs.js'));
  });

  it('雷达导入保留完整 JD 和简历，重复导入沿用原投递及已推进的状态', () => {
    const apps = [];
    const job = { key: 'radar-1', title: '工程师', company: '示例', body: '用户研究', url: 'https://example.com/j', salary: '面议' };
    const { app, added } = feature.importRadarJob(apps, job, 'resume-1');
    assert.equal(added, true);
    app.status = 'interview1';
    assert.equal(feature.importRadarJob(apps, job, 'resume-2').added, false);
    assert.equal(apps.length, 1);
    feature.setPracticeTarget(app, '一面');
    assert.deepEqual(feature.getPracticeTarget(), {
      applicationId: app.id, company: '示例', position: '工程师', stage: '一面',
      jdText: '用户研究', resumeId: 'resume-1',
    });
    feature.setPracticeTarget({ id: 'old', company: '另一家', position: '设计师' }, '二面');
    assert.equal(feature.getPracticeTarget().resumeId, null);
    feature.updatePracticeResume('resume-B');
    assert.equal(feature.getPracticeTarget().resumeId, 'resume-B');
    assert.equal(apps[0].resumeId, 'resume-1');
    assert.equal(feature.getPracticeTarget().jdText, '');
    feature.setPracticeTarget(null);
    assert.equal(feature.getPracticeTarget(), null);
  });

  it('旧雷达投递按已有链接补全，保留原有历史，手工记录独立', () => {
    const job = { key: 'job-1', title: '工程师', body: '运维', url: 'https://example.com/job' };
    const old = { id: 'old', jdUrl: job.url, note: '来自岗位雷达导入', status: 'hr' };
    const manual = { id: 'manual', jdUrl: job.url };
    const apps = [manual, old];
    assert.equal(feature.importRadarJob(apps, job).app, old);
    assert.equal(old.status, 'hr');
    assert.equal(old.jdText, '运维');
    assert.equal(manual.jobKey, undefined);
  });

  it('复习卡保留报告来源，重复制卡保持间隔进度，且加入现有复习队列', () => {
    const report = { id: 'report1', applicationId: 'app-1', reportMd:
      '# 评估\n## 待改进\n- 表达太长\n## 复习卡片\n- 问：如何确认效果？\n  答：用同口径对比指标。\n- 问：如何精简开场？\n  答：先给结论。' };
    const cards = feature.reportReviewCards(report);
    assert.equal(cards.length, 2);
    assert.equal(cards[0].q, '如何确认效果？');
    assert.equal(cards[0].a, '用同口径对比指标。');
    assert.equal(cards[0].applicationId, 'app-1');
    assert.equal(cards[0].sessionId, 'report1');
    assert.equal(feature.queueReportCards(cards, 1), 2);
    assert.deepEqual(dueList(), cards.map((c) => c.id));
    S.srs[cards[0].id].due = 999;
    assert.equal(feature.queueReportCards(cards, 100), 0);
    assert.equal(S.srs[cards[0].id].due, 999);
    assert.deepEqual(S.questions.map((q) => q.id), cards.map((c) => c.id));
  });

  it('旧报告用报告和问答生成最多三张供选择，不同报告独立，取消和失败都不入库', async () => {
    const report = { id: 'legacy', applicationId: 'app-2', messages: [{ role: 'user', content: '我比较了延迟' }],
      reportMd: '## 待改进\n- 用指标说明效果' };
    const before = S.custom.length;
    const chat = async (request, onDelta) => {
      assert.equal(request.mode, 'cards');
      assert.match(request.messages[0].content, /用指标说明效果/);
      assert.match(request.messages[0].content, /我比较了延迟/);
      onDelta(JSON.stringify({ cards: [1, 2, 3, 4].map((v) => ({ q: '追问' + v, a: '答案' + v })) }));
    };
    const cards = await feature.prepareReportCards(report, undefined, chat);
    assert.equal(cards.length, 3);
    assert.equal(S.custom.length, before);
    assert.equal(report.reviewSuggestions, undefined);
    await assert.rejects(feature.prepareReportCards(report, undefined, async () => { throw new Error('取消'); }), /取消/);
    await assert.rejects(feature.prepareReportCards(report, undefined, async (_req, cb) => { cb('{}'); }), /未生成有效/);
    assert.equal(S.custom.length, before);
    const other = await feature.prepareReportCards({ ...report, id: 'legacy2' }, undefined, chat);
    assert.equal(feature.queueReportCards([cards[2]]), 1);
    assert.equal(feature.queueReportCards([other[2]]), 1);
    assert.equal(feature.queueReportCards([cards[2]]), 0);
    assert.notEqual(other[2].id, cards[2].id);
    assert.ok(!S.custom.some((c) => c.id === cards[0].id));
  });
});
