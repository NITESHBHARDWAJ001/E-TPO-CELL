/**
 * Organization-level permission catalogue and system role templates.
 * Platform permissions are intentionally NOT here — platform authority comes from
 * PlatformAdmin and is checked by requirePlatformAdmin().
 *
 * Adding a permission: add it here, run `npm run db:seed` (idempotent upsert).
 */
export type UserTypeKey = 'ORGANIZATION_STAFF' | 'STUDENT_ALUMNI';
export type ScopeKey = 'ORGANIZATION' | 'DEPARTMENT' | 'BATCH' | 'ASSIGNED' | 'OWN';

export interface PermissionDef {
  key: string;
  module: string;
  description: string;
  critical?: boolean;
  scopable?: boolean; // default true
  userTypes?: UserTypeKey[]; // default staff only
}

const S: UserTypeKey[] = ['ORGANIZATION_STAFF'];
const SA: UserTypeKey[] = ['STUDENT_ALUMNI'];
const BOTH: UserTypeKey[] = ['ORGANIZATION_STAFF', 'STUDENT_ALUMNI'];

export const PERMISSIONS: PermissionDef[] = [
  // Organization administration
  { key: 'organization.settings.read', module: 'organization', description: 'View organization profile and settings', scopable: false },
  { key: 'organization.settings.manage', module: 'organization', description: 'Edit organization profile, verification policy and preferences', critical: true, scopable: false },
  { key: 'academics.manage', module: 'organization', description: 'Manage departments, batches and academic sessions', scopable: false },
  { key: 'academics.read', module: 'organization', description: 'View departments, batches and academic sessions', scopable: false, userTypes: BOTH },

  // Membership
  { key: 'membership.read', module: 'membership', description: 'View organization members' },
  { key: 'membership.invite', module: 'membership', description: 'Invite people to join the organization' },
  { key: 'membership.verify', module: 'membership', description: 'Approve or reject membership requests' },
  { key: 'membership.manage', module: 'membership', description: 'Suspend, reactivate or remove members', critical: true },

  // Roles & permissions
  { key: 'role.read', module: 'roles', description: 'View roles and permission assignments', scopable: false },
  { key: 'role.create', module: 'roles', description: 'Create custom roles', critical: true, scopable: false },
  { key: 'role.update', module: 'roles', description: 'Edit or delete custom roles', critical: true, scopable: false },
  { key: 'role.assign', module: 'roles', description: 'Assign and revoke roles and permission overrides', critical: true },

  // Audit
  { key: 'audit.read', module: 'audit', description: 'View organization audit logs', critical: true, scopable: false },

  // Students
  { key: 'student.profile.read', module: 'students', description: 'View student profiles' },
  { key: 'student.profile.read.own', module: 'students', description: 'View own student profile', userTypes: SA, scopable: false },
  { key: 'student.profile.update.own', module: 'students', description: 'Update own student profile', userTypes: SA, scopable: false },
  { key: 'student.profile.verify', module: 'students', description: 'Verify student profile data' },
  { key: 'student.create', module: 'students', description: 'Create or import student records' },
  { key: 'student.update', module: 'students', description: 'Edit student records' },
  { key: 'student.delete', module: 'students', description: 'Remove student records', critical: true },
  { key: 'student.transition.alumni', module: 'students', description: 'Transition graduating students to alumni' },

  // Alumni
  { key: 'alumni.read', module: 'alumni', description: 'Browse the alumni directory', userTypes: BOTH },
  { key: 'alumni.manage', module: 'alumni', description: 'Manage alumni records, events and engagement' },
  { key: 'alumni.profile.update.own', module: 'alumni', description: 'Update own alumni profile', userTypes: SA, scopable: false },
  { key: 'mentorship.request', module: 'alumni', description: 'Request mentorship from alumni', userTypes: SA, scopable: false },
  { key: 'alumni.mentor', module: 'alumni', description: 'Offer mentorship and respond to mentorship requests', userTypes: SA, scopable: false },
  { key: 'alumni.referral.post', module: 'alumni', description: 'Post referral opportunities', userTypes: SA, scopable: false },
  { key: 'alumni.referral.request', module: 'alumni', description: 'Request referrals from alumni', userTypes: SA, scopable: false },
  { key: 'alumni.event.register', module: 'alumni', description: 'Register for alumni events', userTypes: BOTH, scopable: false },
  { key: 'mentor.assign', module: 'students', description: 'Assign staff mentors to students' },

  // Companies & CRM
  { key: 'company.read', module: 'companies', description: 'View company database' },
  { key: 'company.create', module: 'companies', description: 'Add companies' },
  { key: 'company.update', module: 'companies', description: 'Edit any company' },
  { key: 'company.update.assigned', module: 'companies', description: 'Edit companies assigned to you' },
  { key: 'company.discovery.run', module: 'companies', description: 'Run AI company discovery' },
  { key: 'company.outreach.create', module: 'crm', description: 'Draft outreach messages' },
  { key: 'company.outreach.approve', module: 'crm', description: 'Approve and send outreach messages', critical: true },
  { key: 'crm.pipeline.manage', module: 'crm', description: 'Configure CRM pipeline stages', scopable: false },

  // Placements
  { key: 'placement.drive.read', module: 'placements', description: 'View placement drives', userTypes: BOTH },
  { key: 'placement.drive.create', module: 'placements', description: 'Create placement drives' },
  { key: 'placement.drive.manage', module: 'placements', description: 'Manage placement drives and stages' },
  { key: 'placement.application.read', module: 'placements', description: 'View drive applications' },
  { key: 'placement.application.apply', module: 'placements', description: 'Apply to placement drives', userTypes: SA, scopable: false },
  { key: 'placement.interview.manage', module: 'placements', description: 'Schedule interviews and panels' },
  { key: 'placement.result.publish', module: 'placements', description: 'Publish round and final results' },
  { key: 'placement.offer.manage', module: 'placements', description: 'Record and manage offers' },
  { key: 'placement.policy.manage', module: 'placements', description: 'Configure placement and eligibility policies', scopable: false },
  { key: 'recruiter.manage', module: 'placements', description: 'Invite recruiters and control data release' },

  // Preparation / LMS
  { key: 'preparation.program.read', module: 'preparation', description: 'View learning programmes', userTypes: BOTH },
  { key: 'preparation.program.create', module: 'preparation', description: 'Create learning paths, courses and resources' },
  { key: 'preparation.task.assign', module: 'preparation', description: 'Assign and delegate tasks and milestones' },
  { key: 'preparation.task.review', module: 'preparation', description: 'Review submissions and approve completion' },
  { key: 'preparation.task.submit', module: 'preparation', description: 'Submit assigned tasks', userTypes: SA, scopable: false },

  // Assessments & interviews
  { key: 'assessment.manage', module: 'assessments', description: 'Create question banks and assessments' },
  { key: 'assessment.attempt', module: 'assessments', description: 'Attempt assessments', userTypes: SA, scopable: false },
  { key: 'assessment.results.read', module: 'assessments', description: 'View assessment results' },
  { key: 'interview.ai.practice', module: 'interviews', description: 'Take AI mock interviews', userTypes: SA, scopable: false },
  { key: 'interview.ai.manage', module: 'interviews', description: 'Create interview templates and assign sessions' },
  { key: 'interview.ai.review', module: 'interviews', description: 'Review student AI interview sessions' },

  // Analytics & communication
  { key: 'analytics.view.department', module: 'analytics', description: 'View department analytics' },
  { key: 'analytics.view.organization', module: 'analytics', description: 'View organization-wide analytics', scopable: false },
  { key: 'report.export', module: 'analytics', description: 'Export CSV/PDF reports' },
  { key: 'announcement.create', module: 'communication', description: 'Send targeted announcements' },
  { key: 'integration.manage', module: 'integrations', description: 'Connect email and calendar integrations', critical: true, scopable: false },
];

