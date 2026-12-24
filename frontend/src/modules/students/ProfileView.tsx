import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { QRCodeSVG } from 'qrcode.react';
import {
  LuAward, LuBadgeCheck, LuBookOpen, LuBriefcase, LuCheck, LuCircleAlert, LuCopy, LuDownload, LuExternalLink, LuFileText, LuFolderGit2,
  LuGraduationCap, LuLink2, LuPencil, LuPlus, LuSend, LuShare2, LuSparkles, LuStar, LuTarget, LuTrash2, LuUpload, LuUserRound, LuWrench,
} from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { Field, Textarea } from '@/components/ui/form-controls';
import { EmptyState, ErrorState, KeyValue, Pagination, TableSkeleton } from '@/components/shared';
import { api, errorMessage, files } from '@/lib/api';
import { cn, formatDate, formatDateTime, humanize } from '@/lib/utils';
import type { ChangeLogEntry, ProfileResponse, SectionItem, SectionKey, ShareSection, StudentProfile, VerificationStatus } from '@/types/students';
import type { Paged } from '@/types/api';
import { FormDialog, type FieldDef } from './form';
import { ResumeAnalysisDialog } from './ResumeAnalysisDialog';
import { BuildResumeDialog, RecordsPanel } from './RecordsPanel';

// ───────────────────────── Section definitions ─────────────────────────

const opt = (...vals: string[]) => vals.map((v) => ({ value: v, label: humanize(v) }));
const fmtMonth = (d: unknown) => (typeof d === 'string' && d ? formatDate(d, { month: 'short', year: 'numeric' }) : null);
const range = (s: unknown, e: unknown, current?: unknown) => [fmtMonth(s), current ? 'Present' : fmtMonth(e)].filter(Boolean).join(' – ');

interface SectionDef {
  title: string;
  icon: ReactNode;
  description: string;
  empty: string;
  fields: FieldDef[];
  render: (i: SectionItem) => ReactNode;
  academic?: boolean;
}

