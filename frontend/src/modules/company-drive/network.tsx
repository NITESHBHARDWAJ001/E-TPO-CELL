/** Company side across colleges: one campaign, each college still reviewing and publishing its own part. */
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Input, Select } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { EmptyState, ErrorState, PageHeader, StatCard, TableSkeleton } from '@/components/shared';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime, humanize } from '@/lib/utils';
import type { DriveStatus } from '@/types/placements';
import { DriveStatusBadge } from '../placements/common';

interface NetworkDrive {
  id: string;
  title: string;
  status: DriveStatus;
  recruiterId: string;
  organizationName: string;
  granted: boolean;
  candidates: number;
  selected: number;
  stages: { id: string; name: string; undecided: number; test: { status: string; opensAt: string; taken: number } | null }[];
}
interface Network {
  colleges: { recruiterId: string; organizationName: string; companyName: string }[];
  groups: { id: string; title: string; drives: NetworkDrive[] }[];
  others: NetworkDrive[];
}

const KEY = ['recruiter', 'company-network'];

export function useCompanyNetwork(enabled = true) {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<Network>('/company-network'), retry: false, enabled });
}

/** On the "propose a drive" form: the other colleges to send the same proposal to. */
export function ExtraColleges({ rid, chosen, onChange }: { rid: string; chosen: string[]; onChange: (ids: string[]) => void }) {
  const q = useCompanyNetwork();
  const here = q.data?.colleges.find((c) => c.recruiterId === rid);
  const others = here ? q.data!.colleges.filter((c) => c.recruiterId !== rid && c.companyName.toLowerCase() === here.companyName.toLowerCase()) : [];
  if (!others.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle>Other colleges</CardTitle><CardDescription>Send this same proposal to them too. Each college reviews, edits and publishes its own copy, and sees only its own students.</CardDescription></CardHeader>
      <CardContent className="space-y-2 pt-0">
        {others.map((c) => (
          <label key={c.recruiterId} className="flex items-center gap-2 text-sm">
            <Checkbox checked={chosen.includes(c.recruiterId)} onCheckedChange={(v) => onChange(v === true ? [...chosen, c.recruiterId] : chosen.filter((x) => x !== c.recruiterId))} />
            {c.organizationName}
          </label>
        ))}
      </CardContent>
    </Card>
  );
}