export const PERMISSION_KEYS = new Set(PERMISSIONS.map((p) => p.key));

export interface RoleTemplate {
  key: string;
  name: string;
  description: string;
  userType: UserTypeKey;
  protected?: boolean;
  defaultScope?: ScopeKey;
  permissions: string[] | '*';
}

const staffAll = PERMISSIONS.filter((p) => (p.userTypes ?? S).includes('ORGANIZATION_STAFF')).map((p) => p.key);

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    key: 'ORGANIZATION_ADMIN',
    name: 'Organization Admin',
    description: 'Full control of the organization workspace, members, roles and settings.',
    userType: 'ORGANIZATION_STAFF',
    protected: true,
    permissions: staffAll,
  },
  {
    key: 'TPO_HEAD',
    name: 'TPO Head',
    description: 'Leads the placement office: drives, companies, outreach approvals, programmes and analytics.',
    userType: 'ORGANIZATION_STAFF',
    permissions: staffAll.filter(
      (k) => !['organization.settings.manage', 'role.create', 'role.update', 'integration.manage', 'student.delete'].includes(k),
    ),
  },
  {
    key: 'TPO_OFFICER',
    name: 'TPO Officer',
    description: 'Runs day-to-day placement operations and employer relations.',
    userType: 'ORGANIZATION_STAFF',
    permissions: [
      'organization.settings.read', 'academics.read', 'membership.read', 'membership.verify',
      'student.profile.read', 'student.profile.verify', 'student.create', 'student.update',
      'mentor.assign', 'alumni.read', 'alumni.manage', 'company.read', 'company.create', 'company.update.assigned', 'company.discovery.run',
      'company.outreach.create', 'placement.drive.read', 'placement.drive.create', 'placement.drive.manage',
      'placement.application.read', 'placement.interview.manage', 'placement.offer.manage', 'recruiter.manage',
      'preparation.program.read', 'assessment.results.read', 'analytics.view.department', 'report.export',
      'announcement.create',
    ],
  },
  {
    key: 'PLACEMENT_COORDINATOR',
    name: 'Placement Coordinator',
    description: 'Coordinates drives and students for an assigned department or batch.',
    userType: 'ORGANIZATION_STAFF',
    defaultScope: 'DEPARTMENT',
    permissions: [
      'academics.read', 'membership.read', 'student.profile.read', 'student.profile.verify',
      'company.read', 'placement.drive.read', 'placement.drive.manage', 'placement.application.read',
      'placement.interview.manage', 'preparation.program.read', 'preparation.task.assign',
      'analytics.view.department', 'announcement.create',
    ],
  },
  {
    key: 'DEPARTMENT_HOD',
    name: 'Head of Department',
    description: 'Oversees students, preparation and analytics for a department.',
    userType: 'ORGANIZATION_STAFF',
    defaultScope: 'DEPARTMENT',
    permissions: [
      'academics.read', 'membership.read', 'membership.verify', 'student.profile.read', 'student.profile.verify',
      'student.update', 'student.transition.alumni', 'mentor.assign', 'alumni.read', 'placement.drive.read',
      'placement.application.read', 'preparation.program.read', 'preparation.program.create',
      'preparation.task.assign', 'preparation.task.review', 'assessment.manage', 'assessment.results.read',
      'interview.ai.review', 'analytics.view.department', 'report.export', 'announcement.create',
    ],
  },
  {
    key: 'FACULTY_COORDINATOR',
    name: 'Faculty Coordinator',
    description: 'Delivers preparation programmes, assigns tasks and reviews student work.',
    userType: 'ORGANIZATION_STAFF',
    defaultScope: 'DEPARTMENT',
    permissions: [
      'academics.read', 'membership.read', 'student.profile.read', 'preparation.program.read',
      'preparation.program.create', 'preparation.task.assign', 'preparation.task.review',
      'assessment.manage', 'assessment.results.read', 'interview.ai.manage', 'interview.ai.review',
    ],
  },
  {
    key: 'MENTOR',
    name: 'Mentor',
    description: 'Guides an assigned group of students.',
    userType: 'ORGANIZATION_STAFF',
    defaultScope: 'ASSIGNED',
    permissions: [
      'academics.read', 'student.profile.read', 'preparation.program.read', 'preparation.task.assign',
      'preparation.task.review', 'assessment.results.read', 'interview.ai.review',
    ],
  },
  {
    key: 'TRAINING_COORDINATOR',
    name: 'Training Coordinator',
    description: 'Builds learning paths, assessments and mock interview programmes.',
    userType: 'ORGANIZATION_STAFF',
    permissions: [
      'academics.read', 'membership.read', 'student.profile.read', 'preparation.program.read',
      'preparation.program.create', 'preparation.task.assign', 'preparation.task.review',
      'assessment.manage', 'assessment.results.read', 'interview.ai.manage', 'interview.ai.review',
      'analytics.view.department', 'announcement.create',
    ],
  },
  {
    key: 'INTERNSHIP_COORDINATOR',
    name: 'Internship Coordinator',
    description: 'Manages internship opportunities and employer relations for internships.',
    userType: 'ORGANIZATION_STAFF',
    permissions: [
      'academics.read', 'membership.read', 'student.profile.read', 'company.read', 'company.create',
      'company.update.assigned', 'company.outreach.create', 'placement.drive.read', 'placement.drive.create',
      'placement.drive.manage', 'placement.application.read', 'placement.offer.manage',
      'analytics.view.department',
    ],
  },
  {
    key: 'STUDENT',
    name: 'Student',
    description: 'Enrolled student: profile, applications, preparation and practice.',
    userType: 'STUDENT_ALUMNI',
    defaultScope: 'OWN',
    permissions: [
      'academics.read', 'student.profile.read.own', 'student.profile.update.own', 'alumni.read',
      'mentorship.request', 'alumni.referral.request', 'alumni.event.register', 'placement.drive.read', 'placement.application.apply', 'preparation.program.read',
      'preparation.task.submit', 'assessment.attempt', 'interview.ai.practice',
    ],
  },
  {
    key: 'ALUMNI',
    name: 'Alumni',
    description: 'Graduate of the organization: alumni profile, networking and mentorship.',
    userType: 'STUDENT_ALUMNI',
    defaultScope: 'OWN',
    permissions: [
      'academics.read', 'student.profile.read.own', 'alumni.read', 'alumni.profile.update.own',
      'alumni.mentor', 'alumni.referral.post', 'alumni.event.register',
    ],
  },
];

export const SYSTEM_ROLE_KEYS = new Set(ROLE_TEMPLATES.map((r) => r.key));
export const PROTECTED_ROLE_KEY = 'ORGANIZATION_ADMIN';
