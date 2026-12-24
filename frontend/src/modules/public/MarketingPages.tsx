import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  LuArrowRight, LuBadgeCheck, LuBot, LuBrain, LuBriefcase, LuBuilding2, LuCalendarCheck, LuChartColumn, LuCircleCheck, LuClipboardList,
  LuFileSearch, LuFileText, LuFilter, LuGraduationCap, LuHandshake, LuKeyRound, LuLayers, LuMail, LuMessagesSquare, LuNetwork,
  LuRadar, LuShieldCheck, LuTarget, LuUserCheck, LuUsers,
} from 'react-icons/lu';
import { Button } from '@/components/ui/button';
import { TenancyDiagram } from '@/components/brand/illustrations';

function PageHero({ eyebrow, title, intro, note, children }: { eyebrow: string; title: string; intro: string; note: string; children?: ReactNode }) {
  return (
    <section className="paper border-b-2 border-[var(--ink)]">
      <div className="mx-auto max-w-6xl px-5 py-14 md:py-20">
        <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-10 md:grid-cols-[1.7fr_1fr]">
          <div>
            <p className="hand text-2xl text-[var(--pen)]">{eyebrow.toLowerCase()}</p>
            <h1 className="serif mt-2 max-w-3xl text-4xl leading-[1.05] md:text-6xl">{title}</h1>
            <p className="mt-5 max-w-2xl text-[17px] leading-relaxed text-[var(--ink-soft)]">{intro}</p>
          </div>
          <div className="board mx-auto w-full max-w-xs">
            <div className="slip rotate-2">
              <span className="pin" aria-hidden />
              <p className="hand text-2xl leading-tight">{note}</p>
            </div>
          </div>
        </div>
        {children}
      </div>
    </section>
  );
}

type Feature = { icon: ReactNode; title: string; text: string };

