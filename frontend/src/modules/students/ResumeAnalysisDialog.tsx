import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuCheck, LuCircleAlert, LuSparkles } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { api, errorMessage } from '@/lib/api';
import { humanize } from '@/lib/utils';
import { useAiStatus } from '../ai/AiDrafts';

interface Analysis {
  id: string; resumeVersion: number; score: number; truncated: boolean; createdAt: string; notice: string; summary: string; words: number; pages: number;
  checks: { key: string; label: string; passed: boolean; detail: string }[];
  skills: { name: string; category: string }[];
  dimensions: Record<'content' | 'structure' | 'impact' | 'clarity', { score: number; comment: string }>;
  strengths: string[]; improvements: { area: string; suggestion: string }[]; roleHints: string[];
}

/** AI + rule-based review of one résumé version. Skills are only added to the profile when the person ticks them. */
export function ResumeAnalysisDialog({ open, onOpenChange, base, resumeId, version, canEdit, onSkillsAdded }: { open: boolean; onOpenChange: (o: boolean) => void; base: string; resumeId: string; version: number; canEdit: boolean; onSkillsAdded: () => void }) {
  const status = useAiStatus();
  const key = ['resume-analysis', resumeId];
  const latest = useQuery({ queryKey: key, queryFn: () => api.get<{ analysis: Analysis | null }>(`${base}/resumes/${resumeId}/analysis`), enabled: open });
  const [fresh, setFresh] = useState<Analysis | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const analysis = fresh ?? latest.data?.analysis ?? null;
  useEffect(() => { setPicked(new Set(analysis?.skills.map((s) => s.name) ?? [])); }, [analysis?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = useMutation({
    mutationFn: () => api.post<Analysis>(`${base}/resumes/${resumeId}/analyze`),
    onSuccess: (a) => { setFresh(a); status.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const apply = useMutation({
    mutationFn: () => api.post<{ added: number; alreadyPresent: number }>(`${base}/resumes/${resumeId}/analysis/apply-skills`, { skills: analysis!.skills.filter((s) => picked.has(s.name)).map((s) => ({ name: s.name, category: s.category })) }),
    onSuccess: (r) => { toast.success(r.added ? `${r.added} skill${r.added === 1 ? '' : 's'} added to your profile` : 'Those skills were already on your profile'); onSkillsAdded(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const toggle = (n: string) => setPicked((s) => { const x = new Set(s); if (x.has(n)) x.delete(n); else x.add(n); return x; });
  const canRun = !!status.data?.configured && (status.data?.remainingToday ?? 0) >= 1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Résumé review · version {version}</DialogTitle>
          <DialogDescription>Rule-based checks plus AI feedback. Your résumé text is not stored, and contact details are removed before anything is sent to the AI.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5">
          {latest.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !analysis ? (
            <p className="text-sm text-muted-foreground">{status.data && !status.data.configured ? 'AI is not configured for this platform yet.' : 'No review yet for this version. Run one to see feedback and the skills it finds.'}</p>
          ) : (
            <>
              <div className="flex items-center gap-4">
                <div className="grid size-16 place-items-center rounded-full border-4 border-primary/30 text-xl font-semibold" aria-label={`Score ${Math.round(analysis.score)} out of 100`}>{Math.round(analysis.score)}</div>
                <p className="text-sm">{analysis.summary}</p>
              </div>
              <section>
                <h3 className="mb-2 text-sm font-semibold">Quality</h3>
                <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
                  {Object.entries(analysis.dimensions).map(([k, d]) => (
                    <li key={k} className="rounded-md border p-2 text-sm"><div className="flex justify-between font-medium"><span>{humanize(k)}</span><span>{d.score}/10</span></div><p className="text-[12.5px] text-muted-foreground">{d.comment}</p></li>
                  ))}
                </ul>
              </section>
              <section>
                <h3 className="mb-2 text-sm font-semibold">Checklist <span className="font-normal text-muted-foreground">· {analysis.words} words · {analysis.pages} page{analysis.pages === 1 ? '' : 's'}</span></h3>
                <ul className="space-y-1 text-sm">
                  {analysis.checks.map((c) => (
                    <li key={c.key} className="flex items-start gap-2">{c.passed ? <LuCheck className="mt-0.5 size-4 text-success" /> : <LuCircleAlert className="mt-0.5 size-4 text-warning" />}<span><span className="font-medium">{c.label}</span>{!c.passed && <span className="text-muted-foreground"> · {c.detail}</span>}</span></li>
                  ))}
                </ul>
              </section>
              <section>
                <h3 className="mb-2 text-sm font-semibold">What works</h3>
                <ul className="list-disc space-y-1 pl-5 text-sm">{analysis.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
              </section>
              <section>
                <h3 className="mb-2 text-sm font-semibold">What to improve</h3>
                <ul className="space-y-2 text-sm">{analysis.improvements.map((s, i) => <li key={i}><span className="font-medium">{s.area}.</span> {s.suggestion}</li>)}</ul>
              </section>
              {analysis.roleHints.length > 0 && <section><h3 className="mb-2 text-sm font-semibold">Roles this résumé supports</h3><div className="flex flex-wrap gap-1.5">{analysis.roleHints.map((r) => <Badge key={r} tone="teal">{r}</Badge>)}</div></section>}
              <section>
                <h3 className="mb-1 text-sm font-semibold">Skills found in your résumé</h3>
                {analysis.skills.length === 0 ? <p className="text-sm text-muted-foreground">No clearly written skills were found.</p> : (
                  <>
                    <p className="mb-2 text-[12.5px] text-muted-foreground">Only skills written in your résumé are listed. {canEdit ? 'Tick the ones to add to your profile; skills already there are skipped.' : ''}</p>
                    <ul className="flex flex-wrap gap-2">
                      {analysis.skills.map((s) => (
                        <li key={s.name}><label className="flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm">{canEdit && <input type="checkbox" checked={picked.has(s.name)} onChange={() => toggle(s.name)} />}{s.name}<span className="text-[11px] text-muted-foreground">{humanize(s.category)}</span></label></li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
              <p className="text-[12px] text-muted-foreground">{analysis.notice}</p>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          {canEdit && analysis && analysis.skills.length > 0 && <Button variant="outline" loading={apply.isPending} disabled={!picked.size} onClick={() => apply.mutate()}>Add selected skills</Button>}
          {canEdit && <Button loading={run.isPending} disabled={!canRun} onClick={() => run.mutate()}><LuSparkles /> {analysis ? 'Run again' : 'Review with AI'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
