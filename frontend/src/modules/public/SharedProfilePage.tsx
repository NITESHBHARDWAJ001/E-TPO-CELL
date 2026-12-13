/**
 * Public, read-only view of a student's profile reached through a share link (/p/:token).
 * Only the sections the student chose are returned by the API; contact details and files never are.
 */
import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { LuBadgeCheck, LuExternalLink, LuGithub, LuGlobe, LuLinkedin } from 'react-icons/lu';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/primitives';
import { EmptyState, TableSkeleton } from '@/components/shared';
import { api } from '@/lib/api';
import { formatDate, humanize } from '@/lib/utils';
import type { PublicProfile, SectionItem } from '@/types/students';

/** Only render links the student entered if they are plain http(s) URLs. */
const safeUrl = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const monthYear = (v: unknown) => (typeof v === 'string' && v ? formatDate(v, { month: 'short', year: 'numeric' }) : null);

function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-primary hover:underline">{children}</a>;
}

function Section({ title, items, render }: { title: string; items: SectionItem[] | null; render: (i: SectionItem) => React.ReactNode }) {
  if (!items || !items.length) return null;
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="pt-0"><ul className="divide-y">{items.map((i) => <li key={i.id} className="py-3 text-sm first:pt-0 last:pb-0">{render(i)}</li>)}</ul></CardContent>
    </Card>
  );
}

export function SharedProfilePage() {
  const { token = '' } = useParams();
  const q = useQuery({ queryKey: ['public-profile', token], queryFn: () => api.get<PublicProfile>(`/public/profiles/${encodeURIComponent(token)}`), retry: false });

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  useEffect(() => {
    if (q.data) document.title = `${q.data.fullName} · Profile`;
  }, [q.data]);

  const p = q.data;
  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4">
          <Link to="/" aria-label="Home"><Logo /></Link>
          <span className="text-[12.5px] text-muted-foreground">Shared student profile</span>
        </div>
      </header>
      <main className="mx-auto max-w-4xl space-y-5 px-4 py-8">
        {q.isLoading ? <Card><TableSkeleton rows={6} /></Card> : !p ? (
          <Card>
            <EmptyState title="This profile link isn’t available" description="The link may have expired or been turned off by the student." action={<Button variant="outline" asChild><Link to="/">Go home</Link></Button>} />
          </Card>
        ) : (
          <>
            <Card>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-semibold tracking-tight">{p.fullName}</h1>
                  {p.verified && <Badge tone="success"><LuBadgeCheck className="size-3.5" /> Verified by institution</Badge>}
                </div>
                {p.headline && <p className="text-[15px]">{p.headline}</p>}
                <p className="text-sm text-muted-foreground">{[p.organization, p.department, p.batch].filter(Boolean).join(' · ')}{p.graduationYear ? ` · Class of ${p.graduationYear}` : ''}</p>
                {p.about && <p className="whitespace-pre-line text-sm">{p.about}</p>}
                {p.links && (
                  <div className="flex flex-wrap gap-4 text-sm">
                    {safeUrl(p.links.linkedinUrl) && <ExtLink href={safeUrl(p.links.linkedinUrl)!}><LuLinkedin className="size-4" /> LinkedIn</ExtLink>}
                    {safeUrl(p.links.githubUrl) && <ExtLink href={safeUrl(p.links.githubUrl)!}><LuGithub className="size-4" /> GitHub</ExtLink>}
                    {safeUrl(p.links.portfolioUrl) && <ExtLink href={safeUrl(p.links.portfolioUrl)!}><LuGlobe className="size-4" /> Portfolio</ExtLink>}
                  </div>
                )}
              </CardContent>
            </Card>

            {p.academics && (
              <Card>
                <CardHeader><CardTitle>Academics</CardTitle></CardHeader>
                <CardContent className="flex flex-wrap gap-8 pt-0 text-sm">
                  <div><div className="text-muted-foreground">CGPA</div><div className="text-lg font-semibold">{p.academics.cgpa != null ? `${p.academics.cgpa} / ${p.academics.cgpaScale}` : '—'}</div></div>
                  <div><div className="text-muted-foreground">Active backlogs</div><div className="text-lg font-semibold">{p.academics.activeBacklogs}</div></div>
                </CardContent>
              </Card>
            )}

            {p.skills && p.skills.length > 0 && (
              <Card>
                <CardHeader><CardTitle>Skills</CardTitle></CardHeader>
                <CardContent className="flex flex-wrap gap-1.5 pt-0">
                  {p.skills.map((s) => <Badge key={s.id} title={humanize(String(s.proficiency ?? ''))}>{String(s.name)}</Badge>)}
                </CardContent>
              </Card>
            )}

            <Section title="Experience" items={p.experiences} render={(e) => (
              <>
                <div className="font-medium">{str(e.role)} <span className="font-normal text-muted-foreground">· {str(e.organization)}</span></div>
                <div className="text-[12.5px] text-muted-foreground">{humanize(String(e.kind ?? ''))} · {monthYear(e.startDate)} – {e.isCurrent ? 'Present' : monthYear(e.endDate) ?? '—'}{str(e.location) ? ` · ${str(e.location)}` : ''}</div>
                {str(e.description) && <p className="mt-1 whitespace-pre-line text-muted-foreground">{str(e.description)}</p>}
              </>
            )} />

            <Section title="Projects" items={p.projects} render={(x) => (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-medium">{str(x.title)}</span>
                  {safeUrl(x.projectUrl) && <ExtLink href={safeUrl(x.projectUrl)!}><LuExternalLink className="size-3.5" /> Live</ExtLink>}
                  {safeUrl(x.repoUrl) && <ExtLink href={safeUrl(x.repoUrl)!}><LuGithub className="size-3.5" /> Code</ExtLink>}
                </div>
                {str(x.description) && <p className="mt-1 whitespace-pre-line text-muted-foreground">{str(x.description)}</p>}
                {Array.isArray(x.techStack) && x.techStack.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{(x.techStack as string[]).map((t) => <Badge key={t}>{t}</Badge>)}</div>}
              </>
            )} />

            <Section title="Certifications" items={p.certifications} render={(c) => (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><span className="font-medium">{str(c.name)}</span> <span className="text-muted-foreground">· {str(c.issuer)}{monthYear(c.issueDate) ? ` · ${monthYear(c.issueDate)}` : ''}</span></div>
                {safeUrl(c.credentialUrl) && <ExtLink href={safeUrl(c.credentialUrl)!}>Credential <LuExternalLink className="size-3.5" /></ExtLink>}
              </div>
            )} />

            <Section title="Achievements" items={p.achievements} render={(a) => (
              <>
                <div className="font-medium">{str(a.title)} <span className="font-normal text-muted-foreground">· {humanize(String(a.category ?? ''))}{monthYear(a.date) ? ` · ${monthYear(a.date)}` : ''}</span></div>
                {str(a.description) && <p className="mt-1 whitespace-pre-line text-muted-foreground">{str(a.description)}</p>}
              </>
            )} />

            <p className="text-center text-[12px] text-muted-foreground">The student controls which sections appear here and can turn this link off at any time.</p>
          </>
        )}
      </main>
    </div>
  );
}