function FeatureGrid({ items }: { items: Feature[] }) {
  return (
    <dl className="grid gap-x-12 md:grid-cols-2">
      {items.map((f) => (
        <div key={f.title} className="flex gap-4 border-t border-border py-5">
          <span className="mt-0.5 shrink-0 text-primary [&_svg]:size-5">{f.icon}</span>
          <div>
            <dt className="font-semibold">{f.title}</dt>
            <dd className="mt-1 text-[15px] leading-relaxed text-muted-foreground">{f.text}</dd>
          </div>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, intro, children, muted }: { title: string; intro?: string; children: ReactNode; muted?: boolean }) {
  return (
    <section className={muted ? 'paper border-y border-[var(--rule)]' : undefined}>
      <div className="mx-auto max-w-6xl px-5 py-14">
        <h2 className="font-['Fraunces',Georgia,serif] text-3xl font-bold">{title}</h2>
        {intro && <p className="mt-2 max-w-2xl text-muted-foreground">{intro}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </section>
  );
}

function CTA({ title, text, to, label }: { title: string; text: string; to: string; label: string }) {
  return (
    <section className="px-5 pb-20 pt-4">
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 rounded-2xl border bg-card px-8 py-10 md:flex-row md:items-center">
        <div>
          <h2 className="text-xl font-bold text-primary">{title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{text}</p>
        </div>
        <Button size="lg" asChild>
          <Link to={to}>
            {label} <LuArrowRight />
          </Link>
        </Button>
      </div>
    </section>
  );
}

export function FeaturesPage() {
  return (
    <>
      <PageHero
        eyebrow="Platform"
      note="what does it actually do?"
        title="Everything the placement cell keeps in registers and spreadsheets"
        intro="E-TPO is organised around three pillars. Some features need a connected service, such as AI, email or a code sandbox, which each deployment sets up."
      >
      </PageHero>
      <Section title="Foundation">
        <FeatureGrid
          items={[
            { icon: <LuBuilding2 />, title: 'Multi-institution workspaces', text: 'Each college has an isolated workspace, activated only after platform verification.' },
            { icon: <LuKeyRound />, title: 'Roles & permission matrix', text: 'Use built-in role templates or design your own; give one person several roles at once.' },
            { icon: <LuFilter />, title: 'Scoped access', text: 'Limit any role to departments or batches. Coordinators see exactly their students.' },
            { icon: <LuUserCheck />, title: 'Membership verification', text: 'Invitations, college email domains or admin approval — configured per institution.' },
            { icon: <LuClipboardList />, title: 'Audit trail', text: 'Role changes, approvals and settings updates are recorded with who, when and what.' },
            { icon: <LuLayers />, title: 'Academic structure', text: 'Departments, batches and academic sessions that every other module builds on.' },
          ]}
        />
      </Section>
      <Section title="Manage" muted>
        <FeatureGrid
          items={[
            { icon: <LuGraduationCap />, title: 'Student professional profiles', text: 'Academics, skills, projects, internships and resumes with completeness and verification.' },
            { icon: <LuBriefcase />, title: 'Placement drives', text: 'Eligibility rules you define, eligible lists generated automatically, custom recruitment stages.' },
            { icon: <LuCalendarCheck />, title: 'Interviews & attendance', text: 'Panels, schedules, feedback and QR attendance for each round.' },
            { icon: <LuBadgeCheck />, title: 'Offers & outcomes', text: 'Multiple offers per student, with total offers and unique students placed tracked separately.' },
            { icon: <LuHandshake />, title: 'Recruiter portal', text: 'Recruiters see only candidate data released for their drive.' },
            { icon: <LuUsers />, title: 'Alumni network', text: 'Graduates keep their account and can mentor, refer and recruit.' },
          ]}
        />
      </Section>
      <Section title="Discover & Develop">
        <FeatureGrid
          items={[
            { icon: <LuRadar />, title: 'Company discovery', text: 'Companies from official career pages, approved feeds and alumni connections — with sources kept.' },
            { icon: <LuMail />, title: 'Employer CRM & outreach', text: 'Pipeline stages, follow-ups and AI-drafted emails that require TPO approval to send.' },
            { icon: <LuTarget />, title: 'Learning programmes', text: 'Paths, courses, tasks and milestones assigned down a delegation chain.' },
            { icon: <LuFileText />, title: 'Assessments', text: 'Question banks, timed tests and coding questions run in an external sandbox.' },
            { icon: <LuBot />, title: 'AI mock interviews', text: 'Technical, HR and role-specific practice with structured feedback.' },
            { icon: <LuChartColumn />, title: 'Analytics & reports', text: 'Department and batch views with CSV and PDF exports.' },
          ]}
        />
      </Section>
      <CTA title="Ready to set up your college?" text="Register your institution and our team will review it." to="/register-organization" label="Register your college" />
    </>
  );
}

function AudiencePage({ note, eyebrow, title, intro, sections, cta }: { note: string; eyebrow: string; title: string; intro: string; sections: { title: string; items: Feature[] }[]; cta: { title: string; text: string; to: string; label: string } }) {
  return (
    <>
      <PageHero note={note} eyebrow={eyebrow} title={title} intro={intro} />
      {sections.map((s, i) => (
        <Section key={s.title} title={s.title} muted={i % 2 === 1}>
          <FeatureGrid items={s.items} />
        </Section>
      ))}
      <CTA {...cta} />
    </>
  );
}

export const CollegesPage = () => (
  <AudiencePage
    note="“can my coordinator see only CSE?”"
    eyebrow="For colleges"
    title="One office, many hats, no shared password"
    intro="Give every staff member the exact access their job needs, see the whole recruitment pipeline in one place, and keep an auditable record of decisions."
    sections={[
      {
        title: 'Organise your people',
        items: [
          { icon: <LuKeyRound />, title: 'Multiple roles per person', text: 'One officer can be TPO officer, placement coordinator and training coordinator under one account.' },
          { icon: <LuFilter />, title: 'Department-level control', text: 'A “CSE Placement Coordinator” sees CSE students only — enforced by the server, not just hidden in the UI.' },
          { icon: <LuShieldCheck />, title: 'Delegation limits', text: 'Staff can only grant permissions they themselves hold. Admin authority is protected.' },
        ],
      },
      {
        title: 'Run recruitment with your rules',
        items: [
          { icon: <LuClipboardList />, title: 'Configurable eligibility', text: 'CGPA, backlogs, departments, placement policies — defined by your institution, not hardcoded.' },
          { icon: <LuBriefcase />, title: 'Drive operations', text: 'Stages, schedules, attendance and results publication in one workflow.' },
          { icon: <LuChartColumn />, title: 'Honest reporting', text: 'Offers and unique students placed reported separately; empty data shows as empty.' },
        ],
      },
    ]}
    cta={{ title: 'Onboard your institution', text: 'Each college is verified before activation.', to: '/register-organization', label: 'Register your college' }}
  />
);

export const StudentsPage = () => (
  <AudiencePage
    note="“am I eligible?”"
    eyebrow="For students"
    title="Find out before the deadline, not after"
    intro="Build a verified profile once, see which opportunities fit you and why, and practise with the programmes your college assigns."
    sections={[
      {
        title: 'Your profile, your control',
        items: [
          { icon: <LuBadgeCheck />, title: 'Verified by your college', text: 'Academic details are confirmed by your institution, which makes them credible to recruiters.' },
          { icon: <LuShieldCheck />, title: 'Privacy settings', text: 'Choose what appears on your public profile. Recruiters only see what a drive requires.' },
          { icon: <LuFileSearch />, title: 'Resume feedback', text: 'Upload versions of your resume and get AI suggestions to strengthen them.' },
        ],
      },
      {
        title: 'Prepare with purpose',
        items: [
          { icon: <LuTarget />, title: 'Matched opportunities', text: 'See matched skills, missing skills and eligibility for each drive.' },
          { icon: <LuBot />, title: 'Mock interviews', text: 'Practise technical and HR interviews. Feedback is guidance, never a hiring verdict.' },
          { icon: <LuCircleCheck />, title: 'Milestones', text: 'Track assigned tasks, deadlines and reviewer feedback in one dashboard.' },
        ],
      },
    ]}
    cta={{ title: 'Join your college on E-TPO', text: 'Create an account, then request to join your institution.', to: '/register', label: 'Create an account' }}
  />
);

export const RecruitersPage = () => (
  <AudiencePage
    note="“where are my shortlisted students?”"
    eyebrow="For recruiters"
    title="Hire from campus without chasing an Excel file"
    intro="Work with placement offices through a dedicated portal. Recruiter access is invited or verified by each college and limited to the drives you run."
    sections={[
      {
        title: 'What you can do',
        items: [
          { icon: <LuBriefcase />, title: 'Post roles and requirements', text: 'Share job descriptions, eligibility and stages with the placement office.' },
          { icon: <LuUsers />, title: 'Review applicants', text: 'See the candidates the placement office releases for your drive, with the details it shares.' },
          { icon: <LuCalendarCheck />, title: 'Record and follow up', text: 'Record round outcomes and interview feedback, and see the offers made.' },
        ],
      },
      {
        title: 'Where a college turns on company-run drives',
        items: [
          { icon: <LuFilter />, title: 'Shortlist and test', text: 'Filter released candidates and set online tests, approved by the placement office before students see them.' },
          { icon: <LuCalendarCheck />, title: 'Interviews and visits', text: 'Plan interview panels and request campus visit dates.' },
          { icon: <LuBadgeCheck />, title: 'Propose offers', text: 'Send offers with a letter for the placement office to review and record.' },
        ],
      },
    ]}
    cta={{ title: 'Hiring from a college on E-TPO?', text: 'Ask the placement office for an invitation, or contact us.', to: '/contact', label: 'Contact us' }}
  />
);

export const AlumniPage = () => (
  <>
    <PageHero
      eyebrow="Alumni network"
      note="“can I still help, even if I’m busy?”"
      title="Your seniors didn’t disappear. They graduated."
      intro="Students become alumni on the same account. Their history stays intact, and they decide how — and whether — to stay involved."
    >
    </PageHero>
    <Section title="Ways alumni help">
      <FeatureGrid
        items={[
          { icon: <LuMessagesSquare />, title: 'Mentorship', text: 'Accept mentorship requests from students when you have time.' },
          { icon: <LuHandshake />, title: 'Referrals', text: 'Share referral opportunities at your company with eligible students.' },
          { icon: <LuNetwork />, title: 'Company connections', text: 'Help the placement office reach the right recruiters, with your consent.' },
        ]}
      />
    </Section>
    <CTA title="Already graduated?" text="Sign in with your existing account or ask your college for an invitation." to="/login" label="Sign in" />
  </>
);

export const AIPage = () => (
  <>
    <PageHero
      eyebrow="AI & automation"
      note="who presses send?"
      title="It writes the first draft. You do the deciding."
      intro="E-TPO uses AI to save time on research, drafting and practice. Every recommendation shows its reasons, every email waits for approval, and every evaluation is labelled as practice feedback."
    />
    <Section title="Where AI helps">
      <FeatureGrid
        items={[
          { icon: <LuRadar />, title: 'Company research', text: 'Summarises permitted public information and hiring requirements, citing sources.' },
          { icon: <LuMail />, title: 'Outreach drafts', text: 'Personalised campus recruitment emails and follow-ups — sent only after TPO approval.' },
          { icon: <LuBrain />, title: 'Explainable matching', text: 'Student–opportunity matches list matched and missing skills instead of an opaque score.' },
          { icon: <LuFileSearch />, title: 'Resume parsing & feedback', text: 'Extracts structured data for the student to confirm and suggests improvements.' },
          { icon: <LuBot />, title: 'Mock interviews', text: 'Adaptive questions and structured feedback on accuracy, clarity and approach.' },
          { icon: <LuMessagesSquare />, title: 'Reply classification', text: 'Sorts recruiter replies and suggests a next step for the TPO to confirm.' },
        ]}
      />
    </Section>
    <Section title="Safeguards" muted>
      <ul className="grid gap-4 text-sm md:grid-cols-2">
        {[
          'AI keys stay on the server; browsers never call the AI provider directly.',
          'AI output is validated against strict schemas before it is stored or shown.',
          'No LinkedIn scraping or automated messaging — links and drafts are provided for manual use.',
          'Bulk email has sending limits, duplicate detection, opt-out handling and an approval history.',
          'Mock-interview scores are practice feedback, never a hiring decision.',
          'If AI is not configured, the rest of the platform keeps working.',
        ].map((t) => (
          <li key={t} className="flex gap-3 rounded-lg border bg-card p-4">
            <LuShieldCheck className="mt-0.5 size-4 shrink-0 text-teal" />
            {t}
          </li>
        ))}
      </ul>
    </Section>
    <CTA title="See it in your institution" text="Register your college to get a workspace." to="/register-organization" label="Register your college" />
  </>
);

export const AboutPage = () => (
  <>
    <PageHero
      eyebrow="About"
      note="why another portal?"
      title="Built for the room with the long queue outside"
      intro="Placement officers juggle employers, students, faculty and data that lives in a dozen places. E-TPO is built to give them one trustworthy system — and to give students a clearer path from classroom to career."
    />
    <Section title="What we believe">
      <div className="grid gap-5 md:grid-cols-3">
        {[
          ['Institutions own their data', 'Every college’s workspace is isolated. Platform administrators manage workspaces, not student records.'],
          ['Automation should be accountable', 'AI drafts and suggests; authorised people approve. Decisions are recorded in an audit trail.'],
          ['Students deserve transparency', 'Students see why an opportunity fits, what’s missing, and who can see their profile.'],
        ].map(([t, d]) => (
          <div key={t} className="rounded-xl border bg-card p-6">
            <h3 className="font-semibold">{t}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{d}</p>
          </div>
        ))}
      </div>
    </Section>
    <Section title="Multi-institution by design" muted>
      <TenancyDiagram className="max-w-2xl" />
    </Section>
  </>
);

const faqs: [string, string][] = [
  ['Who can register an organization?', 'An authorised representative of a college or university submits the registration form. The platform team verifies the institution before activating its workspace and inviting the first Organization Admin.'],
  ['How do students and staff join?', 'They create an account and request to join their institution, or accept an invitation. Membership is verified — by invitation, college email domain or administrator approval — before any institutional access is granted.'],
  ['Can one person hold several roles?', 'Yes. A staff member can hold several roles in the same organization through one account, and each role can be limited to specific departments or batches.'],
  ['Can colleges create their own roles?', 'Yes. Organization Admins can build custom roles from the permission catalogue. Staff can never grant permissions beyond what they hold themselves.'],
  ['What happens when a student graduates?', 'Their account transitions to an alumni profile. Their history is preserved, and they choose how to participate in mentorship and referrals.'],
  ['Does E-TPO scrape LinkedIn?', 'No. Company discovery uses permitted sources such as official career pages, approved job feeds and verified alumni connections. LinkedIn links and message drafts are provided for manual use only.'],
  ['Are AI interview scores used for hiring?', 'No. AI evaluations are practice feedback for students and faculty. They are not hiring decisions.'],
  ['What needs extra setup?', 'AI features, sending email through Gmail and running coding questions each rely on an external service that has to be configured. Company-run drives are switched off until a college turns them on.'],
];

export const FaqPage = () => (
  <>
    <PageHero note="“sir, one doubt…”" eyebrow="FAQ" title="Questions worth asking first" intro="If your question isn’t answered here, contact us and we’ll get back to you." />
    <section className="mx-auto max-w-3xl px-5 py-14">
      <div className="divide-y rounded-xl border bg-card">
        {faqs.map(([q, a]) => (
          <details key={q} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
              {q}
              <span className="text-muted-foreground transition-transform group-open:rotate-45">+</span>
            </summary>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{a}</p>
          </details>
        ))}
      </div>
      <p className="mt-6 text-sm text-muted-foreground">
        Still have questions? <Link to="/contact" className="font-medium text-primary hover:underline">Contact us</Link>.
      </p>
    </section>
  </>
);
