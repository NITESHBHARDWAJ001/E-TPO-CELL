import { Link } from 'react-router-dom';
import {
  LuArrowRight, LuBadgeCheck, LuBriefcase, LuBuilding2, LuChartColumn, LuCompass, LuGraduationCap, LuKeyRound, LuListChecks,
  LuMailCheck, LuMessagesSquare, LuRadar, LuShieldCheck, LuSparkles, LuTarget, LuUsers,
} from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { HeroMockup, LifecycleDiagram, PillarsDiagram, TenancyDiagram } from '@/components/brand/illustrations';

export function HomePage() {
  return (
    <>
      {/* Hero */}
      <section className="relative overflow-hidden border-b">
        <div className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_70%_40%,black,transparent_70%)]" aria-hidden />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 py-16 md:py-24 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
              <span className="size-1.5 rounded-full bg-teal" /> Training & Placement Office platform for colleges
            </div>
            <h1 className="text-[2.6rem] font-extrabold leading-[1.05] text-primary sm:text-[3.4rem]">
              Run placements.
              <br />
              Find employers.
              <br />
              <span className="text-teal">Grow careers.</span>
            </h1>
            <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-muted-foreground">
              E-TPO connects everything a placement office does — student records, recruiter relationships, drives, preparation programmes and alumni — so
              every decision is made with the full picture of a student’s journey.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button size="lg" asChild>
                <Link to="/register-organization">
                  Register your college <LuArrowRight />
                </Link>
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link to="/features">Explore the platform</Link>
              </Button>
            </div>
            <p className="mt-4 text-[13px] text-muted-foreground">
              Students and staff: <Link to="/register" className="font-medium text-primary hover:underline">create an account</Link> and join your institution.
            </p>
          </div>
          <HeroMockup className="drop-shadow-sm" />
        </div>
      </section>

      {/* Three pillars */}
      <section className="mx-auto max-w-6xl px-5 py-20">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-bold text-primary">Three pillars, one connected record</h2>
          <p className="mt-3 text-muted-foreground">
            Most colleges run placements across spreadsheets, inboxes and separate learning tools. E-TPO keeps them in one system so work in one area informs the others.
          </p>
        </div>
        <PillarsDiagram className="mx-auto mt-10 max-w-3xl" />
        <div className="mt-12 grid gap-5 md:grid-cols-3">
          <Pillar
            tag="Manage"
            icon={<LuBuilding2 />}
            title="Institutional placement operations"
            points={[
              'Departments, batches and verified student records',
              'Placement drives with configurable eligibility rules',
              'Recruitment stages, interviews, results and offers',
              'Recruiter access limited to what each drive needs',
            ]}
          />
          <Pillar
            tag="Discover"
            icon={<LuRadar />}
            title="Employer intelligence & outreach"
            accent
            points={[
              'Company database with sources and verification dates',
              'Explainable recommendations from your students’ strengths',
              'CRM pipeline with follow-ups and communication history',
              'AI-drafted outreach, sent only after TPO approval',
            ]}
          />
          <Pillar
            tag="Develop"
            icon={<LuGraduationCap />}
            title="Skill development & readiness"
            points={[
              'Learning paths, courses, tasks and milestones',
              'Hierarchical assignment from TPO head to mentors',
              'Assessments and AI mock interviews for practice',
              'Skill-gap analysis against real opportunities',
            ]}
          />
        </div>
      </section>

      {/* Lifecycle */}
      <section className="border-y bg-card">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-20 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-bold text-primary">One account from first semester to alumni</h2>
            <p className="mt-4 text-muted-foreground">
              Students build a verified professional profile, prepare through college-run programmes and apply to drives. When they graduate, the same account becomes
              an alumni profile — keeping their history intact and letting them mentor, refer and recruit the next batch.
            </p>
            <ul className="mt-6 space-y-3 text-sm">
              {[
                ['Profiles verified by the institution', LuBadgeCheck],
                ['Students control what recruiters can see', LuShieldCheck],
                ['Alumni connections mapped to companies', LuUsers],
              ].map(([t, I]) => {
                const Icon = I as typeof LuBadgeCheck;
                return (
                  <li key={t as string} className="flex items-center gap-3">
                    <span className="flex size-7 items-center justify-center rounded-md bg-accent text-accent-foreground">
                      <Icon className="size-4" />
                    </span>
                    {t as string}
                  </li>
                );
              })}
            </ul>
          </div>
          <LifecycleDiagram />
        </div>
      </section>

      {/* Workflow */}
      <section className="mx-auto max-w-6xl px-5 py-20">
        <h2 className="text-3xl font-bold text-primary">How a placement season runs on E-TPO</h2>
        <ol className="mt-10 grid gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-4">
          {[
            { i: LuCompass, t: 'Discover', d: 'Shortlist companies that match your departments’ skills, with the reasons shown for every suggestion.' },
            { i: LuMailCheck, t: 'Engage', d: 'Draft personalised outreach, approve it, and track replies and follow-ups in the company’s CRM record.' },
            { i: LuListChecks, t: 'Run the drive', d: 'Publish the drive, generate the eligible list from your own rules and move candidates through stages.' },
            { i: LuChartColumn, t: 'Learn', d: 'See offers versus unique students placed, department gaps and where preparation should focus next.' },
          ].map((s, n) => (
            <li key={s.t} className="bg-card p-6">
              <div className="flex items-center gap-3">
                <span className="font-display text-sm font-bold text-teal">0{n + 1}</span>
                <s.i className="size-5 text-primary" />
              </div>
              <h3 className="mt-4 font-semibold">{s.t}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{s.d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* By audience */}
      <section className="border-y bg-muted/40">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="text-3xl font-bold text-primary">Built for everyone involved in placements</h2>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Audience to="/for-colleges" icon={<LuBuilding2 />} title="Placement offices" text="Coordinate staff with precise, scoped roles and keep an auditable record of every action." />
            <Audience to="/for-students" icon={<LuTarget />} title="Students" text="Know which opportunities fit, what’s missing and what to practise next." />
            <Audience to="/for-recruiters" icon={<LuBriefcase />} title="Recruiters" text="Manage campus hiring with candidate data released specifically for your drive." />
            <Audience to="/alumni-network" icon={<LuMessagesSquare />} title="Alumni" text="Stay connected, mentor juniors and open doors at your company — on your terms." />
          </div>
        </div>
      </section>

      {/* Security */}
      <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-20 lg:grid-cols-[1fr_1.1fr]">
        <div>
          <h2 className="text-3xl font-bold text-primary">Each institution’s data stays its own</h2>
          <p className="mt-4 text-muted-foreground">
            Every college gets an isolated workspace. Access is granted through verified membership and fine-grained permissions — a coordinator for one department
            sees that department, nothing more.
          </p>
          <ul className="mt-6 grid gap-3 text-sm sm:grid-cols-2">
            {[
              [LuKeyRound, 'Custom roles with a permission matrix'],
              [LuShieldCheck, 'Department and batch scoped access'],
              [LuBadgeCheck, 'Membership verification before access'],
              [LuSparkles, 'AI keys never leave the server'],
            ].map(([I, t]) => {
              const Icon = I as typeof LuKeyRound;
              return (
                <li key={t as string} className="flex items-start gap-2.5">
                  <Icon className="mt-0.5 size-4 shrink-0 text-teal" />
                  {t as string}
                </li>
              );
            })}
          </ul>
        </div>
        <TenancyDiagram />
      </section>

      {/* CTA */}
      <section className="px-5 pb-20">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 rounded-2xl bg-primary px-8 py-12 text-primary-foreground md:flex-row md:items-center">
          <div>
            <h2 className="text-2xl font-bold text-white">Bring your placement office onto E-TPO</h2>
            <p className="mt-2 max-w-xl text-sm text-white/75">
              Submit your institution’s details. Our team verifies every college before its workspace is activated.
            </p>
          </div>
          <div className="flex gap-3">
            <Button variant="accent" size="lg" asChild>
              <Link to="/register-organization">Register your college</Link>
            </Button>
            <Button size="lg" variant="outline" className="border-white/25 bg-transparent text-white hover:bg-white/10" asChild>
              <Link to="/contact">Talk to us</Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}

function Pillar({ tag, icon, title, points, accent }: { tag: string; icon: React.ReactNode; title: string; points: string[]; accent?: boolean }) {
  return (
    <div className="rounded-xl border bg-card p-6">
      <div className="flex items-center gap-2">
        <span className={`flex size-9 items-center justify-center rounded-lg [&_svg]:size-5 ${accent ? 'bg-accent text-accent-foreground' : 'bg-primary/8 text-primary'}`}>{icon}</span>
        <span className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{tag}</span>
      </div>
      <h3 className="mt-4 text-lg font-bold">{title}</h3>
      <ul className="mt-4 space-y-2.5">
        {points.map((p) => (
          <li key={p} className="flex gap-2.5 text-sm text-muted-foreground">
            <span className={`mt-2 size-1.5 shrink-0 rounded-full ${accent ? 'bg-teal' : 'bg-primary/50'}`} />
            {p}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Audience({ to, icon, title, text }: { to: string; icon: React.ReactNode; title: string; text: string }) {
  return (
    <Link to={to} className="group rounded-xl border bg-card p-5 transition-colors hover:border-primary/30">
      <div className="text-primary [&_svg]:size-5">{icon}</div>
      <h3 className="mt-4 font-semibold">{title}</h3>
      <p className="mt-1.5 text-sm text-muted-foreground">{text}</p>
      <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary">
        Learn more <LuArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}