export const SECTIONS: Record<SectionKey, SectionDef> = {
  semesters: {
    title: 'Semester results',
    icon: <LuBookOpen />,
    description: 'SGPA for each completed semester.',
    empty: 'No semester results yet.',
    academic: true,
    fields: [
      { name: 'semester', label: 'Semester', type: 'number', required: true, min: 1, max: 12 },
      { name: 'sgpa', label: 'SGPA', type: 'number', step: '0.01', min: 0, max: 10 },
      { name: 'credits', label: 'Credits', type: 'number', step: '0.5' },
      { name: 'resultDate', label: 'Result date', type: 'date' },
    ],
    render: (i) => (
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium">Semester {String(i.semester)}</span>
        <span className="tabular text-muted-foreground">{i.sgpa != null ? `SGPA ${String(i.sgpa)}` : 'SGPA not entered'}{i.credits != null ? ` · ${String(i.credits)} credits` : ''}</span>
      </div>
    ),
  },
  backlogs: {
    title: 'Backlogs',
    icon: <LuCircleAlert />,
    description: 'Subjects not yet cleared, and ones cleared later. Eligibility rules use active backlogs.',
    empty: 'No backlogs recorded.',
    academic: true,
    fields: [
      { name: 'subjectName', label: 'Subject', type: 'text', required: true },
      { name: 'subjectCode', label: 'Subject code', type: 'text' },
      { name: 'semester', label: 'Semester', type: 'number', required: true, min: 1, max: 12 },
      { name: 'cleared', label: 'Cleared', type: 'checkbox' },
      { name: 'clearedOn', label: 'Cleared on', type: 'date', showIf: (v) => Boolean(v.cleared) },
    ],
    render: (i) => (
      <div className="flex items-center justify-between gap-3">
        <span><span className="font-medium">{String(i.subjectName)}</span>{i.subjectCode ? <span className="text-muted-foreground"> · {String(i.subjectCode)}</span> : null} <span className="text-muted-foreground">· Sem {String(i.semester)}</span></span>
        {i.cleared ? <Badge tone="success">Cleared {fmtMonth(i.clearedOn) ?? ''}</Badge> : <Badge tone="danger">Active</Badge>}
      </div>
    ),
  },
  skills: {
    title: 'Skills',
    icon: <LuWrench />,
    description: 'Technologies, tools and abilities you can demonstrate.',
    empty: 'No skills added yet.',
    fields: [
      { name: 'name', label: 'Skill', type: 'text', required: true, placeholder: 'e.g. PostgreSQL' },
      { name: 'category', label: 'Category', type: 'select', required: true, options: opt('TECHNICAL', 'TOOL', 'DOMAIN', 'SOFT', 'LANGUAGE') },
      { name: 'proficiency', label: 'Proficiency', type: 'select', required: true, options: opt('BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT') },
    ],
    render: (i) => (
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium">{String(i.name)}</span>
        <span className="text-[13px] text-muted-foreground">{humanize(String(i.category))} · {humanize(String(i.proficiency))}</span>
      </div>
    ),
  },
  projects: {
    title: 'Projects',
    icon: <LuFolderGit2 />,
    description: 'Academic, personal or open-source work.',
    empty: 'No projects yet.',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true, full: true },
      { name: 'description', label: 'Description', type: 'textarea' },
      { name: 'techStack', label: 'Tech stack', type: 'tags', full: true },
      { name: 'projectUrl', label: 'Live URL', type: 'url' },
      { name: 'repoUrl', label: 'Repository URL', type: 'url' },
      { name: 'startDate', label: 'Start', type: 'date' },
      { name: 'endDate', label: 'End', type: 'date' },
    ],
    render: (i) => (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{String(i.title)}</span>
          <span className="text-[13px] text-muted-foreground">{range(i.startDate, i.endDate)}</span>
        </div>
        {i.description ? <p className="whitespace-pre-line text-[13px] text-muted-foreground">{String(i.description)}</p> : null}
        <div className="flex flex-wrap items-center gap-1.5">
          {(i.techStack as string[]).map((t) => <Badge key={t}>{t}</Badge>)}
          <ExtLink href={i.projectUrl}>Live</ExtLink>
          <ExtLink href={i.repoUrl}>Code</ExtLink>
        </div>
      </div>
    ),
  },
  experiences: {
    title: 'Internships & experience',
    icon: <LuBriefcase />,
    description: 'Internships, jobs, research and volunteering.',
    empty: 'No experience added yet.',
    fields: [
      { name: 'role', label: 'Role', type: 'text', required: true },
      { name: 'organization', label: 'Organization', type: 'text', required: true },
      { name: 'kind', label: 'Type', type: 'select', required: true, options: opt('INTERNSHIP', 'FULL_TIME', 'PART_TIME', 'FREELANCE', 'RESEARCH', 'VOLUNTEER') },
      { name: 'location', label: 'Location', type: 'text' },
      { name: 'startDate', label: 'Start', type: 'date', required: true },
      { name: 'isCurrent', label: 'I currently work here', type: 'checkbox' },
      { name: 'endDate', label: 'End', type: 'date', showIf: (v) => !v.isCurrent },
      { name: 'description', label: 'What you did', type: 'textarea' },
    ],
    render: (i) => (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span><span className="font-medium">{String(i.role)}</span> <span className="text-muted-foreground">· {String(i.organization)}</span></span>
          <span className="text-[13px] text-muted-foreground">{range(i.startDate, i.endDate, i.isCurrent)}</span>
        </div>
        <div className="text-[12.5px] text-muted-foreground">{humanize(String(i.kind))}{i.location ? ` · ${String(i.location)}` : ''}</div>
        {i.description ? <p className="whitespace-pre-line text-[13px] text-muted-foreground">{String(i.description)}</p> : null}
      </div>
    ),
  },
  certifications: {
    title: 'Certifications',
    icon: <LuBadgeCheck />,
    description: 'Courses and credentials with a verifiable issuer.',
    empty: 'No certifications yet.',
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true, full: true },
      { name: 'issuer', label: 'Issuer', type: 'text', required: true },
      { name: 'credentialId', label: 'Credential ID', type: 'text' },
      { name: 'issueDate', label: 'Issued', type: 'date' },
      { name: 'expiryDate', label: 'Expires', type: 'date' },
      { name: 'credentialUrl', label: 'Credential URL', type: 'url', full: true },
    ],
    render: (i) => (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span><span className="font-medium">{String(i.name)}</span> <span className="text-muted-foreground">· {String(i.issuer)}</span></span>
        <span className="flex items-center gap-2 text-[13px] text-muted-foreground">{fmtMonth(i.issueDate)}<ExtLink href={i.credentialUrl}>Verify</ExtLink></span>
      </div>
    ),
  },
  achievements: {
    title: 'Achievements',
    icon: <LuAward />,
    description: 'Competitions, hackathons, publications and awards.',
    empty: 'No achievements yet.',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true, full: true },
      { name: 'category', label: 'Category', type: 'select', required: true, options: opt('ACADEMIC', 'COMPETITION', 'HACKATHON', 'PUBLICATION', 'SPORTS', 'CULTURAL', 'OTHER') },
      { name: 'date', label: 'Date', type: 'date' },
      { name: 'description', label: 'Description', type: 'textarea' },
    ],
    render: (i) => (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{String(i.title)}</span>
          <span className="text-[13px] text-muted-foreground">{humanize(String(i.category))}{fmtMonth(i.date) ? ` · ${fmtMonth(i.date)}` : ''}</span>
        </div>
        {i.description ? <p className="text-[13px] text-muted-foreground">{String(i.description)}</p> : null}
      </div>
    ),
  },
};

