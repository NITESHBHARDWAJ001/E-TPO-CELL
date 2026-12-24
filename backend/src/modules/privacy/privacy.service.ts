/** Data principal rights: export, requests with a response deadline, and account erasure. */
import type { Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { hashPassword, randomToken } from '../../lib/crypto.js';
import { audit } from '../../services/audit.js';
import { notify } from '../../services/notify.js';
import { deleteStoredFile } from '../../services/storage/index.js';

export const RESPONSE_DAYS = 30;
export const requestBody = z.object({
  type: z.enum(['ACCESS', 'CORRECTION', 'ERASURE', 'NOMINATION', 'CONSENT_WITHDRAWAL', 'GRIEVANCE']),
  details: z.string().trim().min(10, 'Tell us a little more (at least 10 characters)').max(3000),
});
export const updateBody = z.object({
  status: z.enum(['IN_PROGRESS', 'RESOLVED', 'REJECTED']),
  response: z.string().trim().min(5).max(3000),
});

export async function createRequest(userId: string, input: z.infer<typeof requestBody>, req: Request) {
  const open = await prisma.privacyRequest.count({ where: { userId, status: { in: ['OPEN', 'IN_PROGRESS'] } } });
  if (open >= 5) throw conflict('You already have several open requests. Please wait for a response.');
  const r = await prisma.privacyRequest.create({ data: { userId, ...input, dueAt: new Date(Date.now() + RESPONSE_DAYS * 86_400_000) } });
  await audit({ action: 'privacy.request_created', entityType: 'PrivacyRequest', entityId: r.id, actorUserId: userId, metadata: { type: input.type }, req });
  const admins = await prisma.platformAdmin.findMany({ select: { userId: true } });
  await notify({ userIds: admins.map((a) => a.userId), type: 'privacy.request', title: `New ${input.type.toLowerCase().replace('_', ' ')} request`, body: `Respond by ${r.dueAt.toDateString()}.`, link: '/app/platform/privacy', severity: 'WARNING' });
  return r;
}

export const myRequests = (userId: string) => prisma.privacyRequest.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 });

export const allRequests = () =>
  prisma.privacyRequest.findMany({ orderBy: [{ status: 'asc' }, { dueAt: 'asc' }], take: 200, include: { user: { select: { id: true, fullName: true, email: true, deletedAt: true } } } });

export async function updateRequest(adminUserId: string, id: string, input: z.infer<typeof updateBody>, req: Request) {
  const r = await prisma.privacyRequest.findUnique({ where: { id } });
  if (!r) throw notFound('Request');
  if (r.status === 'RESOLVED' || r.status === 'REJECTED') throw conflict('This request is already closed');
  const closed = input.status !== 'IN_PROGRESS';
  const u = await prisma.privacyRequest.update({ where: { id }, data: { ...input, handledById: adminUserId, resolvedAt: closed ? new Date() : null } });
  await audit({ action: 'privacy.request_updated', entityType: 'PrivacyRequest', entityId: id, actorUserId: adminUserId, metadata: { status: input.status }, req });
  await notify({ userIds: [r.userId], type: 'privacy.update', title: `Your privacy request is ${input.status.toLowerCase().replace('_', ' ')}`, body: input.response.slice(0, 160), link: '/app/account' });
  return u;
}

