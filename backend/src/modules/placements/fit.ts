/**
 * Student ↔ drive skill fit. Deliberately deterministic and explainable: the score is the share of the
 * drive's listed required skills that the student has on their profile. It is guidance for the student,
 * never an eligibility rule and never used to rank or filter students for staff.
 */
const ALIASES: Record<string, string> = {
  js: 'javascript', ecmascript: 'javascript', ts: 'typescript', nodejs: 'node.js', node: 'node.js', 'node js': 'node.js',
  reactjs: 'react', 'react.js': 'react', 'react js': 'react', vuejs: 'vue', 'vue.js': 'vue', postgres: 'postgresql', psql: 'postgresql',
  mongo: 'mongodb', k8s: 'kubernetes', py: 'python', 'c plus plus': 'c++', cpp: 'c++', golang: 'go', 'ml': 'machine learning', dsa: 'data structures and algorithms',
};

export const normSkill = (s: string) => {
  const k = s.toLowerCase().replace(/[^a-z0-9+#.\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  return ALIASES[k] ?? k;
};

export interface SkillFit {
  percent: number;
  level: 'STRONG' | 'PARTIAL' | 'LOW';
  matched: string[];
  missing: string[];
}

/** null when the drive lists no required skills: there is nothing honest to compare. */
export function skillFit(required: string[], studentSkills: string[]): SkillFit | null {
  const seen = new Set<string>();
  const req = required.filter((r) => { const k = normSkill(r); if (!k || seen.has(k)) return false; seen.add(k); return true; });
  if (!req.length) return null;
  const have = new Set(studentSkills.map(normSkill));
  const matched = req.filter((r) => have.has(normSkill(r)));
  const missing = req.filter((r) => !have.has(normSkill(r)));
  const percent = Math.round((matched.length / req.length) * 100);
  return { percent, level: percent >= 75 ? 'STRONG' : percent >= 40 ? 'PARTIAL' : 'LOW', matched, missing };
}
