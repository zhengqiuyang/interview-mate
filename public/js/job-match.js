// 按技能而非词频统计，别名与中英文名称只计为同一项。
const skills = [
  ['分布式系统', '分布式架构', 'distributed systems'],
  ['数据库优化', 'SQL 优化', 'SQL优化', '查询优化', 'query optimization', 'database tuning'],
  ['系统设计', 'system design'], ['微服务', 'microservices'], ['高并发', 'high concurrency'],
  ['数据结构', 'data structures'], ['算法', 'algorithms'], ['操作系统', 'operating systems'],
  ['计算机网络', 'computer networking'], ['自动化测试', 'test automation'],
  ['机器学习', 'machine learning'], ['深度学习', 'deep learning'], ['自然语言处理', 'NLP'],
  ['大语言模型', '大模型', 'LLM', 'LLMs'], ['检索增强生成', 'RAG'],
  ['用户研究', '用户调研', 'user research'], ['需求分析', '需求调研', 'requirements analysis'],
  ['产品设计', 'product design'], ['交互设计', 'interaction design'],
  ['数据分析', 'data analytics', 'data analysis'], ['数据可视化', 'data visualization'],
  ['项目管理', 'project management'], ['敏捷开发', 'agile development'],
  ['JavaScript', 'JS', 'ECMAScript'], ['TypeScript', 'TS'], ['Java'], ['Python'],
  ['Go', 'Golang'], ['C++', 'C++11', 'C++14', 'C++17', 'C++20', 'C++23'], ['C#'], ['Rust'], ['Kotlin'], ['Swift'],
  ['Node.js', 'NodeJS'], ['React', 'ReactJS', 'React.js'], ['Vue', 'VueJS', 'Vue.js', 'Vue3'],
  ['Angular'], ['HTML', 'HTML5'], ['CSS', 'CSS3'], ['Spring Boot', 'SpringBoot'], ['Django'], ['FastAPI'],
  ['SQL'], ['MySQL'], ['PostgreSQL', 'Postgres'], ['SQLite'], ['Redis'], ['MongoDB'],
  ['Kafka'], ['RabbitMQ'], ['Elasticsearch'], ['Linux'], ['Git'], ['Docker'], ['Kubernetes', 'K8s'],
  ['CI/CD', '持续集成与交付'], ['AWS'], ['Azure'], ['GCP'], ['Terraform'],
  ['PyTorch'], ['TensorFlow'], ['Spark'], ['Figma'], ['Excel'], ['Tableau'], ['Power BI', 'PowerBI'],
];

const normalize = (text) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
const names = new Map(skills.flatMap(([name, ...aliases]) =>
  [name, ...aliases].map((alias) => [normalize(alias), name])));

// 长别名优先消费整段文本，避免把 Node.js 再计成 JS，或把 SQL 优化拆成两项。
const alternatives = [...names.keys()].sort((a, b) => b.length - a.length).map((alias) => {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const left = /^[a-z0-9]/.test(alias) ? '(?<![a-z0-9_])' : '';
  const right = /[a-z0-9+#]$/.test(alias) ? '(?![a-z0-9_+#])' : '';
  return left + escaped + right;
});
const terms = new RegExp(alternatives.join('|'), 'g');

function recognizedSkills(text) {
  return new Set(Array.from(normalize(text).matchAll(terms), ([alias]) => names.get(alias)));
}

export function matchJob(job, resumeText) {
  if (resumeText == null) return null;
  const requirements = recognizedSkills(`${job.title || ''} ${job.body || ''}`);
  const resume = recognizedSkills(resumeText);
  const matched = [];
  const missing = [];
  for (const skill of requirements) (resume.has(skill) ? matched : missing).push(skill);
  const score = requirements.size && resumeText.trim()
    ? Math.round(100 * matched.length / requirements.size) : null;
  return { score, matched, missing };
}
