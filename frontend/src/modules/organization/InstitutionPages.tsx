import { useEffect, useState } from 'react';
import { AddonSettingCard } from '../company-drive/OfficePanels';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { LuBuilding2, LuCalendarRange, LuLayers, LuPencil, LuPlus, LuStar, LuTrash2, LuX } from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Table, TBody, TD, TH, THead, TR } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { formatDate } from '@/lib/utils';
import type { AcademicSession, Batch, Department } from '@/types/api';
import { RequirePerm, useBatches, useDepartments } from './shared';
import { AuditLogTable } from '@/modules/super-admin/PlatformPages';

// ───────────────────────── Academic structure ─────────────────────────
export function AcademicsPage() {
  return (
    <RequirePerm perm={['academics.read', 'academics.manage']}>
      <PageHeader title="Academic structure" description="Departments, batches and academic sessions. Role scopes and membership requests reference these." />
      <Tabs defaultValue="departments">
        <TabsList className="mb-5">
          <TabsTrigger value="departments"><LuBuilding2 /> Departments</TabsTrigger>
          <TabsTrigger value="batches"><LuLayers /> Batches</TabsTrigger>
          <TabsTrigger value="sessions"><LuCalendarRange /> Academic sessions</TabsTrigger>
        </TabsList>
        <TabsContent value="departments"><Departments /></TabsContent>
        <TabsContent value="batches"><Batches /></TabsContent>
        <TabsContent value="sessions"><Sessions /></TabsContent>
      </Tabs>
    </RequirePerm>
  );
}

const deptSchema = z.object({
  code: z.string().trim().toUpperCase().min(2, 'At least 2 characters').max(12).regex(/^[A-Z0-9&-]+$/, 'Letters, numbers, & or -'),
  name: z.string().trim().min(2, 'Enter the department name'),
  description: z.string().trim().max(1000).optional(),
});

function Departments() {
  const { orgId, can } = useOrg();
  const qc = useQueryClient();
  const q = useDepartments();
  const [edit, setEdit] = useState<Department | 'new' | null>(null);
  const [del, setDel] = useState<Department | null>(null);
  const manage = can('academics.manage');
  const form = useForm<z.infer<typeof deptSchema>>({ resolver: zodResolver(deptSchema) });
  useEffect(() => {
    if (edit) form.reset(edit === 'new' ? { code: '', name: '', description: '' } : { code: edit.code, name: edit.name, description: edit.description ?? '' });
  }, [edit, form]);
  const invalidate = () => qc.invalidateQueries({ queryKey: ['org', orgId] });
  const save = useMutation({
    mutationFn: (v: z.infer<typeof deptSchema>) => (edit === 'new' ? api.post(`/orgs/${orgId}/departments`, v) : api.patch(`/orgs/${orgId}/departments/${(edit as Department).id}`, v)),
    onSuccess: () => { toast.success('Department saved'); setEdit(null); invalidate(); },
    onError: (e) => (e instanceof ApiError && e.status === 409 ? form.setError('code', { message: 'This code is already used' }) : toast.error(errorMessage(e))),
  });
  const toggleActive = useMutation({
    mutationFn: (d: Department) => api.patch(`/orgs/${orgId}/departments/${d.id}`, { isActive: !d.isActive }),
    onSuccess: invalidate,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/departments/${id}`),
    onSuccess: () => { toast.success('Department deleted'); setDel(null); invalidate(); },
    onError: (e) => { toast.error(errorMessage(e)); setDel(null); },
  });

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div><CardTitle>Departments</CardTitle><CardDescription>Used for department-scoped roles, analytics and student records.</CardDescription></div>
        {manage && <Button size="sm" onClick={() => setEdit('new')}><LuPlus /> Add department</Button>}
      </CardHeader>
      {q.isLoading ? <TableSkeleton /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.length ? (
        <EmptyState icon={<LuBuilding2 />} title="No departments yet" description="Add departments such as CSE, ECE or MECH." action={manage && <Button onClick={() => setEdit('new')}>Add the first department</Button>} />
      ) : (
        <Table>
          <THead><TR><TH>Code</TH><TH>Name</TH><TH className="text-right">Active members</TH><TH className="text-right">Batches</TH><TH>Status</TH>{manage && <TH className="w-32" />}</TR></THead>
          <TBody>
            {q.data.map((d) => (
              <TR key={d.id}>
                <TD className="font-semibold">{d.code}</TD>
                <TD>{d.name}</TD>
                <TD className="text-right tabular">{d.activeMembers}</TD>
                <TD className="text-right tabular">{d.batches}</TD>
                <TD><Badge tone={d.isActive ? 'success' : 'neutral'}>{d.isActive ? 'Active' : 'Inactive'}</Badge></TD>
                {manage && (
                  <TD className="text-right">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${d.code}`} onClick={() => setEdit(d)}><LuPencil /></Button>
                    <Button size="sm" variant="ghost" onClick={() => toggleActive.mutate(d)}>{d.isActive ? 'Deactivate' : 'Activate'}</Button>
                    <Button size="icon-sm" variant="ghost" aria-label={`Delete ${d.code}`} onClick={() => setDel(d)}><LuTrash2 /></Button>
                  </TD>
                )}
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent size="sm">
          <form onSubmit={form.handleSubmit((v) => save.mutate(v))} noValidate>
            <DialogHeader><DialogTitle>{edit === 'new' ? 'Add department' : 'Edit department'}</DialogTitle></DialogHeader>
            <DialogBody className="space-y-4">
              <Field label="Code" htmlFor="dcode" error={form.formState.errors.code?.message} required><Input id="dcode" placeholder="CSE" {...form.register('code')} /></Field>
              <Field label="Name" htmlFor="dname" error={form.formState.errors.name?.message} required><Input id="dname" placeholder="Computer Science & Engineering" {...form.register('name')} /></Field>
              <Field label="Description" htmlFor="ddesc"><Textarea id="ddesc" rows={3} {...form.register('description')} /></Field>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
              <Button type="submit" loading={save.isPending}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!del} onOpenChange={(o) => !o && setDel(null)} title={`Delete ${del?.code}?`} description="Only empty departments with no scoped roles can be deleted. Otherwise, deactivate it." destructive confirmLabel="Delete" loading={remove.isPending} onConfirm={() => del && remove.mutate(del.id)} />
    </Card>
  );
}

const batchSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter a batch name'),
    programme: z.string().trim().min(2, 'Enter the programme'),
    departmentId: z.string().optional(),
    startYear: z.coerce.number().int().min(1990, 'Invalid year').max(2100),
    graduationYear: z.coerce.number().int().min(1990, 'Invalid year').max(2110),
  })
  .refine((b) => b.graduationYear > b.startYear, { message: 'Must be after the start year', path: ['graduationYear'] });
type BatchForm = z.infer<typeof batchSchema>;

function Batches() {
  const { orgId, can } = useOrg();
  const qc = useQueryClient();
  const q = useBatches();
  const depts = useDepartments();
  const [edit, setEdit] = useState<Batch | 'new' | null>(null);
  const [del, setDel] = useState<Batch | null>(null);
  const manage = can('academics.manage');
  const year = new Date().getFullYear();
  const form = useForm<BatchForm>({ resolver: zodResolver(batchSchema) });
  useEffect(() => {
    if (edit)
      form.reset(
        edit === 'new'
          ? { name: '', programme: 'B.Tech', departmentId: '', startYear: year, graduationYear: year + 4 }
          : { name: edit.name, programme: edit.programme, departmentId: edit.departmentId ?? '', startYear: edit.startYear, graduationYear: edit.graduationYear },
      );
  }, [edit, form, year]);
  const invalidate = () => qc.invalidateQueries({ queryKey: ['org', orgId] });
  const save = useMutation({
    mutationFn: (v: BatchForm) => {
      const body = { ...v, departmentId: v.departmentId || null };
      return edit === 'new' ? api.post(`/orgs/${orgId}/batches`, body) : api.patch(`/orgs/${orgId}/batches/${(edit as Batch).id}`, body);
    },
    onSuccess: () => { toast.success('Batch saved'); setEdit(null); invalidate(); },
    onError: (e) => (e instanceof ApiError && e.status === 409 ? form.setError('name', { message: 'A batch with this name exists' }) : toast.error(errorMessage(e))),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/batches/${id}`),
    onSuccess: () => { toast.success('Batch deleted'); setDel(null); invalidate(); },
    onError: (e) => { toast.error(errorMessage(e)); setDel(null); },
  });
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div><CardTitle>Batches</CardTitle><CardDescription>Cohorts by programme and graduation year.</CardDescription></div>
        {manage && <Button size="sm" onClick={() => setEdit('new')}><LuPlus /> Add batch</Button>}
      </CardHeader>
      {q.isLoading ? <TableSkeleton /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.length ? (
        <EmptyState icon={<LuLayers />} title="No batches yet" description="Create batches like “CSE 2022–2026”." action={manage && <Button onClick={() => setEdit('new')}>Add the first batch</Button>} />
      ) : (
        <Table>
          <THead><TR><TH>Batch</TH><TH>Programme</TH><TH>Department</TH><TH>Years</TH><TH className="text-right">Active members</TH>{manage && <TH className="w-24" />}</TR></THead>
          <TBody>
            {q.data.map((b) => (
              <TR key={b.id}>
                <TD className="font-medium">{b.name}{!b.isActive && <Badge className="ml-2">Inactive</Badge>}</TD>
                <TD className="text-muted-foreground">{b.programme}</TD>
                <TD className="text-muted-foreground">{b.department?.code ?? 'All'}</TD>
                <TD className="tabular text-muted-foreground">{b.startYear}–{b.graduationYear}</TD>
                <TD className="text-right tabular">{b.activeMembers}</TD>
                {manage && (
                  <TD className="text-right">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${b.name}`} onClick={() => setEdit(b)}><LuPencil /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label={`Delete ${b.name}`} onClick={() => setDel(b)}><LuTrash2 /></Button>
                  </TD>
                )}
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent size="sm">
          <form onSubmit={form.handleSubmit((v) => save.mutate(v))} noValidate>
            <DialogHeader><DialogTitle>{edit === 'new' ? 'Add batch' : 'Edit batch'}</DialogTitle></DialogHeader>
            <DialogBody className="space-y-4">
              <Field label="Batch name" htmlFor="bname" error={form.formState.errors.name?.message} required><Input id="bname" placeholder="CSE 2022–2026" {...form.register('name')} /></Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Programme" htmlFor="bprog" error={form.formState.errors.programme?.message}><Input id="bprog" {...form.register('programme')} /></Field>
                <Field label="Department" htmlFor="bdept">
                  <Select id="bdept" {...form.register('departmentId')}><option value="">All / none</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}</Select>
                </Field>
                <Field label="Start year" htmlFor="bstart" error={form.formState.errors.startYear?.message}><Input id="bstart" inputMode="numeric" {...form.register('startYear')} /></Field>
                <Field label="Graduation year" htmlFor="bgrad" error={form.formState.errors.graduationYear?.message}><Input id="bgrad" inputMode="numeric" {...form.register('graduationYear')} /></Field>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
              <Button type="submit" loading={save.isPending}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!del} onOpenChange={(o) => !o && setDel(null)} title={`Delete ${del?.name}?`} description="Only batches without members or scoped roles can be deleted." destructive confirmLabel="Delete" loading={remove.isPending} onConfirm={() => del && remove.mutate(del.id)} />
    </Card>
  );
}

