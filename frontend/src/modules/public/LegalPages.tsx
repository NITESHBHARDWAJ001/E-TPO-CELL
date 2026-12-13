import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Operator identity comes from the server's configuration; nothing is invented when it is missing. */
interface LegalInfo { version: string; entityName: string | null; entityAddress: string | null; grievanceOfficer: string | null; grievanceEmail: string | null }
const useLegal = () => useQuery({ queryKey: ['public', 'legal'], queryFn: () => api.get<LegalInfo>('/public/legal'), staleTime: 300_000 }).data;

function LegalLayout({ title, children }: { title: string; children: ReactNode }) {
  const info = useLegal();
  return (
    <article className="mx-auto max-w-3xl px-5 py-16">
      <h1 className="text-4xl font-extrabold text-primary">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">Version {info?.version ?? '—'}</p>
      {info && !(info.entityName && info.grievanceEmail) && (
        <div role="status" className="mt-6 rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm">
          The operator of this installation has not yet published its legal name and grievance contact. It is not ready for real users until it does.
        </div>
      )}
      <div className="mt-10 space-y-8 text-[15px] leading-relaxed text-foreground/90 [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-primary [&_li]:ml-5 [&_li]:list-disc [&_p+p]:mt-2 [&_ul]:space-y-1.5">
        {children}
      </div>
      <nav aria-label="Legal pages" className="mt-12 flex flex-wrap gap-4 border-t pt-6 text-sm">
        {[['/privacy', 'Privacy notice'], ['/terms', 'Terms of use'], ['/cookies', 'Cookies'], ['/grievance', 'Grievance redressal'], ['/accessibility', 'Accessibility']].map(([to, label]) => <Link key={to} to={to!} className="text-primary hover:underline">{label}</Link>)}
      </nav>
    </article>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => <section><h2>{title}</h2>{children}</section>;

function Contact() {
  const i = useLegal();
  return (
    <ul>
      <li>Operator: {i?.entityName ?? 'not yet published'}{i?.entityAddress ? `, ${i.entityAddress}` : ''}</li>
      <li>Grievance officer: {i?.grievanceOfficer ?? 'not yet published'}</li>
      <li>Email: {i?.grievanceEmail ? <a className="text-primary hover:underline" href={`mailto:${i.grievanceEmail}`}>{i.grievanceEmail}</a> : 'not yet published'}</li>
    </ul>
  );
}

export const PrivacyPage = () => (
  <LegalLayout title="Privacy notice">
    <Section title="Who is responsible">
      <p>This notice is given under India’s Digital Personal Data Protection Act, 2023 and the Information Technology Act, 2000 with its rules. Your college or university decides what institutional data is collected about its students, staff and alumni; the operator below runs the platform and holds your account.</p>
      <Contact />
    </Section>
    <Section title="What we collect and why">
      <ul>
        <li><b>Account</b> (name, email, password hash, optional phone): to create and secure your login.</li>
        <li><b>Institution membership</b> (roles, department, batch, verification): to give you the right access.</li>
        <li><b>Student profile</b> (academics, skills, projects, experience, résumés, date of birth and gender where asked): to check eligibility for drives and apply on your behalf.</li>
        <li><b>Placement records</b> (applications, interviews, offers): to run recruitment and report outcomes in aggregate.</li>
        <li><b>Preparation activity</b> (tasks, assessments, mock interview answers): to give you feedback and let your mentors help.</li>
        <li><b>Security records</b> (sign-in times, IP address, browser, audit trail): to protect accounts and meet legal duties.</li>
        <li><b>Optional integrations</b>: a Gmail authorisation (send only, stored encrypted) for staff who connect it, and a browser push subscription if you turn alerts on.</li>
      </ul>
    </Section>
    <Section title="Who receives it">
      <ul>
        <li>Members of your institution who hold the relevant permission.</li>
        <li>Recruiters, only the student information released for a specific drive or that you chose to share.</li>
        <li>Anyone with your public profile link, only the sections you publish. You can turn the link off.</li>
        <li>Service providers acting for the operator: hosting, email delivery, your browser’s push service, Google (if Gmail is connected), an AI provider and a code-execution sandbox (if enabled). Some of these may process data outside India.</li>
      </ul>
      <p>We do not sell personal data or use it for advertising.</p>
    </Section>
    <Section title="AI features">
      <p>Where enabled, text needed for a feature (for example a résumé or an interview answer) is sent from our servers to an AI provider. Common contact identifiers are removed from résumé text first. AI output can be wrong, is practice help or a draft, and is not a hiring, admission or disciplinary decision. A person makes those decisions.</p>
    </Section>
    <Section title="How long we keep it">
      <p>Account and profile data stay while your account is active. Security and audit logs are kept for at least one year. Placement, offer and assessment records may be kept by the institution where it is required to keep them; after erasure they no longer identify you.</p>
    </Section>
    <Section title="Your rights">
      <ul>
        <li>Download a copy of your data from <b>Account → Your data and privacy</b>.</li>
        <li>Correct your profile yourself, or ask us to.</li>
        <li>Ask for erasure, withdraw consent, name a person to exercise your rights if you die or become incapable (nomination), or raise a grievance, all from the same place.</li>
        <li>We aim to respond within 30 days. If you are not satisfied, you may complain to the Data Protection Board of India.</li>
      </ul>
      <p>Withdrawing consent does not undo processing already done, and some features will stop working.</p>
    </Section>
    <Section title="Children">
      <p>You must be 18 or older to create an account yourself. If a student is under 18, the institution must first obtain verifiable consent from a parent or guardian; do not self-register.</p>
    </Section>
    <Section title="Security and breaches">
      <p>Passwords are hashed with Argon2id, sessions use short-lived tokens with rotating refresh cookies, documents are never served from public links, and every request is checked against your membership. If a breach affects your data we will tell you and the authorities as the law requires.</p>
    </Section>
  </LegalLayout>
);

export const TermsPage = () => (
  <LegalLayout title="Terms of use">
    <Section title="Your account"><p>Give accurate information, keep your password confidential, use only the access your institution gave you, and tell us if you suspect misuse. You must be 18 or older to register yourself.</p></Section>
    <Section title="Institutions">
      <ul>
        <li>Verify members before granting access and give only the permissions needed.</li>
        <li>Have a lawful basis, including consent where required, for the student data you upload and share with recruiters.</li>
        <li>Review and approve anything AI helped write before sending it.</li>
      </ul>
    </Section>
    <Section title="Acceptable use">
      <ul>
        <li>No access to other people’s or institutions’ data, and no attempts to get around permissions or security.</li>
        <li>No unsolicited bulk email, scraping of third-party services, or malicious code.</li>
        <li>No content that is unlawful, defamatory, obscene, harassing, discriminatory, infringing, or that impersonates someone.</li>
        <li>No cheating in assessments.</li>
      </ul>
      <p>Content reported as unlawful may be removed, and accounts may be suspended. Use the grievance process to report it or to appeal.</p>
    </Section>
    <Section title="No guarantee of placement"><p>The platform helps with preparation and recruitment. It does not promise interviews, offers or employment, and employers make their own decisions.</p></Section>
    <Section title="Availability and liability"><p>The service is provided on a reasonable-efforts basis. To the extent the law allows, the operator is not liable for indirect losses. Nothing here limits rights you have by law.</p></Section>
    <Section title="Law and changes"><p>These terms are governed by the laws of India. If they or the privacy notice change materially, you will be asked to accept the new version.</p><Contact /></Section>
  </LegalLayout>
);

export const CookiesPage = () => (
  <LegalLayout title="Cookies and local storage">
    <Section title="Only what is needed to sign you in">
      <ul>
        <li><b>etpo_rt</b>: keeps you signed in (HTTP-only refresh token).</li>
        <li><b>etpo_csrf</b>: protects sign-in refresh and sign-out from cross-site requests.</li>
        <li>Browser storage may remember display preferences such as dark mode. A service worker is installed only if you turn on browser notifications.</li>
      </ul>
      <p>We set no advertising or analytics cookies, so there is no cookie banner to accept. Fonts are loaded from Google Fonts, which receives your IP address as part of serving them.</p>
    </Section>
  </LegalLayout>
);

export const GrievancePage = () => (
  <LegalLayout title="Grievance redressal">
    <Section title="How to complain">
      <p>If you have an account, go to <Link className="text-primary hover:underline" to="/app/account">Account → Your data and privacy</Link> and choose “Grievance”. Otherwise email the grievance officer.</p>
      <Contact />
    </Section>
    <Section title="What happens next">
      <ul>
        <li>Your request is recorded and given a response date of 30 days.</li>
        <li>Complaints about unlawful content are acknowledged and acted on within the shorter periods the IT Rules set.</li>
        <li>If you are not satisfied, you may approach the Data Protection Board of India (for personal data) or another competent authority.</li>
      </ul>
    </Section>
  </LegalLayout>
);

export const AccessibilityPage = () => (
  <LegalLayout title="Accessibility">
    <Section title="Our aim"><p>We aim to meet WCAG 2.1 level AA, in line with the Rights of Persons with Disabilities Act, 2016: keyboard use, labelled controls, screen-reader tables alongside charts, and light and dark themes. A formal accessibility audit has not yet been carried out.</p></Section>
    <Section title="Tell us about a barrier"><p>Contact the grievance officer and describe the page and what went wrong.</p><Contact /></Section>
  </LegalLayout>
);
