# Legal compliance checklist (India)

Not legal advice. Have a lawyer review the legal pages and this list. Checked 13 December 2026 against secondary sources; verify against the Gazette text.

## In the product
| Requirement | Source | Where |
|---|---|---|
| Privacy notice | DPDP Act s.5; SPDI Rules r.4 | `/privacy` |
| Named grievance officer, published | SPDI r.5(9); IT Rules 2021 | `/grievance`, set by environment variables |
| Terms of use and prohibited content | IT Rules 2021 r.3 | `/terms` |
| Recorded, versioned consent | DPDP s.6 | signup and consent prompt, `ConsentRecord` |
| No self-registration under 18 | DPDP s.9 | signup declaration |
| Access, correction, erasure, nomination, withdrawal, grievance | DPDP ss.11-14 | Account > Your data and privacy; Super Admin > Privacy requests (30-day due date) |
| Cookie statement | good practice | `/cookies` (only essential cookies) |
| Accessibility statement | RPwD Act 2016 | `/accessibility` |

## The operator must do (software cannot)
- [ ] Set `LEGAL_ENTITY_NAME`, `LEGAL_ENTITY_ADDRESS`, `GRIEVANCE_OFFICER_NAME`, `GRIEVANCE_OFFICER_EMAIL` (production will not start without name, officer and email).
- [ ] Appoint the grievance officer; answer within the due date. IT Rules set much shorter times for complaints about unlawful content.
- [ ] Sign a data processing agreement with each college and with vendors (hosting, email, AI provider, sandbox, Google).
- [ ] Get verifiable parental consent for any student under 18 whose data a college uploads or imports.
- [ ] Keep logs at least one year (DPDP Rules) and at least 180 days in India (CERT-In); synchronise server clocks with NTP (NIC or NPL).
- [ ] Decide hosting region and review cross-border transfers to the AI provider and others.
- [ ] Review whether you are a "Significant Data Fiduciary".
- [ ] Get an independent security test and accessibility audit.

## Dates
The DPDP Rules 2025 were notified on 13 November 2025; the main duties (notice, safeguards, breach reporting, rights, children) apply from **13 May 2027**. Until then the IT Act and SPDI Rules still apply.

## Incident response
1. Contain: revoke sessions and keys, take the affected service offline if needed, preserve logs.
2. **Within 6 hours** of noticing: report to CERT-In (incident@cert-in.org.in).
3. Under DPDP (from 13 May 2027): tell affected people without delay, notify the Data Protection Board promptly and send the detailed report within 72 hours.
4. Tell the affected colleges, fix the cause, record what happened.
