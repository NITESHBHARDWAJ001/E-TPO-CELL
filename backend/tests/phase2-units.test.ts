import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/modules/students/import.service.js';
import { profileCompleteness } from '../src/modules/students/completeness.js';
import { safeFileName, sniffMime } from '../src/services/storage/index.js';

const zero = { semesters: 0, skills: 0, projects: 0, experiences: 0, certifications: 0, achievements: 0, resumes: 0 };

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, CRLF, BOM and blank lines', () => {
    const rows = parseCsv('﻿email,name\r\n"a@x.test","Doe, ""JD"" Jane"\r\n\r\nb@x.test,Bob\n');
    expect(rows).toEqual([
      ['email', 'name'],
      ['a@x.test', 'Doe, "JD" Jane'],
      ['b@x.test', 'Bob'],
    ]);
  });
  it('rejects an unclosed quote', () => {
    expect(() => parseCsv('email\n"a@x.test')).toThrow(/unclosed quote/);
  });
});

describe('profileCompleteness', () => {
  it('weights sum to 100 and an empty profile scores 0', () => {
    const r = profileCompleteness({ counts: zero });
    expect(r.score).toBe(0);
    expect(r.items.reduce((s, i) => s + i.weight, 0)).toBe(100);
  });
  it('a full profile scores 100', () => {
    const r = profileCompleteness({
      headline: 'h', about: 'a'.repeat(60), phone: '1', githubUrl: 'https://g', cgpa: 8, tenthPercent: 90, diplomaPercent: 80,
      careerPreferences: { roles: ['SDE'] },
      counts: { semesters: 1, skills: 3, projects: 1, experiences: 1, certifications: 0, achievements: 1, resumes: 1 },
    });
    expect(r.score).toBe(100);
  });
  it('needs three skills and a 60-character about', () => {
    const r = profileCompleteness({ about: 'short', counts: { ...zero, skills: 2 } });
    expect(r.items.find((i) => i.key === 'skills')!.done).toBe(false);
    expect(r.items.find((i) => i.key === 'about')!.done).toBe(false);
  });
});

describe('file safety', () => {
  it('sniffs real PDF content only', () => {
    expect(sniffMime(Buffer.from('%PDF-1.7 ...'))).toBe('application/pdf');
    expect(sniffMime(Buffer.from('<script>'))).toBeNull();
  });
  it('sanitises file names', () => {
    const traversal = safeFileName('../../etc/passwd', 'x');
    expect(traversal).not.toMatch(/[\\/]/);
    expect(traversal.startsWith('.')).toBe(false);
    expect(safeFileName('..', 'fallback.pdf')).toBe('fallback.pdf');
    expect(safeFileName('My Résumé (v2).pdf', 'x')).toBe('My Résumé (v2).pdf');
  });
});