const BASICS_FIELDS: FieldDef[] = [
  { name: 'headline', label: 'Headline', type: 'text', full: true, placeholder: 'e.g. Final-year CSE student focused on backend systems' },
  { name: 'about', label: 'About', type: 'textarea' },
  { name: 'phone', label: 'Phone', type: 'tel' },
  { name: 'gender', label: 'Gender', type: 'select', options: opt('FEMALE', 'MALE', 'NON_BINARY', 'PREFER_NOT_TO_SAY') },
  { name: 'dateOfBirth', label: 'Date of birth', type: 'date' },
  { name: 'currentCity', label: 'Current city', type: 'text' },
  { name: 'hometown', label: 'Hometown', type: 'text' },
  { name: 'linkedinUrl', label: 'LinkedIn URL', type: 'url' },
  { name: 'githubUrl', label: 'GitHub URL', type: 'url' },
  { name: 'portfolioUrl', label: 'Portfolio URL', type: 'url' },
];
const ACADEMIC_FIELDS: FieldDef[] = [
  { name: 'cgpa', label: 'CGPA', type: 'number', step: '0.01', min: 0, max: 10 },
  { name: 'cgpaScale', label: 'CGPA scale', type: 'select', required: true, options: [{ value: '10', label: 'Out of 10' }, { value: '4', label: 'Out of 4' }] },
  { name: 'tenthPercent', label: '10th %', type: 'number', step: '0.01', min: 0, max: 100 },
  { name: 'twelfthPercent', label: '12th %', type: 'number', step: '0.01', min: 0, max: 100 },
  { name: 'diplomaPercent', label: 'Diploma %', type: 'number', step: '0.01', min: 0, max: 100 },
  { name: 'gapYears', label: 'Gap years', type: 'number', min: 0, max: 10 },
];
const PREF_FIELDS: FieldDef[] = [
  { name: 'roles', label: 'Target roles', type: 'tags', full: true, placeholder: 'e.g. Backend developer, Data analyst' },
  { name: 'locations', label: 'Preferred locations', type: 'tags', full: true, placeholder: 'e.g. Pune, Bengaluru, Remote' },
  { name: 'expectedCtcLpa', label: 'Expected CTC (LPA)', type: 'number', step: '0.1', min: 0 },
  { name: 'willingToRelocate', label: 'Willing to relocate', type: 'checkbox' },
];

const STATUS: Record<VerificationStatus, { label: string; tone: 'neutral' | 'warning' | 'success' | 'danger' }> = {
  DRAFT: { label: 'Not submitted', tone: 'neutral' },
  SUBMITTED: { label: 'Awaiting verification', tone: 'warning' },
  VERIFIED: { label: 'Verified', tone: 'success' },
  CHANGES_REQUESTED: { label: 'Changes requested', tone: 'danger' },
};
export const VerificationBadge = ({ status }: { status: VerificationStatus | null | undefined }) =>
  status ? <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge> : <Badge>No profile</Badge>;

function ExtLink({ href, children }: { href: unknown; children: ReactNode }) {
  if (typeof href !== 'string' || !href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-[12.5px] text-primary hover:underline">
      {children} <LuExternalLink className="size-3" />
    </a>
  );
}

export function CompletenessBar({ score }: { score: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100} aria-label="Profile completeness">
        <div className={cn('h-full rounded-full', score >= 80 ? 'bg-success' : score >= 50 ? 'bg-teal' : 'bg-warning')} style={{ width: `${score}%` }} />
      </div>
      <span className="tabular text-[12.5px] text-muted-foreground">{score}%</span>
    </div>
  );
}

// ───────────────────────── Main view ─────────────────────────

export function ProfileView({ orgId, target, headerExtra }: { orgId: string; target: string; headerExtra?: (d: ProfileResponse) => ReactNode }) {
  const key = ['org', orgId, 'student', target];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<ProfileResponse>(`/orgs/${orgId}/students/${target}`) });
  if (q.isLoading) return <Card><TableSkeleton rows={8} /></Card>;
  if (q.error || !q.data) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  return <ProfileBody data={q.data} orgId={orgId} target={target} queryKey={key} headerExtra={headerExtra} />;
}

