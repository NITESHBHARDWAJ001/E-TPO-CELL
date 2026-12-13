/**
 * Hand-built SVG illustrations. They depict product structure and workflows — they carry
 * no statistics or customer claims.
 */
import { cn } from '@/lib/utils';

const NAVY = 'var(--primary)';
const TEAL = 'var(--brand-teal)';

/** Hero product mockup: an abstracted workspace with a recruitment pipeline and readiness rings. */
export function HeroMockup({ className }: { className?: string }) {
  const stages = ['Registered', 'Screening', 'Assessment', 'Interview', 'Offer'];
  const heights = [100, 74, 52, 34, 20];
  return (
    <svg viewBox="0 0 640 420" className={cn('w-full', className)} role="img" aria-label="Illustration of the E-TPO workspace: sidebar, recruitment pipeline and readiness overview">
      <defs>
        <filter id="shadow" x="-10%" y="-10%" width="120%" height="130%">
          <feDropShadow dx="0" dy="8" stdDeviation="12" floodColor="#0b1a36" floodOpacity="0.12" />
        </filter>
      </defs>
      <g filter="url(#shadow)">
        <rect x="10" y="10" width="620" height="400" rx="14" fill="var(--card)" stroke="var(--border)" />
      </g>
      {/* window chrome */}
      <circle cx="32" cy="32" r="4" fill="var(--border)" />
      <circle cx="46" cy="32" r="4" fill="var(--border)" />
      <circle cx="60" cy="32" r="4" fill="var(--border)" />
      {/* sidebar */}
      <rect x="10" y="50" width="130" height="360" fill={NAVY} />
      <rect x="10" y="402" width="130" height="8" rx="0" fill={NAVY} />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <g key={i}>
          <rect x="26" y={78 + i * 30} width="12" height="12" rx="3" fill={i === 2 ? TEAL : 'white'} opacity={i === 2 ? 1 : 0.35} />
          <rect x="46" y={81 + i * 30} width={50 + ((i * 17) % 30)} height="6" rx="3" fill="white" opacity={i === 2 ? 0.95 : 0.35} />
        </g>
      ))}
      {/* header */}
      <rect x="160" y="66" width="170" height="10" rx="5" fill="var(--foreground)" opacity="0.85" />
      <rect x="160" y="84" width="240" height="7" rx="3.5" fill="var(--muted-foreground)" opacity="0.4" />
      <rect x="540" y="64" width="70" height="26" rx="6" fill={NAVY} />
      {/* pipeline funnel */}
      <rect x="160" y="112" width="290" height="190" rx="10" fill="var(--background)" stroke="var(--border)" />
      <rect x="176" y="128" width="110" height="7" rx="3.5" fill="var(--foreground)" opacity="0.7" />
      {stages.map((s, i) => (
        <g key={s}>
          <rect x={180 + i * 54} y={280 - heights[i]!} width="36" height={heights[i]} rx="5" fill={i === 4 ? TEAL : NAVY} opacity={1 - i * 0.12} />
          <text x={198 + i * 54} y="294" textAnchor="middle" fontSize="8.5" fill="var(--muted-foreground)" fontFamily="Inter">
            {s}
          </text>
        </g>
      ))}
      {/* readiness rings */}
      <rect x="466" y="112" width="144" height="190" rx="10" fill="var(--background)" stroke="var(--border)" />
      <rect x="482" y="128" width="80" height="7" rx="3.5" fill="var(--foreground)" opacity="0.7" />
      <circle cx="538" cy="208" r="42" fill="none" stroke="var(--border)" strokeWidth="10" />
      <circle cx="538" cy="208" r="42" fill="none" stroke={TEAL} strokeWidth="10" strokeDasharray="190 264" strokeLinecap="round" transform="rotate(-90 538 208)" />
      <circle cx="538" cy="208" r="26" fill="none" stroke="var(--border)" strokeWidth="8" />
      <circle cx="538" cy="208" r="26" fill="none" stroke={NAVY} strokeWidth="8" strokeDasharray="110 164" strokeLinecap="round" transform="rotate(-90 538 208)" />
      <rect x="490" y="272" width="96" height="6" rx="3" fill="var(--muted-foreground)" opacity="0.35" />
      {/* table */}
      <rect x="160" y="318" width="450" height="76" rx="10" fill="var(--background)" stroke="var(--border)" />
      {[0, 1, 2].map((r) => (
        <g key={r}>
          <circle cx="184" cy={340 + r * 20} r="6" fill={r === 1 ? TEAL : 'var(--muted-foreground)'} opacity={r === 1 ? 1 : 0.35} />
          <rect x="198" y={337 + r * 20} width={120 - r * 18} height="6" rx="3" fill="var(--foreground)" opacity="0.55" />
          <rect x="360" y={337 + r * 20} width="70" height="6" rx="3" fill="var(--muted-foreground)" opacity="0.35" />
          <rect x="540" y={334 + r * 20} width="52" height="12" rx="6" fill={r === 0 ? 'var(--accent)' : 'var(--muted)'} />
        </g>
      ))}
    </svg>
  );
}