function Sessions() {
  const { orgId, can } = useOrg();
  const qc = useQueryClient();
  const manage = can('academics.manage');
  const q = useQuery({ queryKey: ['org', orgId, 'sessions'], queryFn: () => api.get<{ items: AcademicSession[] }>(`/orgs/${orgId}/academic-sessions`).then((r) => r.items) });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', startDate: '', endDate: '', isCurrent: false });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['org', orgId, 'sessions'] });
  const create = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/academic-sessions`, form),
    onSuccess: () => { toast.success('Session added'); setOpen(false); setForm({ name: '', startDate: '', endDate: '', isCurrent: false }); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const setCurrent = useMutation({ mutationFn: (id: string) => api.post(`/orgs/${orgId}/academic-sessions/${id}/current`), onSuccess: invalidate, onError: (e) => toast.error(errorMessage(e)) });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/orgs/${orgId}/academic-sessions/${id}`), onSuccess: invalidate, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div><CardTitle>Academic sessions</CardTitle><CardDescription>The current session is the default for reports and placement seasons.</CardDescription></div>
        {manage && <Button size="sm" onClick={() => setOpen(true)}><LuPlus /> Add session</Button>}
      </CardHeader>
      {q.isLoading ? <TableSkeleton /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.length ? (
        <EmptyState icon={<LuCalendarRange />} title="No academic sessions" description="Add the current academic year, e.g. 2026–27." />
      ) : (
        <Table>
          <THead><TR><TH>Session</TH><TH>Starts</TH><TH>Ends</TH><TH /></TR></THead>
          <TBody>
            {q.data.map((s) => (
              <TR key={s.id}>
                <TD className="font-medium">{s.name} {s.isCurrent && <Badge tone="teal" className="ml-1">Current</Badge>}</TD>
                <TD className="text-muted-foreground">{formatDate(s.startDate)}</TD>
                <TD className="text-muted-foreground">{formatDate(s.endDate)}</TD>
                <TD className="text-right">
                  {manage && !s.isCurrent && <Button size="sm" variant="ghost" onClick={() => setCurrent.mutate(s.id)}><LuStar /> Make current</Button>}
                  {manage && <Button size="icon-sm" variant="ghost" aria-label={`Delete ${s.name}`} onClick={() => remove.mutate(s.id)}><LuTrash2 /></Button>}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          <DialogHeader><DialogTitle>Add academic session</DialogTitle></DialogHeader>
          <DialogBody className="space-y-4">
            <Field label="Name" htmlFor="sname"><Input id="sname" placeholder="2026–27" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Start date" htmlFor="sstart"><Input id="sstart" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></Field>
              <Field label="End date" htmlFor="send"><Input id="send" type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={form.isCurrent} onCheckedChange={(v) => setForm({ ...form, isCurrent: v === true })} /> Set as current session</label>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={form.name.length < 4 || !form.startDate || !form.endDate} loading={create.isPending} onClick={() => create.mutate()}>Add session</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// ───────────────────────── Organization settings ─────────────────────────
interface OrgSettings {
  id: string; name: string; shortName: string | null; website: string | null; contactEmail: string; contactPhone: string | null;
  addressLine: string | null; city: string | null; state: string | null; postalCode: string | null; affiliation: string | null; accreditation: string | null;
  settings: { timeZone?: string; verification: { allowedEmailDomains: string[]; autoApproveVerifiedDomainStudents: boolean; requireStudentId: boolean; allowStaffJoinRequests: boolean } };
}

export function SettingsPage() {
  return (
    <RequirePerm perm={['organization.settings.read', 'organization.settings.manage']}>
      <Settings />
    </RequirePerm>
  );
}

function Settings() {
  const { orgId, can } = useOrg();
  const qc = useQueryClient();
  const editable = can('organization.settings.manage');
  const q = useQuery({ queryKey: ['org', orgId, 'settings'], queryFn: () => api.get<OrgSettings>(`/orgs/${orgId}/settings`) });
  const [form, setForm] = useState<OrgSettings | null>(null);
  const [domain, setDomain] = useState('');
  useEffect(() => { if (q.data) setForm(q.data); }, [q.data]);
  const save = useMutation({
    mutationFn: () => {
      const f = form!;
      const nul = (v: string | null) => (v && v.trim() ? v.trim() : null);
      return api.patch(`/orgs/${orgId}/settings`, {
        name: f.name, shortName: nul(f.shortName), website: nul(f.website), contactEmail: f.contactEmail, contactPhone: nul(f.contactPhone),
        addressLine: nul(f.addressLine), city: nul(f.city), state: nul(f.state), postalCode: nul(f.postalCode), affiliation: nul(f.affiliation), accreditation: nul(f.accreditation),
        settings: f.settings,
      });
    },
    onSuccess: () => { toast.success('Settings saved'); qc.invalidateQueries({ queryKey: ['org', orgId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isLoading || !form) return <Card><TableSkeleton /></Card>;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const v = form.settings.verification;
  const setV = (patch: Partial<typeof v>) => setForm({ ...form, settings: { ...form.settings, verification: { ...v, ...patch } } });
  const text = (k: keyof OrgSettings, label: string, type = 'text') => (
    <Field label={label} htmlFor={k}>
      <Input id={k} type={type} disabled={!editable} value={(form[k] as string | null) ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
    </Field>
  );

  return (
    <>
      <PageHeader title="Organization settings" description={editable ? undefined : 'You can view these settings. Editing requires organization.settings.manage.'} actions={editable && <Button loading={save.isPending} onClick={() => save.mutate()}>Save settings</Button>} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Profile</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">{text('name', 'Institution name')}</div>
            {text('shortName', 'Short name')}
            {text('website', 'Website', 'url')}
            {text('contactEmail', 'Contact email', 'email')}
            {text('contactPhone', 'Contact phone', 'tel')}
            <div className="sm:col-span-2">{text('addressLine', 'Address')}</div>
            {text('city', 'City')}
            {text('state', 'State')}
            {text('postalCode', 'Postal code')}
            {text('affiliation', 'Affiliation')}
            {text('accreditation', 'Accreditation')}
            <Field label="Time zone" htmlFor="tz" hint="Times in reminders and exported sheets use this."><Select id="tz" disabled={!editable} value={form.settings.timeZone ?? 'Asia/Kolkata'} onChange={(e) => setForm({ ...form, settings: { ...form.settings, timeZone: e.target.value } })}>{[...new Set([form.settings.timeZone ?? 'Asia/Kolkata', 'Asia/Kolkata', ...Intl.supportedValuesOf('timeZone')])].map((z) => <option key={z}>{z}</option>)}</Select></Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Membership verification policy</CardTitle>
            <CardDescription>Selecting your organization at sign-up never grants access by itself. These rules decide how requests are verified.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <Field label="Official email domains" htmlFor="domain" hint="Members with verified emails on these domains are easier to trust.">
              <div className="flex gap-2">
                <Input id="domain" placeholder="college.edu.in" value={domain} disabled={!editable} onChange={(e) => setDomain(e.target.value.toLowerCase().trim())} />
                <Button
                  type="button"
                  variant="outline"
                  disabled={!editable || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || v.allowedEmailDomains.includes(domain)}
                  onClick={() => { setV({ allowedEmailDomains: [...v.allowedEmailDomains, domain] }); setDomain(''); }}
                >
                  Add
                </Button>
              </div>
            </Field>
            <div className="flex flex-wrap gap-2">
              {v.allowedEmailDomains.length === 0 && <span className="text-sm text-muted-foreground">No domains configured.</span>}
              {v.allowedEmailDomains.map((d) => (
                <span key={d} className="inline-flex items-center gap-1 rounded-md border bg-muted/50 px-2 py-1 text-sm">
                  @{d}
                  {editable && <button className="text-muted-foreground hover:text-foreground cursor-pointer" aria-label={`Remove ${d}`} onClick={() => setV({ allowedEmailDomains: v.allowedEmailDomains.filter((x) => x !== d) })}><LuX className="size-3.5" /></button>}
                </span>
              ))}
            </div>
            {[
              ['autoApproveVerifiedDomainStudents', 'Auto-approve students with a verified email on these domains', 'Others still go to the verification queue.'],
              ['requireStudentId', 'Require a student ID / roll number on student requests', 'Helps verifiers match requests to college records.'],
              ['allowStaffJoinRequests', 'Allow staff to request to join', 'When off, staff can only join by invitation.'],
            ].map(([k, label, hint]) => (
              <label key={k} className="flex items-start gap-3">
                <Checkbox className="mt-0.5" disabled={!editable} checked={v[k as keyof typeof v] as boolean} onCheckedChange={(c) => setV({ [k as string]: c === true } as Partial<typeof v>)} />
                <span><span className="block text-sm font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
              </label>
            ))}
          </CardContent>
        </Card>
      </div>
      <AddonSettingCard />
    </>
  );
}

export function OrgAuditPage() {
  const { orgId } = useOrg();
  return (
    <RequirePerm perm="audit.read">
      <PageHeader title="Audit log" description="Security-relevant actions in this organization." />
      <AuditLogTable endpoint={`/orgs/${orgId}/audit-logs`} queryKey={['org', orgId, 'audit']} />
    </RequirePerm>
  );
}
