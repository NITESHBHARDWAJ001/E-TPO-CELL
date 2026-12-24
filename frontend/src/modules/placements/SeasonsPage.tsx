/** Placement seasons: which graduating years a season covers, and closing it so the published figures stop moving. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LuCalendarRange, LuFileSpreadsheet, LuPencil, LuPlus, LuTrash2 } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import { Badge, Card } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, errorMessage, files } from '@/lib/api';
import { Can, useOrg } from '@/lib/org';
import { cn, formatDate } from '@/lib/utils';
import type { Season, SeasonList } from '@/types/placements';
import { RequirePerm } from '../organization/shared';

export function useSeasons(enabled = true) {
  const { orgId } = useOrg();
  return useQuery({ queryKey: ['org', orgId, 'seasons'], queryFn: () => api.get<SeasonList>(`/orgs/${orgId}/placements/seasons`), enabled });
}

export const downloadSeasonReport = (orgId: string, seasonId?: string) =>
  files.download(`/orgs/${orgId}/placements/report.xlsx${seasonId ? `?seasonId=${encodeURIComponent(seasonId)}` : ''}`, 'placement-report.xlsx').catch((e) => toast.error(errorMessage(e)));

export function SeasonsPage() {
  return <RequirePerm perm="placement.application.read"><Seasons /></RequirePerm>;
}

function Seasons() {
  const { orgId, path, can } = useOrg();
  const qc = useQueryClient();
  const q = useSeasons();
  const manage = can('placement.policy.manage');
  const [editing, setEditing] = useState<Season | 'new' | null>(null);
  const [ask, setAsk] = useState<{ s: Season; what: 'close' | 'reopen' | 'delete' } | null>(null);
  const refresh = () => ['seasons', 'placement-stats', 'at-risk', 'analytics'].forEach((k) => qc.invalidateQueries({ queryKey: ['org', orgId, k] }));
  const act = useMutation({
    mutationFn: ({ s, what }: { s: Season; what: string }) => (what === 'delete' ? api.delete(`/orgs/${orgId}/placements/seasons/${s.id}`) : api.post(`/orgs/${orgId}/placements/seasons/${s.id}/closed`, { closed: what === 'close' })),
    onSuccess: (_r, v) => { toast.success(v.what === 'delete' ? 'Season deleted' : v.what === 'close' ? 'Season closed. Its figures are saved.' : 'Season reopened'); setAsk(null); refresh(); },
    onError: (e) => { toast.error(errorMessage(e)); setAsk(null); },
  });
  return (
    <>
      <PageHeader title="Placement seasons" eyebrow={<Link to={path('/placements')} className="hover:underline">Placements</Link>} description="A season groups the students graduating together with the drives held for them. New drives join the current season." actions={manage && <Button onClick={() => setEditing('new')}><LuPlus /> New season</Button>} />
      {q.isLoading ? <Card><TableSkeleton rows={3} /></Card> : q.error || !q.data ? <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card> : !q.data.items.length ? (
        <Card><EmptyState icon={<LuCalendarRange />} title="No seasons yet" description="Without one, figures count every student currently enrolled, including juniors who aren’t sitting for placements." /></Card>
      ) : (
        <div className="space-y-3">
          {q.data.items.map((s) => (
            <Card key={s.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-semibold">{s.name}{s.isCurrent && <Badge tone="success">Current</Badge>}{s.closedAt && <Badge>Closed {formatDate(s.closedAt)}</Badge>}</div>
                <div className="mt-0.5 text-sm text-muted-foreground">Graduating {s.graduationYears.join(', ')} · {s.drives} drive{s.drives === 1 ? '' : 's'}{s.startsOn || s.endsOn ? ` · ${s.startsOn ? formatDate(s.startsOn) : '…'} to ${s.endsOn ? formatDate(s.endsOn) : '…'}` : ''}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Can perm="report.export"><Button size="sm" variant="outline" onClick={() => downloadSeasonReport(orgId, s.id)}><LuFileSpreadsheet /> Excel report</Button></Can>
                {manage && !s.closedAt && <Button size="sm" variant="outline" onClick={() => setEditing(s)}><LuPencil /> Edit</Button>}
                {manage && <Button size="sm" variant="outline" onClick={() => setAsk({ s, what: s.closedAt ? 'reopen' : 'close' })}>{s.closedAt ? 'Reopen' : 'Close season'}</Button>}
                {manage && !s.closedAt && <Button size="icon-sm" variant="ghost" aria-label={`Delete ${s.name}`} onClick={() => setAsk({ s, what: 'delete' })}><LuTrash2 /></Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && <SeasonDialog season={editing === 'new' ? null : editing} batchYears={q.data?.batchYears ?? []} onClose={() => setEditing(null)} onSaved={refresh} />}
      <ConfirmDialog
        open={Boolean(ask)} onOpenChange={(o) => !o && setAsk(null)}
        title={ask?.what === 'delete' ? `Delete ${ask.s.name}?` : ask?.what === 'close' ? `Close ${ask.s.name}?` : `Reopen ${ask?.s.name}?`}
        description={ask?.what === 'delete' ? 'Its drives are kept, without a season.' : ask?.what === 'close' ? 'Today’s figures are saved as the final ones, so later changes to student records don’t alter them. Every job offer needs an answer first.' : 'The figures go back to being counted live.'}
        confirmLabel={ask?.what === 'delete' ? 'Delete season' : ask?.what === 'close' ? 'Close season' : 'Reopen'} destructive={ask?.what === 'delete'} loading={act.isPending} onConfirm={() => ask && act.mutate(ask)}
      />
    </>
  );
}

function SeasonDialog({ season, batchYears, onClose, onSaved }: { season: Season | null; batchYears: number[]; onClose: () => void; onSaved: () => void }) {
  const { orgId } = useOrg();
  const [name, setName] = useState(season?.name ?? '');
  const [years, setYears] = useState<number[]>(season?.graduationYears ?? []);
  const [startsOn, setStartsOn] = useState(season?.startsOn?.slice(0, 10) ?? '');
  const [endsOn, setEndsOn] = useState(season?.endsOn?.slice(0, 10) ?? '');
  const [isCurrent, setCurrent] = useState(season?.isCurrent ?? true);
  const choices = [...new Set([...batchYears, ...years])].sort((a, b) => b - a);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), graduationYears: years, startsOn: startsOn || null, endsOn: endsOn || null, isCurrent };
      return season ? api.put(`/orgs/${orgId}/placements/seasons/${season.id}`, body) : api.post(`/orgs/${orgId}/placements/seasons`, body);
    },
    onSuccess: () => { toast.success('Season saved'); onSaved(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{season ? 'Edit season' : 'New season'}</DialogTitle><DialogDescription>Pick the graduating years this season is for.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-4">
          <Field label="Name" htmlFor="sn-name" required><Input id="sn-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Placements 2026-27" /></Field>
          <Field label="Graduating years" required hint={choices.length ? undefined : 'You have no batches yet. Add them in Academic structure, then come back.'}>
            <div className="flex flex-wrap gap-2">
              {choices.map((y) => <button key={y} type="button" aria-pressed={years.includes(y)} onClick={() => setYears(years.includes(y) ? years.filter((x) => x !== y) : [...years, y])} className={cn('min-h-9 cursor-pointer rounded-md border px-3 text-sm', years.includes(y) && 'border-primary bg-primary/10 font-medium text-primary')}>{y}</button>)}
            </div>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts" htmlFor="sn-from"><Input id="sn-from" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></Field>
            <Field label="Ends" htmlFor="sn-to"><Input id="sn-to" type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={isCurrent} onChange={(e) => setCurrent(e.target.checked)} /> This is the current season</label>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={name.trim().length < 3 || !years.length} onClick={() => save.mutate()}>Save season</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
