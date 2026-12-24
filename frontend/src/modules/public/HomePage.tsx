/**
 * The landing page is built around the thing every student knows: the notice board outside the placement cell.
 * Every name, number and date on the pinned slips is a labelled sample, not a claim about real people or results.
 */
import { Link } from 'react-router-dom';
import { LuArrowRight } from 'react-icons/lu';

export function HomePage() {
  return (
    <div className="paper">
      <section className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] items-center gap-12 px-5 pb-16 pt-12 lg:grid-cols-[1fr_1.05fr] lg:pt-20">
        <div>
          <p className="hand text-2xl text-[var(--pen)]">for college placement cells</p>
          <h1 className="serif mt-2 text-[3.2rem] leading-[0.98] sm:text-[4.6rem]">
            The shortlist
            <br />
            is <span className="marked">out.</span>
          </h1>
          <p className="mt-7 max-w-md text-lg leading-relaxed text-[var(--ink-soft)]">
            And nobody has to push through a crowd to read it. E-TPO is where your placement office posts drives, works out who is eligible, runs the test and writes down who got the offer.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link to="/register-organization" className="ink-button">
              Register your college <LuArrowRight className="size-4" />
            </Link>
            <Link to="/login" className="ink-link">I already have an account</Link>
          </div>
          <p className="mt-5 text-sm text-[var(--ink-soft)]">
            Student? <Link to="/register" className="ink-link">Make your account</Link>, then ask your college to let you in.
          </p>
        </div>
        <NoticeBoard />
      </section>

      <section className="border-y-2 border-[var(--ink)] bg-[var(--sheet)]">
        <div className="mx-auto max-w-4xl px-5 py-16 md:py-20">
          <h2 className="serif text-4xl leading-tight sm:text-5xl">Messages a placement officer gets at 10 pm</h2>
          <p className="mt-3 text-[var(--ink-soft)]">And where the answer lives, so it doesn’t have to be typed again.</p>
          <ol className="mt-10">
            {MESSAGES.map((m) => (
              <li key={m.ask} className="grid gap-3 border-t border-dashed border-[var(--rule)] py-7 md:grid-cols-2 md:gap-10">
                <p className="chat">{m.ask}</p>
                <p className="leading-relaxed text-[var(--ink-soft)]">{m.answer}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-16 md:py-24">
        <h2 className="serif text-4xl sm:text-5xl">Four people, one record</h2>
        <div className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {PEOPLE.map((p, i) => (
            <Link key={p.to} to={p.to} className={`slip group block ${i % 2 ? 'rotate-1' : '-rotate-1'}`}>
              <span className="pin" aria-hidden />
              <h3 className="serif text-2xl">{p.who}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[var(--ink-soft)]">{p.line}</p>
              <span className="ink-link mt-4 inline-block text-sm">{p.more}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="border-t-2 border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 md:py-20 lg:grid-cols-[1fr_1.3fr]">
          <div>
            <h2 className="serif text-4xl leading-tight text-[var(--paper)] sm:text-5xl">Things we won’t pretend</h2>
            <p className="hand mt-4 text-2xl text-[var(--marker)]">better you hear it now</p>
          </div>
          <dl className="space-y-7">
            {LIMITS.map((l) => (
              <div key={l.t} className="border-l-4 border-[var(--marker)] pl-5">
                <dt className="text-lg font-semibold">{l.t}</dt>
                <dd className="mt-1 leading-relaxed opacity-75">{l.d}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-5 py-16 md:py-24">
        <div className="slip text-center">
          <span className="pin" aria-hidden />
          <p className="mono text-xs uppercase tracking-[0.2em] text-[var(--ink-soft)]">Notice</p>
          <h2 className="serif mt-3 text-4xl">Put your placement cell on it</h2>
          <p className="mx-auto mt-3 max-w-md text-[var(--ink-soft)]">Send us your college’s details. A person checks them before the workspace opens.</p>
          <div className="mt-7 flex flex-wrap justify-center gap-x-6 gap-y-3">
            <Link to="/register-organization" className="ink-button">Register your college</Link>
            <Link to="/contact" className="ink-link self-center">Ask a question first</Link>
          </div>
        </div>
      </section>
    </div>
  );
}

const MESSAGES = [
  { ask: '“Sir, I have one backlog. Am I eligible?”', answer: 'The office writes the criteria once. Each student sees whether they meet them and which one they miss.' },
  { ask: '“Ma’am, is the list out? Is my name there?”', answer: 'Results are published to the student’s own page and they get a notification. Nobody else’s marks are on show.' },
  { ask: '“The company wants the CSE students’ résumés by morning.”', answer: 'Release the candidates for that drive. The recruiter signs in and sees those students, with only the details you chose to share.' },
  { ask: '“How many are placed this year? The principal is asking.”', answer: 'Open the placement figures. Offers and students placed are counted separately, so two offers for one person don’t become two people.' },
];

const PEOPLE = [
  { to: '/for-colleges', who: 'The office', line: 'Drives, eligibility, rounds and offers, with each coordinator limited to their own department.', more: 'For colleges' },
  { to: '/for-students', who: 'The student', line: 'One verified profile. What’s open, whether they qualify, what to practise before Thursday.', more: 'For students' },
  { to: '/for-recruiters', who: 'The company', line: 'Sees the candidates released for its drive. Shortlists, tests and schedules where the college allows it.', more: 'For recruiters' },
  { to: '/alumni-network', who: 'The senior who left', line: 'Keeps the same account. Can mentor or refer when they have time, and say no when they don’t.', more: 'For alumni' },
];

const LIMITS = [
  { t: 'An online test can’t see the phone under the desk.', d: 'We record tab switches and copy attempts, and can take camera and screen snapshots with consent. For a test that must be clean, seat people in a lab.' },
  { t: 'The AI doesn’t send anything by itself.', d: 'It drafts an email or a set of interview questions. A person reads it and decides.' },
  { t: 'We have no placement percentage to show you.', d: 'Your figures come from your own drives. Until you run one, the page is empty, and that is what it should say.' },
];

const ROLLS = [['22CS014', 'Selected'], ['22CS027', 'Round 2'], ['22EC008', 'Round 2'], ['22ME041', 'On hold']] as const;

function NoticeBoard() {
  return (
    <figure className="board" aria-label="Sample notice board: a drive notice, a shortlist and a reminder note">
      <div className="slip -rotate-2 sm:w-[72%]">
        <span className="pin" aria-hidden />
        <p className="mono text-[11px] uppercase tracking-[0.18em] text-[var(--ink-soft)]">Placement cell · sample notice</p>
        <p className="serif mt-2 text-2xl">Campus drive, Friday</p>
        <p className="mt-1 text-sm text-[var(--ink-soft)]">Graduate Engineer Trainee. CGPA 6.5 and above, no active backlogs. Apply by Wednesday, 5 pm.</p>
      </div>
      <div className="slip mono ml-auto -mt-3 rotate-2 text-sm sm:w-[62%]">
        <span className="pin" aria-hidden />
        <p className="font-semibold uppercase tracking-wider">Shortlist</p>
        <ul className="mt-2 space-y-1.5">
          {ROLLS.map(([roll, state]) => (
            <li key={roll} className="flex justify-between border-b border-dashed border-[var(--rule)] pb-1">
              <span>{roll}</span>
              <span className={state === 'Selected' ? 'marked font-semibold' : 'text-[var(--ink-soft)]'}>{state}</span>
            </li>
          ))}
        </ul>
        <span className="stamp" aria-hidden>Published</span>
      </div>
      <p className="sticky-note hand mt-6 -rotate-3 sm:-mt-6 text-2xl">bring your ID card + 2 copies of résumé!</p>
    </figure>
  );
}