function ProfileBody({ data, orgId, target, queryKey, headerExtra }: { data: ProfileResponse; orgId: string; target: string; queryKey: unknown[]; headerExtra?: (d: ProfileResponse) => ReactNode }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey });
  const base = `/orgs/${orgId}/students/${target}`;
  const p = data.profile;
  const { self, canEdit, canVerify } = data.access;
  const [dialog, setDialog] = useState<null | 'basics' | 'academics' | 'prefs'>(null);
  const status = p?.verificationStatus ?? 'DRAFT';

  const submit = useMutation({
    mutationFn: () => api.post(`${base}/submit`),
    onSuccess: () => { toast.success('Submitted for verification'); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const academicNotice = self && (status === 'VERIFIED' || status === 'SUBMITTED') ? 'Changing academic details returns your profile to “Not submitted”. You will need to submit it for verification again.' : undefined;

  return (
    <div className="space-y-5">
      <Card>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{data.membership.user.fullName}</h2>
              <VerificationBadge status={p?.verificationStatus ?? 'DRAFT'} />
              {data.membership.isAlumni && <Badge tone="teal"><LuGraduationCap className="size-3" /> Alumni</Badge>}
            </div>
            {p?.headline && <p className="text-sm text-muted-foreground">{p.headline}</p>}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
              {data.membership.studentId && <span>ID {data.membership.studentId}</span>}
              {data.membership.department && <span>{data.membership.department.name}</span>}
              {data.membership.batch && <span>{data.membership.batch.name}</span>}
              {!self && <span>{data.membership.user.email}</span>}
            </div>
            <CompletenessBar score={data.completeness.score} />
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {self && canEdit && (status === 'DRAFT' || status === 'CHANGES_REQUESTED') && (
              <Button onClick={() => submit.mutate()} loading={submit.isPending}><LuSend /> Submit for verification</Button>
            )}
            {canVerify && status === 'SUBMITTED' && <VerifyActions orgId={orgId} target={target} onDone={refresh} />}
            {headerExtra?.(data)}
          </div>
        </CardContent>
        {p?.verificationStatus === 'CHANGES_REQUESTED' && p.verificationNote && (
          <div className="border-t bg-destructive/5 px-5 py-3 text-sm">
            <span className="font-medium text-destructive">Changes requested:</span> {p.verificationNote}
          </div>
        )}
        {p?.verificationStatus === 'VERIFIED' && p.verifiedAt && (
          <div className="border-t px-5 py-2.5 text-[13px] text-muted-foreground">Verified on {formatDate(p.verifiedAt)}. If the student edits academic details, the profile goes back to draft and needs verifying again.</div>
        )}
      </Card>

      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="resumes">Résumés{p?.resumes.length ? ` (${p.resumes.length})` : ''}</TabsTrigger>
          {self && <TabsTrigger value="sharing">Sharing</TabsTrigger>}
          <TabsTrigger value="history">Change history</TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="mt-4">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1fr_300px]">
            <div className="space-y-5">
              <Card>
                <SectionHeader icon={<LuUserRound />} title="About" description="Contact and links. Contact details are never shown on a shared profile." action={canEdit && <Button size="sm" variant="outline" onClick={() => setDialog('basics')}><LuPencil /> Edit</Button>} />
                <CardContent>
                  {p?.about ? <p className="mb-4 whitespace-pre-line text-sm">{p.about}</p> : <p className="mb-4 text-sm text-muted-foreground">No about section yet.</p>}
                  <KeyValue
                    items={[
                      { label: 'Phone', value: p?.phone ?? '—' },
                      { label: 'Date of birth', value: p?.dateOfBirth ? formatDate(p.dateOfBirth) : '—' },
                      { label: 'Current city', value: p?.currentCity ?? '—' },
                      { label: 'Hometown', value: p?.hometown ?? '—' },
                      { label: 'Links', value: [p?.linkedinUrl, p?.githubUrl, p?.portfolioUrl].some(Boolean) ? <span className="flex flex-wrap gap-3"><ExtLink href={p?.linkedinUrl}>LinkedIn</ExtLink><ExtLink href={p?.githubUrl}>GitHub</ExtLink><ExtLink href={p?.portfolioUrl}>Portfolio</ExtLink></span> : '—' },
                    ]}
                  />
                </CardContent>
              </Card>

              <Card>
                <SectionHeader icon={<LuGraduationCap />} title="Academics" description={p?.marksLockedAt ? 'Confirmed by the college. Marks it filled in can only be changed by the office.' : 'These are what the placement office checks.'} action={canEdit && <Button size="sm" variant="outline" onClick={() => setDialog('academics')}><LuPencil /> Edit</Button>} />
                <CardContent>
                  <KeyValue
                    items={[
                      { label: 'CGPA', value: p?.cgpa != null ? `${p.cgpa} / ${p.cgpaScale}` : '—' },
                      { label: '10th', value: p?.tenthPercent != null ? `${p.tenthPercent}%` : '—' },
                      { label: '12th', value: p?.twelfthPercent != null ? `${p.twelfthPercent}%` : '—' },
                      { label: 'Diploma', value: p?.diplomaPercent != null ? `${p.diplomaPercent}%` : '—' },
                      { label: 'Gap years', value: p?.gapYears ?? 0 },
                      { label: 'Active backlogs', value: p ? <span className={p.activeBacklogs ? 'font-medium text-destructive' : ''}>{p.activeBacklogs}</span> : 0 },
                    ]}
                  />
                </CardContent>
              </Card>

              {(['semesters', 'backlogs', 'skills', 'projects', 'experiences', 'certifications', 'achievements'] as SectionKey[]).map((s) => (
                <SectionCard key={s} section={s} items={(p?.[s] as SectionItem[] | undefined) ?? []} base={base} canEdit={canEdit} onChange={refresh} notice={SECTIONS[s].academic ? academicNotice : undefined} />
              ))}

              <Card>
                <SectionHeader icon={<LuTarget />} title="Career preferences" description="Used to match you with drives and recommendations." action={canEdit && <Button size="sm" variant="outline" onClick={() => setDialog('prefs')}><LuPencil /> Edit</Button>} />
                <CardContent>
                  <KeyValue
                    items={[
                      { label: 'Target roles', value: p?.careerPreferences.roles?.join(', ') || '—' },
                      { label: 'Locations', value: p?.careerPreferences.locations?.join(', ') || '—' },
                      { label: 'Expected CTC', value: p?.careerPreferences.expectedCtcLpa != null ? `${p.careerPreferences.expectedCtcLpa} LPA` : '—' },
                      { label: 'Relocation', value: p?.careerPreferences.willingToRelocate == null ? '—' : p.careerPreferences.willingToRelocate ? 'Willing to relocate' : 'Prefers not to relocate' },
                    ]}
                  />
                </CardContent>
              </Card>
            </div>

            <aside className="space-y-5">
              <RecordsPanel data={data} base={base} onChange={refresh} />
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2"><LuSparkles className="size-4 text-teal" /> Profile strength</CardTitle>
                  <CardDescription>{data.completeness.score}% complete</CardDescription>
                </CardHeader>
                <CardContent className="pt-0">
                  <ul className="space-y-2 text-[13px]">
                    {data.completeness.items.map((i) => (
                      <li key={i.key} className="flex items-start gap-2">
                        <span className={cn('mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border', i.done ? 'border-success bg-success text-white' : 'border-border')}>
                          {i.done && <LuCheck className="size-3" />}
                        </span>
                        <span className={i.done ? 'text-muted-foreground line-through' : ''}>{i.label}</span>
                        <span className="ml-auto tabular text-muted-foreground">{i.weight}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
              {data.membership.mentors.length > 0 && (
                <Card>
                  <CardHeader><CardTitle>Mentors</CardTitle></CardHeader>
                  <CardContent className="space-y-1 pt-0 text-sm">
                    {data.membership.mentors.map((m) => <div key={m.assignmentId}>{m.fullName}</div>)}
                  </CardContent>
                </Card>
              )}
            </aside>
          </div>
        </TabsContent>

        <TabsContent value="resumes" className="mt-4">
          <ResumesPanel resumes={p?.resumes ?? []} base={base} orgId={orgId} canEdit={canEdit} onChange={refresh} />
        </TabsContent>
        {self && (
          <TabsContent value="sharing" className="mt-4">
            <SharingPanel profile={p} base={base} onChange={refresh} canEdit={canEdit} />
          </TabsContent>
        )}
        <TabsContent value="history" className="mt-4">
          <HistoryPanel base={base} />
        </TabsContent>
      </Tabs>

      <FormDialog open={dialog === 'basics'} onOpenChange={(o) => !o && setDialog(null)} title="Edit about & contact" fields={BASICS_FIELDS} initial={p as unknown as Record<string, unknown>}
        onSubmit={(v) => api.patch(`${base}/basics`, v).then(refresh)} />
      <FormDialog open={dialog === 'academics'} onOpenChange={(o) => !o && setDialog(null)} title="Edit academics" fields={ACADEMIC_FIELDS} notice={academicNotice}
        initial={{ ...(p ?? {}), cgpaScale: p?.cgpaScale ?? 10 } as Record<string, unknown>}
        onSubmit={(v) => api.patch(`${base}/academics`, { ...v, cgpaScale: Number(v.cgpaScale), gapYears: v.gapYears ?? 0 }).then(refresh)} />
      <FormDialog open={dialog === 'prefs'} onOpenChange={(o) => !o && setDialog(null)} title="Career preferences" fields={PREF_FIELDS} initial={(p?.careerPreferences ?? {}) as Record<string, unknown>}
        onSubmit={(v) => api.patch(`${base}/basics`, { careerPreferences: { ...p?.careerPreferences, ...v } }).then(refresh)} />
    </div>
  );
}

function SectionHeader({ icon, title, description, action }: { icon: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0 sm:flex-nowrap">
      <div className="min-w-0 flex-1 basis-56">
        <CardTitle className="flex items-center gap-2 [&_svg]:size-4 [&_svg]:text-muted-foreground">{icon} {title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </div>
      {action && <div className="flex shrink-0 flex-wrap gap-2">{action}</div>}
    </CardHeader>
  );
}

function SectionCard({ section, items, base, canEdit, onChange, notice }: { section: SectionKey; items: SectionItem[]; base: string; canEdit: boolean; onChange: () => void; notice?: string }) {
  const def = SECTIONS[section];
  const [editing, setEditing] = useState<SectionItem | 'new' | null>(null);
  const [removing, setRemoving] = useState<SectionItem | null>(null);
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`${base}/sections/${section}/${id}`),
    onSuccess: () => { setRemoving(null); onChange(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <SectionHeader icon={def.icon} title={def.title} description={def.description} action={canEdit && <Button size="sm" variant="outline" onClick={() => setEditing('new')}><LuPlus /> Add</Button>} />
      <CardContent className="pt-0">
        {!items.length ? (
          <p className="text-sm text-muted-foreground">{def.empty}</p>
        ) : (
          <ul className="divide-y">
            {items.map((i) => (
              <li key={i.id} className="group flex items-start gap-3 py-3 text-sm first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">{def.render(i)}</div>
                {canEdit && (
                  <div className="flex shrink-0 gap-1 opacity-70 group-hover:opacity-100">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${def.title}`} onClick={() => setEditing(i)}><LuPencil /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label={`Delete ${def.title}`} onClick={() => setRemoving(i)}><LuTrash2 /></Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <FormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={`${editing === 'new' ? 'Add' : 'Edit'} · ${def.title}`}
        fields={def.fields}
        notice={notice}
        initial={editing === 'new' ? Object.fromEntries(def.fields.filter((f) => f.type === 'select' && f.required).map((f) => [f.name, f.options![0]!.value])) : (editing as Record<string, unknown> | null)}
        onSubmit={async (v) => {
          if (editing === 'new') await api.post(`${base}/sections/${section}`, v);
          else if (editing) await api.patch(`${base}/sections/${section}/${editing.id}`, v);
          onChange();
        }}
      />
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Delete this ${def.title.toLowerCase()} entry?`} description={notice} destructive confirmLabel="Delete" loading={del.isPending} onConfirm={() => removing && del.mutate(removing.id)} />
    </Card>
  );
}

function VerifyActions({ orgId, target, onDone }: { orgId: string; target: string; onDone: () => void }) {
  const [open, setOpen] = useState<null | 'VERIFY' | 'REQUEST_CHANGES'>(null);
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: () => api.post(`/orgs/${orgId}/students/${target}/verification`, { decision: open, note: note.trim() || null }),
    onSuccess: () => { toast.success(open === 'VERIFY' ? 'Profile verified' : 'Changes requested'); setOpen(null); setNote(''); onDone(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen('REQUEST_CHANGES')}>Request changes</Button>
      <Button onClick={() => setOpen('VERIFY')}><LuBadgeCheck /> Verify</Button>
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{open === 'VERIFY' ? 'Verify this profile' : 'Request changes'}</DialogTitle>
            <DialogDescription>
              {open === 'VERIFY' ? 'Confirm the academic details match institutional records. The student is notified.' : 'Explain what the student needs to correct. They will see this note.'}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label={open === 'VERIFY' ? 'Note (optional)' : 'What needs to change'} htmlFor="verify-note" required={open === 'REQUEST_CHANGES'}>
              <Textarea id="verify-note" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(null)}>Cancel</Button>
            <Button loading={m.isPending} disabled={open === 'REQUEST_CHANGES' && note.trim().length < 5} onClick={() => m.mutate()}>{open === 'VERIFY' ? 'Verify' : 'Send request'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ResumesPanel({ resumes, base, orgId, canEdit, onChange }: { resumes: StudentProfile['resumes']; base: string; orgId: string; canEdit: boolean; onChange: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [building, setBuilding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<{ id: string; version: number } | null>(null);
  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.type && file.type !== 'application/pdf') return toast.error('Upload a PDF file');
    if (file.size > 5 * 1024 * 1024) return toast.error('The file is larger than 5 MB');
    setUploading(true);
    try {
      await files.upload(`${base}/resumes`, file);
      toast.success('Résumé uploaded');
      onChange();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  };
  const primary = useMutation({ mutationFn: (id: string) => api.post(`${base}/resumes/${id}/primary`), onSuccess: onChange, onError: (e) => toast.error(errorMessage(e)) });
  const del = useMutation({ mutationFn: (id: string) => api.delete(`${base}/resumes/${id}`), onSuccess: () => { setRemoving(null); onChange(); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Card>
      <SectionHeader
        icon={<LuFileText />}
        title="Résumés"
        description="PDF, up to 5 MB, up to 10 versions. Files are private: only you, staff with access to your record, and alumni you send one to with a referral request can download them."
        action={canEdit && (
          <>
            <input ref={input} type="file" accept="application/pdf" className="hidden" onChange={(e) => upload(e.target.files?.[0])} aria-label="Choose a PDF résumé" />
            <Button size="sm" variant="outline" onClick={() => setBuilding(true)}><LuFileText /> Make from profile</Button>
            <Button size="sm" onClick={() => input.current?.click()} loading={uploading}><LuUpload /> Upload PDF</Button>
          </>
        )}
      />
      <CardContent className="pt-0">
        {!resumes.length ? (
          <EmptyState icon={<LuFileText />} title="No résumé uploaded" description={canEdit ? 'Upload a PDF, or make one from the profile. The first one becomes the primary résumé.' : 'This student has not uploaded a résumé.'} />
        ) : (
          <ul className="divide-y">
            {resumes.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <LuFileText className="size-5 text-muted-foreground" />
                <div className="min-w-0 flex-1 basis-[calc(100%-2rem)] sm:basis-0">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    Version {r.version}{r.label ? ` · ${r.label}` : ''}
                    {r.isPrimary && <Badge tone="primary"><LuStar className="size-3" /> Primary</Badge>}
                  </div>
                  <div className="text-[12.5px] text-muted-foreground">{r.file.originalName} · {(r.file.sizeBytes / 1024).toFixed(0)} KB · {formatDateTime(r.createdAt)}</div>
                </div>
                {canEdit && <Button size="sm" variant="outline" onClick={() => setReviewing({ id: r.id, version: r.version })}><LuSparkles /> AI review</Button>}
                <Button size="sm" variant="outline" onClick={() => files.download(`/orgs/${orgId}/files/${r.file.id}/download`, r.file.originalName).catch((e) => toast.error(errorMessage(e)))}><LuDownload /> Download</Button>
                {canEdit && !r.isPrimary && <Button size="sm" variant="ghost" onClick={() => primary.mutate(r.id)}>Make primary</Button>}
                {canEdit && <Button size="icon-sm" variant="ghost" aria-label={`Delete version ${r.version}`} onClick={() => setRemoving(r.id)}><LuTrash2 /></Button>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {building && <BuildResumeDialog base={base} onClose={() => setBuilding(false)} onDone={onChange} />}
      {reviewing && <ResumeAnalysisDialog open onOpenChange={(o) => !o && setReviewing(null)} base={base} resumeId={reviewing.id} version={reviewing.version} canEdit={canEdit} onSkillsAdded={onChange} />}
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Delete this résumé version?" description="The file is permanently removed." destructive confirmLabel="Delete" loading={del.isPending} onConfirm={() => removing && del.mutate(removing)} />
    </Card>
  );
}

const SHARE_OPTIONS: { key: ShareSection; label: string }[] = [
  { key: 'summary', label: 'Headline, about & links' },
  { key: 'academics', label: 'CGPA and active backlog count' },
  { key: 'skills', label: 'Skills' },
  { key: 'projects', label: 'Projects' },
  { key: 'experiences', label: 'Experience' },
  { key: 'certifications', label: 'Certifications' },
  { key: 'achievements', label: 'Achievements' },
];

function SharingPanel({ profile, base, onChange, canEdit }: { profile: StudentProfile | null; base: string; onChange: () => void; canEdit: boolean }) {
  const share = profile?.share;
  const [sections, setSections] = useState<ShareSection[]>(share?.sections.length ? share.sections : ['summary', 'skills', 'projects']);
  const [expires, setExpires] = useState('90');
  const [link, setLink] = useState<string | null>(null);
  const enable = useMutation({
    mutationFn: () => api.put<{ token: string }>(`${base}/share`, { sections, expiresInDays: expires ? Number(expires) : null }),
    onSuccess: (r) => { setLink(`${window.location.origin}/p/${r.token}`); onChange(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const disable = useMutation({
    mutationFn: () => api.delete(`${base}/share`),
    onSuccess: () => { setLink(null); onChange(); toast.success('Sharing turned off. The old link no longer works.'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1fr_320px]">
      <Card>
        <SectionHeader icon={<LuShare2 />} title="Public profile link" description="Share a read-only profile with recruiters. Your email, phone, date of birth and résumé files are never included." />
        <CardContent className="space-y-4 pt-0">
          <fieldset className="space-y-2" disabled={!canEdit}>
            <legend className="mb-1 text-sm font-medium">Sections to include</legend>
            {SHARE_OPTIONS.map((o) => (
              <label key={o.key} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={sections.includes(o.key)} onChange={(e) => setSections((s) => (e.target.checked ? [...s, o.key] : s.filter((x) => x !== o.key)))} />
                {o.label}
              </label>
            ))}
          </fieldset>
          <Field label="Link expires after" htmlFor="share-expiry">
            <select id="share-expiry" className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm" value={expires} onChange={(e) => setExpires(e.target.value)} disabled={!canEdit}>
              <option value="7">7 days</option>
              <option value="30">30 days</option>
              <option value="90">90 days</option>
              <option value="365">1 year</option>
              <option value="">Never (until I turn it off)</option>
            </select>
          </Field>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => enable.mutate()} loading={enable.isPending} disabled={!sections.length}><LuLink2 /> {share?.enabled ? 'Create a new link' : 'Create link'}</Button>
              {share?.enabled && <Button variant="outline" onClick={() => disable.mutate()} loading={disable.isPending}>Turn off sharing</Button>}
            </div>
          )}
          {share?.enabled && !link && (
            <p className="text-[13px] text-muted-foreground">
              Sharing is on ({share.sections.map((s) => humanize(s)).join(', ')}){share.expiresAt ? `, until ${formatDate(share.expiresAt)}` : ''}. For security the link is shown only once. Create a new link to get it again; the old one stops working.
            </p>
          )}
        </CardContent>
      </Card>
      {link && (
        <Card>
          <CardHeader><CardTitle>Your link</CardTitle><CardDescription>Copy it now. It won’t be shown again.</CardDescription></CardHeader>
          <CardContent className="space-y-3 pt-0">
            <div className="flex justify-center rounded-lg border bg-white p-3"><QRCodeSVG value={link} size={176} level="M" /></div>
            <div className="break-all rounded-md border bg-muted/40 p-2 font-mono text-[12px]">{link}</div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success('Link copied'))}><LuCopy /> Copy</Button>
              <Button size="sm" variant="outline" asChild><a href={link} target="_blank" rel="noopener noreferrer"><LuExternalLink /> Preview</a></Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function describeChange(e: ChangeLogEntry) {
  if (e.action === 'SUBMIT') return 'Submitted the profile for verification';
  if (e.action === 'VERIFY') return 'Verified the profile';
  if (e.action === 'REQUEST_CHANGES') return 'Requested changes';
  if (e.action === 'RESET_VERIFICATION') return 'Verification reset because academic data changed';
  if (e.action === 'SHARE') return 'Created a public share link';
  const section = SECTIONS[e.section as SectionKey]?.title ?? humanize(e.section);
  const verb = e.action === 'CREATE' ? 'Added to' : e.action === 'DELETE' ? 'Removed from' : 'Updated';
  if (e.action === 'UPDATE' && e.changes && typeof e.changes === 'object') {
    const fields = Object.keys(e.changes as object).filter((k) => k !== 'id');
    if (fields.length) return `${verb} ${section.toLowerCase()}: ${fields.map(humanize).join(', ').toLowerCase()}`;
  }
  return `${verb} ${section.toLowerCase()}`;
}

function HistoryPanel({ base }: { base: string }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: [base, 'history', page], queryFn: () => api.get<Paged<ChangeLogEntry>>(`${base}/history`, { page }) });
  return (
    <Card>
      <SectionHeader icon={<LuFileText />} title="Change history" description="Every change to this profile, who made it and when." />
      {q.isLoading ? <TableSkeleton rows={5} /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : !q.data?.items.length ? (
        <EmptyState title="No changes yet" />
      ) : (
        <>
          <ul className="divide-y border-t">
            {q.data.items.map((e) => (
              <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-sm">
                <div className="min-w-0">
                  <div>{describeChange(e)}</div>
                  {e.note && <div className="mt-0.5 text-[13px] text-muted-foreground">“{e.note}”</div>}
                </div>
                <div className="text-right text-[12.5px] text-muted-foreground">
                  <div>{e.actorName ?? 'System'} <Badge tone={e.actorKind === 'STAFF' ? 'primary' : 'neutral'}>{e.actorKind === 'SELF' ? 'Student' : humanize(e.actorKind)}</Badge></div>
                  <div>{formatDateTime(e.createdAt)}</div>
                </div>
              </li>
            ))}
          </ul>
          <Pagination page={q.data.page} totalPages={q.data.totalPages} total={q.data.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}
