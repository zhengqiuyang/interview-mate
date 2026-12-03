import { describe, before, it } from 'node:test';
import assert from 'node:assert/strict';

describe('岗位匹配与面试日程', { skip: Number(process.versions.node.split('.')[0]) < 20 }, () => {
  let matchJob, daysTo, upcomingApplications;
  before(async () => {
    ({ matchJob } = await import('../public/js/job-match.js'));
    ({ daysTo, upcomingApplications } = await import('../public/js/calendar.js'));
  });

  it('解释纯中文岗位，用同义词匹配并去重', () => {
    assert.deepEqual(matchJob({ title: '后端工程师', body: '分布式系统、分布式架构、数据库优化' }, '做过分布式架构、SQL优化'), {
      score: 100, matched: ['分布式系统', '数据库优化'], missing: [],
    });
  });

  it('区分 Java、JavaScript，识别 C++ 并避免把 Node.js 再计为 JS', () => {
    const job = { title: 'Java、Node.js、C++17、K8s' };
    assert.deepEqual(matchJob(job, 'JavaScript 与 Golang，使用 Kubernetes 和 C++'), {
      score: 50, matched: ['C++', 'Kubernetes'], missing: ['Java', 'Node.js'],
    });
  });

  it('区分无可识别要求、未选简历、缺少简历正文与实际零命中', () => {
    assert.equal(matchJob({ title: '欢迎加入我们的团队' }, 'Java').score, null);
    assert.equal(matchJob({ title: 'Java' }, null), null);
    assert.equal(matchJob({ title: 'Java' }, '').score, null);
    assert.deepEqual(matchJob({ title: 'Java' }, 'JavaScript'), { score: 0, matched: [], missing: ['Java'] });
  });

  it('跨年与午夜前后的倒计时按本地自然日计算', () => {
    const now = new Date(2026, 11, 31, 23, 59);
    assert.deepEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2026-02-30', ''].map(d => daysTo(d, now)), [-1, 0, 1, null, null]);
    const dates = ['2027-01-01', '2026-12-30', '2026-12-31', ''].map(interviewDate => ({ interviewDate }));
    dates.push({ interviewDate: '2026-12-31', status: 'rejected' });
    assert.deepEqual(upcomingApplications(dates, now).map(a => a.interviewDate), ['2026-12-31', '2027-01-01']);
  });
});