/** Everything held about one person, in a machine-readable form. Secrets (password hash, tokens) are never included. */
export async function exportData(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true, fullName: true, phone: true, createdAt: true, lastLoginAt: true, emailVerifiedAt: true } });
  const memberships = await prisma.organizationMembership.findMany({ where: { userId }, include: { organization: { select: { name: true } }, roles: { select: { role: { select: { name: true } }, assignedAt: true, revokedAt: true } } } });
  const ids = memberships.map((m) => m.id);
  const where = { membershipId: { in: ids } };
  const [profiles, applications, offers, attempts, interviews, tasks, enrollments, notifications, consents, requests, sessions, companyTests, alumni, experiences, offerReports, officeQuestions] = await Promise.all([
    prisma.studentProfile.findMany({ where: { userId }, include: { semesters: true, backlogs: true, skills: true, projects: true, experiences: true, certifications: true, achievements: true, resumes: { select: { version: true, createdAt: true, file: { select: { originalName: true, sizeBytes: true } } } } } }),
    prisma.driveApplication.findMany({ where, select: { status: true, createdAt: true, drive: { select: { title: true, company: { select: { name: true } } } } } }),
    prisma.offer.findMany({ where, select: { title: true, ctcLpa: true, status: true, createdAt: true, company: { select: { name: true } } } }),
    prisma.assessmentAttempt.findMany({ where, select: { status: true, startedAt: true, submittedAt: true, percent: true, passed: true } }),
    prisma.interviewSession.findMany({ where, include: { turns: true } }),
    prisma.taskAssignee.findMany({ where, select: { status: true, completedAt: true, feedback: true, task: { select: { title: true } } } }),
    prisma.pathEnrollment.findMany({ where, select: { path: { select: { title: true } } } }),
    prisma.notification.findMany({ where: { userId }, select: { title: true, body: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 500 }),
    prisma.consentRecord.findMany({ where: { userId }, select: { document: true, version: true, acceptedAt: true, ipAddress: true } }),
    prisma.privacyRequest.findMany({ where: { userId } }),
    prisma.session.findMany({ where: { userId }, select: { createdAt: true, ipAddress: true, userAgent: true }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.companyTestAttempt.findMany({ where: { application: where }, select: { status: true, startedAt: true, submittedAt: true, percent: true, captureConsentAt: true, test: { select: { title: true } }, answers: { select: { questionId: true, response: true } }, events: { select: { kind: true, at: true } } } }),
    prisma.alumniProfile.findMany({ where: { userId }, include: { employments: true } }),
    prisma.interviewExperience.findMany({ where, select: { role: true, year: true, rounds: true, outcome: true, difficulty: true, advice: true, anonymous: true, status: true, createdAt: true, company: { select: { name: true } } } }),
    prisma.offerReport.findMany({ where, select: { companyName: true, title: true, kind: true, ctcLpa: true, stipendMonthly: true, location: true, joiningDate: true, bondMonths: true, bondAmount: true, bondDocuments: true, bondNote: true, status: true, reviewNote: true, createdAt: true } }),
    prisma.officeQuestion.findMany({ where, select: { status: true, createdAt: true, drive: { select: { title: true } }, messages: { orderBy: { createdAt: 'asc' }, select: { body: true, fromOffice: true, createdAt: true } } } }),
  ]);
  return { generatedAt: new Date().toISOString(), account: user, memberships, profiles, applications, offers, assessmentAttempts: attempts, companyTests, alumniProfiles: alumni, interviewExperiences: experiences, offerReports, officeQuestions, mockInterviews: interviews, tasks, programmes: enrollments, notifications, consents, privacyRequests: requests, recentSignIns: sessions };
}

/**
 * Erasure: removes personal content and anonymises the account. Placement, offer, assessment and audit records that
 * institutions must keep stay, but no longer point to an identifiable person.
 */
export async function eraseUser(adminUserId: string, requestId: string, req: Request) {
  const r = await prisma.privacyRequest.findUnique({ where: { id: requestId } });
  if (!r) throw notFound('Request');
  if (r.type !== 'ERASURE') throw badRequest('Only an erasure request can erase an account');
  if (r.status === 'RESOLVED' || r.status === 'REJECTED') throw conflict('This request is already closed');
  const userId = r.userId;
  if (await prisma.platformAdmin.findUnique({ where: { userId } })) throw badRequest('Remove platform administrator access before erasing this account');

  const files = await prisma.fileAsset.findMany({ where: { ownerUserId: userId, purpose: { in: ['RESUME', 'SUBMISSION'] } }, select: { id: true } });
  const ids = (await prisma.organizationMembership.findMany({ where: { userId }, select: { id: true } })).map((m) => m.id);
  // Letters sent in for checking. Letters of recorded offers stay with the college's placement record.
  const letters = (await prisma.offerReport.findMany({ where: { membershipId: { in: ids }, letterFileId: { not: null } }, select: { letterFileId: true } })).map((r) => ({ id: r.letterFileId! }));
  const passwordHash = await hashPassword(randomToken(32));
  const now = new Date();

  await prisma.$transaction([
    prisma.studentProfile.deleteMany({ where: { userId } }),
    prisma.interviewSession.deleteMany({ where: { membershipId: { in: ids } } }),
    prisma.alumniProfile.deleteMany({ where: { userId } }),
    prisma.offerReport.deleteMany({ where: { membershipId: { in: ids } } }),
    // An answer the office published is its own wording and names nobody, so only the conversation goes.
    prisma.officeQuestion.deleteMany({ where: { membershipId: { in: ids }, publishedAt: null } }),
    prisma.officeQuestionMessage.deleteMany({ where: { question: { membershipId: { in: ids } } } }),
    prisma.interviewExperience.deleteMany({ where: { membershipId: { in: ids } } }),
    prisma.membershipRole.updateMany({ where: { membershipId: { in: ids }, revokedAt: null }, data: { revokedAt: now, revokeReason: 'account_erased' } }),
    prisma.organizationMembership.updateMany({ where: { userId }, data: { deletedAt: now } }),
    prisma.session.deleteMany({ where: { userId } }),
    prisma.verificationToken.deleteMany({ where: { userId } }),
    prisma.pushSubscription.deleteMany({ where: { userId } }),
    prisma.notification.deleteMany({ where: { userId } }),
    prisma.notificationPreference.deleteMany({ where: { userId } }),
    prisma.announcementRecipient.deleteMany({ where: { userId } }),
    prisma.mailConnection.deleteMany({ where: { userId } }),
    prisma.user.update({ where: { id: userId }, data: { email: `erased-${userId}@erased.invalid`, fullName: 'Erased user', phone: null, passwordHash, totpSecretEnc: null, totpEnabledAt: null, recoveryCodes: [], status: 'DISABLED', deletedAt: now } }),
    prisma.privacyRequest.update({ where: { id: requestId }, data: { status: 'RESOLVED', resolvedAt: now, handledById: adminUserId, details: '[erased]', response: 'Your account and personal data have been erased.' } }),
  ]);
  for (const f of [...files, ...letters]) await deleteStoredFile(f.id);
  await audit({ action: 'privacy.user_erased', entityType: 'User', entityId: userId, actorUserId: adminUserId, metadata: { files: files.length }, req });
  return { erased: true };
}
