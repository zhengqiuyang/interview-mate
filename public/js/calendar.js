// 用本地年月日计算天数。夏令时切换时，自然日仍相差一天。
export function daysTo(dateStr, now = new Date()) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const target = new Date(dateStr + 'T00:00:00Z');
  if (!Number.isFinite(target.getTime()) || target.toISOString().slice(0, 10) !== dateStr) return null;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return (target.getTime() - today) / 86400000;
}

export function upcomingApplications(apps, now = new Date()) {
  return apps.filter((app) => {
    const days = daysTo(app.interviewDate, now);
    return days !== null && days >= 0 && app.status !== 'rejected';
  }).sort((a, b) => a.interviewDate.localeCompare(b.interviewDate));
}
