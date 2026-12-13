import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuPlus, LuSparkles } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog, Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { Can, useOrg } from '@/lib/org';
import { useAiStatus } from '../ai/AiDrafts';
import { RequirePerm } from '../organization/shared';

interface Discovery {
  leads: { key: string; name: string; score: number; signals: { kind: 'ALUMNI' | 'STUDENT_EXPERIENCE'; count: number }[]; reasons: string[] }[];
  reengage: { companyId: string; name: string; quietDays: number; reasons: string[] }[];
  demand: { students: number; roles: { name: string; students: number }[]; locations: { name: string; students: number }[]; skills: { name: string; students: number }[] };
  notice: string;
}
interface Idea { name: string; why: string; industry?: string }
type Source = 'ALUMNI' | 'STUDENT_EXPERIENCE' | 'AI_IDEA';

export function DiscoveryPage() {
  return <RequirePerm perm="company.discovery.run"><Inner /></RequirePerm>;
}

function Inner() {
  const { orgId, path } = useOrg();
  const qc = useQueryClient();
  const status = useAiStatus();
  const q = useQuery({ queryKey: ['org', orgId, 'discovery'], queryFn: () => api.get<Discovery>(`/orgs/${orgId}/discovery`) });
  const [tab, setTab] = useState<'leads' | 'reengage' | 'ideas'>('leads');
  const [focus, setFocus] = useState('');
  const [ideas, setIdeas] = useState<{ ideas: Idea[]; notice: string; dropped: number } | null>(null);
  const [confirm, setConfirm] = useState<{ name: string; evidence: string; source: Source; message: string } | null>(null);

  const gen = useMutation({
    mutationFn: () => api.post<{ ideas: Idea[]; notice: string; dropped: number }>(`/orgs/${orgId}/discovery/ideas`, { focus: focus.trim() || undefined, count: 6 }),
    onSuccess: (r) => { setIdeas(r); status.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const add = useMutation({
    mutationFn: (v: { name: string; evidence: string; source: Source; confirmDuplicate?: boolean }) => api.post<{ id: string }>(`/orgs/${orgId}/discovery/add`, v),
    onSuccess: (_r, v) => { toast.success(`${v.name} added to your companies`); setConfirm(null); setIdeas((s) => s && { ...s, ideas: s.ideas.filter((i) => i.name !== v.name) }); qc.invalidateQueries({ queryKey: ['org', orgId, 'discovery'] }); qc.invalidateQueries({ queryKey: ['org', orgId, 'companies'] }); },
    onError: (e, v) => {
      if (e instanceof ApiError && e.status === 409) setConfirm({ name: v.name, evidence: v.evidence, source: v.source, message: e.message });
      else toast.error(errorMessage(e));
    },
  });
  const addBtn = (name: string, evidence: string, source: Source) => (
    <Can perm="company.create"><Button size="sm" variant="outline" loading={add.isPending && add.variables?.name === name} onClick={() => add.mutate({ name, evidence, source })}><LuPlus /> Add to companies</Button></Can>
  );
  const d = q.data;
  const canIdeas = !!status.data?.configured && (status.data?.remainingToday ?? 0) >= 1;

  return (
    <>
      <PageHeader eyebrow={<Link to={path('/companies')} className="hover:underline">Companies</Link>} title="Discover companies" description="Employers worth approaching, each with the evidence behind it." />
      {q.isLoading ? <Card><TableSkeleton rows={4} /></Card> : q.error || !d ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : (
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>What your students are looking for</CardTitle><CardDescription>{d.notice}</CardDescription></CardHeader>
            <CardContent className="pt-0">
              {d.demand.roles.length + d.demand.locations.length + d.demand.skills.length === 0 ? (
                <p className="text-sm text-muted-foreground">Not enough students share preferences yet. Groups smaller than 3 are hidden so no individual can be identified.</p>
              ) : (
                <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-3">
                  {([['Preferred roles', d.demand.roles], ['Preferred locations', d.demand.locations], ['Skills on profiles', d.demand.skills]] as const).map(([label, rows]) => (
                    <div key={label}><div className="mb-1 text-sm font-medium">{label}</div><div className="flex flex-wrap gap-1.5">{rows.length ? rows.map((r) => <Badge key={r.name} tone="teal">{r.name} · {r.students}</Badge>) : <span className="text-xs text-muted-foreground">None shared by 3 or more students</span>}</div></div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
            <TabsList><TabsTrigger value="leads">New leads ({d.leads.length})</TabsTrigger><TabsTrigger value="reengage">Re-engage ({d.reengage.length})</TabsTrigger><TabsTrigger value="ideas">AI ideas</TabsTrigger></TabsList>
          </Tabs>

          {tab === 'leads' && (!d.leads.length ? <Card><EmptyState icon={<LuSparkles />} title="No new leads yet" description="Leads appear when alumni (who chose to be listed) or students record employers that are not in your companies yet." /></Card> : (
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2">
              {d.leads.map((l) => (
                <li key={l.key}><Card className="h-full p-4">
                  <div className="flex items-start justify-between gap-2"><div className="font-semibold">{l.name}</div>{addBtn(l.name, l.reasons[0] ?? 'Discovered from your data', l.signals[0]?.kind ?? 'ALUMNI')}</div>
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">{l.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                </Card></li>
              ))}
            </ul>
          ))}

          {tab === 'reengage' && (!d.reengage.length ? <Card><EmptyState icon={<LuSparkles />} title="Nobody has gone quiet" description="Companies that hired before and have had no drive or activity for a while show up here." /></Card> : (
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2">
              {d.reengage.map((c) => (
                <li key={c.companyId}><Card className="h-full p-4">
                  <div className="flex items-start justify-between gap-2"><div className="font-semibold">{c.name}</div><Button size="sm" variant="outline" asChild><Link to={path(`/companies/${c.companyId}`)}>Open</Link></Button></div>
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">{c.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                </Card></li>
              ))}
            </ul>
          ))}

          {tab === 'ideas' && (
            <Card>
              <CardHeader><CardTitle>AI ideas</CardTitle><CardDescription>Suggestions from the AI’s general knowledge, based only on the anonymous demand summary above. They are unverified: check each company is real and hiring before you add it.</CardDescription></CardHeader>
              <CardContent className="space-y-4 pt-0">
                {!status.data?.configured ? <p className="text-sm text-muted-foreground">AI is not configured for this platform.</p> : (
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Focus (optional)" className="min-w-64 flex-1"><Input value={focus} onChange={(e) => setFocus(e.target.value)} maxLength={200} placeholder="e.g. data roles in Pune" /></Field>
                    <Button loading={gen.isPending} disabled={!canIdeas} onClick={() => gen.mutate()}><LuSparkles /> Suggest companies</Button>
                  </div>
                )}
                {ideas && (
                  <>
                    {!ideas.ideas.length ? <p className="text-sm text-muted-foreground">No new suggestions (companies already in your list are skipped).</p> : (
                      <ul className="space-y-2">
                        {ideas.ideas.map((i) => (
                          <li key={i.name} className="flex flex-wrap items-start justify-between gap-2 rounded-md border p-3">
                            <div className="min-w-0 flex-1"><div className="flex items-center gap-2 font-medium">{i.name}<Badge tone="warning">Unverified</Badge>{i.industry && <span className="text-xs font-normal text-muted-foreground">{i.industry}</span>}</div><p className="text-sm text-muted-foreground">{i.why}</p></div>
                            {addBtn(i.name, i.why, 'AI_IDEA')}
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-[12px] text-muted-foreground">{ideas.notice}</p>
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
      <ConfirmDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} title="Possible duplicate" description={`${confirm?.message ?? ''} Add it anyway as a separate company?`} confirmLabel="Add anyway" loading={add.isPending} onConfirm={() => confirm && add.mutate({ name: confirm.name, evidence: confirm.evidence, source: confirm.source, confirmDuplicate: true })} />
    </>
  );
}
