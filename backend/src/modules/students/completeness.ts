/**
 * Profile completeness — a pure, documented scoring rule (sums to 100).
 * Shown to students as a checklist, so every item must be actionable.
 */
export interface CompletenessInput {
  headline?: string | null;
  about?: string | null;
  phone?: string | null;
  linkedinUrl?: string | null;
  githubUrl?: string | null;
  portfolioUrl?: string | null;
  cgpa?: number | null;
  tenthPercent?: number | null;
  twelfthPercent?: number | null;
  diplomaPercent?: number | null;
  careerPreferences?: { roles?: string[]; locations?: string[] } | null;
  counts: {
    semesters: number;
    skills: number;
    projects: number;
    experiences: number;
    certifications: number;
    achievements: number;
    resumes: number;
  };
}

export interface CompletenessItem {
  key: string;
  label: string;
  weight: number;
  done: boolean;
}

export function profileCompleteness(p: CompletenessInput): { score: number; items: CompletenessItem[] } {
  const filled = (v: unknown) => typeof v === 'string' ? v.trim().length > 0 : v != null;
  const items: CompletenessItem[] = [
    { key: 'headline', label: 'Add a headline', weight: 5, done: filled(p.headline) },
    { key: 'about', label: 'Write an about section (60+ characters)', weight: 5, done: (p.about?.trim().length ?? 0) >= 60 },
    { key: 'contact', label: 'Add a phone number', weight: 5, done: filled(p.phone) },
    { key: 'links', label: 'Add LinkedIn, GitHub or a portfolio link', weight: 5, done: [p.linkedinUrl, p.githubUrl, p.portfolioUrl].some(filled) },
    { key: 'cgpa', label: 'Enter your CGPA', weight: 10, done: filled(p.cgpa) },
    { key: 'school', label: 'Enter 10th and 12th (or diploma) marks', weight: 5, done: filled(p.tenthPercent) && (filled(p.twelfthPercent) || filled(p.diplomaPercent)) },
    { key: 'semesters', label: 'Add semester results', weight: 5, done: p.counts.semesters > 0 },
    { key: 'skills', label: 'List at least 3 skills', weight: 15, done: p.counts.skills >= 3 },
    { key: 'projects', label: 'Add a project', weight: 15, done: p.counts.projects > 0 },
    { key: 'experience', label: 'Add an internship or experience', weight: 10, done: p.counts.experiences > 0 },
    { key: 'credentials', label: 'Add a certification or achievement', weight: 5, done: p.counts.certifications + p.counts.achievements > 0 },
    { key: 'resume', label: 'Upload a résumé', weight: 10, done: p.counts.resumes > 0 },
    { key: 'preferences', label: 'Set career preferences (roles or locations)', weight: 5, done: (p.careerPreferences?.roles?.length ?? 0) + (p.careerPreferences?.locations?.length ?? 0) > 0 },
  ];
  const score = items.reduce((s, i) => s + (i.done ? i.weight : 0), 0);
  return { score, items };
}