/** The three product pillars converging on the student career journey. */
export function PillarsDiagram({ className }: { className?: string }) {
  const pillars = [
    { x: 90, label: 'MANAGE', sub: 'Institution & placements' },
    { x: 320, label: 'DISCOVER', sub: 'Employers & outreach' },
    { x: 550, label: 'DEVELOP', sub: 'Skills & readiness' },
  ];
  return (
    <svg viewBox="0 0 640 260" className={cn('w-full', className)} role="img" aria-label="Manage, Discover and Develop converge on the student's career outcome">
      {pillars.map((p, i) => (
        <g key={p.label}>
          <path d={`M${p.x} 96 C ${p.x} 160, 320 150, 320 200`} fill="none" stroke={i === 1 ? TEAL : NAVY} strokeWidth="2" strokeDasharray="4 5" opacity="0.6" />
          <rect x={p.x - 78} y="24" width="156" height="72" rx="12" fill="var(--card)" stroke="var(--border)" />
          <rect x={p.x - 78} y="24" width="4" height="72" rx="2" fill={i === 1 ? TEAL : NAVY} />
          <text x={p.x} y="56" textAnchor="middle" fontFamily="Manrope" fontWeight="800" fontSize="15" fill="var(--foreground)" letterSpacing="1.5">
            {p.label}
          </text>
          <text x={p.x} y="76" textAnchor="middle" fontFamily="Inter" fontSize="11" fill="var(--muted-foreground)">
            {p.sub}
          </text>
        </g>
      ))}
      <rect x="220" y="196" width="200" height="44" rx="22" fill={NAVY} />
      <text x="320" y="223" textAnchor="middle" fontFamily="Manrope" fontWeight="700" fontSize="13" fill="white">
        Student career outcome
      </text>
    </svg>
  );
}

/** Student lifecycle loop: enrol → develop → recruit → alumni → (mentors & referrals feed back). */
export function LifecycleDiagram({ className }: { className?: string }) {
  const nodes = [
    { x: 80, y: 120, t: 'Enrol', s: 'Verified profile' },
    { x: 240, y: 60, t: 'Develop', s: 'Programmes & tasks' },
    { x: 400, y: 60, t: 'Recruit', s: 'Drives & offers' },
    { x: 560, y: 120, t: 'Alumni', s: 'Same account' },
  ];
  return (
    <svg viewBox="0 0 640 230" className={cn('w-full', className)} role="img" aria-label="Lifecycle from enrolment through development and recruitment to alumni, who feed back mentorship and referrals">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0 L10 5 L0 10 z" fill={NAVY} />
        </marker>
        <marker id="arrowT" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0 L10 5 L0 10 z" fill={TEAL} />
        </marker>
      </defs>
      {nodes.slice(0, -1).map((n, i) => {
        const m = nodes[i + 1]!;
        return <line key={n.t} x1={n.x + 52} y1={n.y} x2={m.x - 56} y2={m.y} stroke={NAVY} strokeWidth="1.6" markerEnd="url(#arrow)" opacity="0.7" />;
      })}
      <path d="M560 160 C 520 215, 120 215, 80 160" fill="none" stroke={TEAL} strokeWidth="1.8" strokeDasharray="5 5" markerEnd="url(#arrowT)" />
      <text x="320" y="214" textAnchor="middle" fontFamily="Inter" fontSize="11" fill="var(--accent-foreground)">
        mentorship · referrals · recruiter introductions
      </text>
      {nodes.map((n, i) => (
        <g key={n.t}>
          <rect x={n.x - 54} y={n.y - 26} width="108" height="52" rx="10" fill={i === 3 ? NAVY : 'var(--card)'} stroke={i === 3 ? NAVY : 'var(--border)'} />
          <text x={n.x} y={n.y - 3} textAnchor="middle" fontFamily="Manrope" fontWeight="700" fontSize="13" fill={i === 3 ? 'white' : 'var(--foreground)'}>
            {n.t}
          </text>
          <text x={n.x} y={n.y + 14} textAnchor="middle" fontFamily="Inter" fontSize="10" fill={i === 3 ? 'rgba(255,255,255,0.7)' : 'var(--muted-foreground)'}>
            {n.s}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** Multi-tenant isolation: separate org workspaces over one platform with a single super-admin layer. */
export function TenancyDiagram({ className }: { className?: string }) {
  const orgs = ['College A', 'College B', 'College C'];
  return (
    <svg viewBox="0 0 560 250" className={cn('w-full', className)} role="img" aria-label="Separate college workspaces isolated on one platform, governed by a platform administrator">
      <rect x="20" y="20" width="520" height="40" rx="8" fill={NAVY} />
      <text x="280" y="45" textAnchor="middle" fontFamily="Manrope" fontWeight="700" fontSize="12.5" fill="white">
        Platform administration — approves, suspends, monitors
      </text>
      {orgs.map((o, i) => (
        <g key={o}>
          <rect x={20 + i * 178} y="80" width="164" height="120" rx="10" fill="var(--card)" stroke="var(--border)" />
          <text x={102 + i * 178} y="104" textAnchor="middle" fontFamily="Manrope" fontWeight="700" fontSize="12" fill="var(--foreground)">
            {o}
          </text>
          {['Staff roles', 'Students & alumni', 'Drives & companies'].map((l, j) => (
            <g key={l}>
              <rect x={36 + i * 178} y={116 + j * 24} width="132" height="18" rx="5" fill={j === 0 ? 'var(--accent)' : 'var(--muted)'} />
              <text x={102 + i * 178} y={129 + j * 24} textAnchor="middle" fontFamily="Inter" fontSize="9.5" fill="var(--muted-foreground)">
                {l}
              </text>
            </g>
          ))}
          {i < 2 && <line x1={186 + i * 178} y1="90" x2={186 + i * 178} y2="190" stroke={TEAL} strokeWidth="2" strokeDasharray="3 4" />}
        </g>
      ))}
      <text x="280" y="228" textAnchor="middle" fontFamily="Inter" fontSize="11" fill="var(--muted-foreground)">
        Every record carries its organization; access is resolved from verified membership on each request
      </text>
    </svg>
  );
}