function useNetworkAction<T>(run: (v: T) => Promise<unknown>, done?: (result: unknown) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (r) => done?.(r),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function CompanyNetworkPage() {
  const q = useCompanyNetwork();
  const header = <PageHeader eyebrow={<Link to="/app/recruiter" className="hover:underline">Recruiter portal</Link>} title="All colleges" description="Your drives at every college, side by side. Candidates stay inside their own college." />;
  if (q.isLoading) return <>{header}<TableSkeleton rows={4} cols={4} /></>;
  if (q.error || !q.data) return <>{header}<ErrorState error={q.error} onRetry={q.refetch} /></>;
  const { colleges, groups, others } = q.data;
  const all = [...groups.flatMap((g) => g.drives), ...others];
  return (
    <>
      {header}
      <div className="mb-5 grid gap-3 sm:grid-cols-4">
        <StatCard label="Colleges" value={colleges.length} />
        <StatCard label="Running drives" value={all.filter((d) => ['PUBLISHED', 'CLOSED'].includes(d.status)).length} />
        <StatCard label="Shared candidates" value={all.reduce((n, d) => n + d.candidates, 0)} />
        <StatCard label="Selected" value={all.reduce((n, d) => n + d.selected, 0)} />
      </div>
      <div className="space-y-5">
        {groups.filter((g) => g.drives.length).map((g) => <Group key={g.id} group={g} />)}
        {!all.length && <Card><EmptyState title="No drives yet" description="Propose a drive and choose more than one college." /></Card>}
        {others.length > 0 && <Others drives={others} groups={groups} />}
      </div>
    </>
  );
}

const drivePath = (d: NetworkDrive) => `/app/recruiter/${d.recruiterId}/drives/${d.id}`;

function Group({ group }: { group: Network['groups'][number] }) {
  const [replace, setReplace] = useState(false);
  const remove = useNetworkAction((driveId: string) => api.delete(`/company-network/groups/${group.id}/drives/${driveId}`));
  const copy = useNetworkAction(
    (v: { driveId: string; stageId: string }) => api.post(`/company-network/groups/${group.id}/copy-test`, { ...v, replace }),
    (r) => {
      const { results } = r as { results: { organizationName: string; copied: boolean; reason?: string }[] };
      if (!results.length) toast.info('There are no other colleges in this group');
      for (const x of results) {
        if (x.copied) toast.success(`Copied to ${x.organizationName}. Open it there and send it for approval.`);
        else toast.error(`${x.organizationName}: ${x.reason}`);
      }
    },
  );
  const tests = group.drives.flatMap((d) => d.stages.filter((s) => s.test && d.granted).map((s) => ({ d, s })));
  return (
    <Card>
      <CardHeader><CardTitle>{group.title}</CardTitle><CardDescription>{group.drives.length} college{group.drives.length === 1 ? '' : 's'} · {group.drives.reduce((n, d) => n + d.candidates, 0)} shared · {group.drives.reduce((n, d) => n + d.selected, 0)} selected</CardDescription></CardHeader>
      <CardContent className="space-y-4 pt-0">
        <Table>
          <THead><TR><TH>College</TH><TH>Status</TH><TH>Shared</TH><TH>Selected</TH><TH>Rounds</TH><TH><span className="sr-only">Actions</span></TH></TR></THead>
          <TBody>
            {group.drives.map((d) => (
              <TR key={d.id}>
                <TD className="font-medium"><Link to={drivePath(d)} className="hover:underline">{d.organizationName}</Link><div className="text-xs text-muted-foreground">{d.title}</div></TD>
                <TD><DriveStatusBadge status={d.status} />{!d.granted && <div className="text-xs text-muted-foreground">No access to run it yet</div>}</TD>
                <TD>{d.candidates}</TD>
                <TD>{d.selected}</TD>
                <TD className="text-xs">
                  {d.stages.map((s) => <div key={s.id}>{s.name}{s.undecided ? ` · ${s.undecided} to mark` : ''}{s.test ? ` · test ${humanize(s.test.status).toLowerCase()}, ${s.test.taken} taken` : ''}</div>)}
                </TD>
                <TD className="text-right"><Button size="sm" variant="ghost" onClick={() => remove.mutate(d.id)} aria-label={`Remove ${d.organizationName} from ${group.title}`}>Ungroup</Button></TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {group.drives.length > 1 && tests.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">Same test at every college</h3>
            <p className="text-xs text-muted-foreground">Copies the questions and settings to the round with the same name. Each college approves its own copy. Keep the same time window everywhere, or answers can travel between colleges.</p>
            {tests.map(({ d, s }) => (
              <div key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span>{s.name} at {d.organizationName} <Badge tone="neutral">{humanize(s.test!.status)}</Badge> <span className="text-xs text-muted-foreground">opens {formatDateTime(s.test!.opensAt)}</span></span>
                <Button size="sm" variant="outline" loading={copy.isPending && copy.variables?.stageId === s.id} onClick={() => copy.mutate({ driveId: d.id, stageId: s.id })}>Copy to the others</Button>
              </div>
            ))}
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={replace} onCheckedChange={(v) => setReplace(v === true)} /> Replace tests already there (they need approval again)</label>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Others({ drives, groups }: { drives: NetworkDrive[]; groups: Network['groups'] }) {
  return (
    <Card>
      <CardHeader><CardTitle>Not grouped</CardTitle><CardDescription>Group drives that are the same hiring campaign, including ones a college created itself.</CardDescription></CardHeader>
      <CardContent className="space-y-3 pt-0">
        {drives.map((d) => <Other key={d.id} d={d} groups={groups} />)}
      </CardContent>
    </Card>
  );
}

function Other({ d, groups }: { d: NetworkDrive; groups: Network['groups'] }) {
  const [target, setTarget] = useState('');
  const [title, setTitle] = useState(d.title);
  const add = useNetworkAction(() => {
    const member = { recruiterId: d.recruiterId, driveId: d.id };
    return target ? api.post(`/company-network/groups/${target}/drives`, member) : api.post('/company-network/groups', { ...member, title });
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    add.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2 border-b pb-3 text-sm last:border-0">
      <span className="min-w-60 flex-1"><Link to={drivePath(d)} className="font-medium hover:underline">{d.title}</Link> <span className="text-muted-foreground">· {d.organizationName}</span></span>
      <Select aria-label={`Group for ${d.title} at ${d.organizationName}`} className="w-52" value={target} onChange={(e) => setTarget(e.target.value)}>
        <option value="">New group</option>
        {groups.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
      </Select>
      {!target && <Input aria-label={`New group name for ${d.organizationName}`} className="w-52" required minLength={2} value={title} onChange={(e) => setTitle(e.target.value)} />}
      <Button type="submit" size="sm" variant="outline" loading={add.isPending}>{target ? 'Add to group' : 'Create group'}</Button>
    </form>
  );
}
