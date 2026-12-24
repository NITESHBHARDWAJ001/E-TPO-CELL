/** Lets a bank, a visa office or another employer check that an offer is on the college's record. */
import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { LuBadgeCheck, LuCircleX } from 'react-icons/lu';
import { Logo } from '@/components/brand/logo';
import { Card, CardContent } from '@/components/ui/primitives';
import { KeyValue, TableSkeleton } from '@/components/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/utils';

interface Verified { student: string; department: string | null; graduationYear: number | null; company: string; role: string; kind: 'JOB' | 'INTERNSHIP'; status: string; offCampus: boolean; recordedOn: string; college: string; city: string | null; live: boolean }
const STATUS: Record<string, string> = { EXTENDED: 'Offered, not answered yet', ACCEPTED: 'Accepted', JOINED: 'Joined', DECLINED: 'Declined', REVOKED: 'Withdrawn by the company', EXPIRED: 'Expired' };

export function VerifyOfferPage() {
  const { code = '' } = useParams();
  const q = useQuery({ queryKey: ['verify-offer', code], queryFn: () => api.get<Verified>(`/public/offers/verify/${encodeURIComponent(code)}`), retry: false, staleTime: 0 });
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  const o = q.data;
  const unknown = q.error instanceof ApiError && [400, 404].includes(q.error.status);
  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b bg-card"><div className="mx-auto flex h-14 max-w-xl items-center px-4"><Link to="/" aria-label="Home"><Logo /></Link></div></header>
      <main className="mx-auto max-w-xl px-4 py-10">
        {q.isLoading ? <Card><TableSkeleton rows={5} /></Card> : !o ? (
          <Card><CardContent className="flex flex-col items-center gap-3 py-12 text-center"><LuCircleX className="size-10 text-destructive" /><h1 className="text-lg font-semibold">{unknown ? 'No offer matches this link' : 'This could not be checked right now'}</h1><p className="text-sm text-muted-foreground">{unknown ? 'The student may have stopped sharing it, or the link is incomplete. Ask them for a new one.' : errorMessage(q.error)}</p></CardContent></Card>
        ) : (
          <Card>
            <CardContent className="space-y-5 py-6">
              <div className="flex items-start gap-3">{o.live ? <LuBadgeCheck className="mt-0.5 size-8 shrink-0 text-success" /> : <LuCircleX className="mt-0.5 size-8 shrink-0 text-destructive" />}<div><h1 className="text-lg font-semibold">{o.live ? 'This offer is on the college’s record' : 'This offer is no longer active'}</h1><p className="text-sm text-muted-foreground">Recorded by {o.college}{o.city ? `, ${o.city}` : ''}</p></div></div>
              <KeyValue items={[{ label: 'Student', value: o.student }, { label: 'Department', value: [o.department, o.graduationYear && `class of ${o.graduationYear}`].filter(Boolean).join(', ') || '—' }, { label: 'Company', value: o.company }, { label: 'Role', value: `${o.role}${o.kind === 'INTERNSHIP' ? ' (internship)' : ''}` }, { label: 'Status', value: STATUS[o.status] ?? o.status }, { label: 'Recorded on', value: formatDate(o.recordedOn) }]} />
              <p className="text-xs text-muted-foreground">Checked {new Date().toLocaleString()}. {o.offCampus ? 'This offer came from outside a campus drive, so the college recorded what the student reported. ' : ''}Pay and contact details are not shown. This confirms the college’s record; it is not a letter from the company.</p>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
