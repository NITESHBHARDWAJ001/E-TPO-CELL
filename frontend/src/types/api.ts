export type MembershipUserType = 'ORGANIZATION_STAFF' | 'STUDENT_ALUMNI';
export type MembershipStatus = 'PENDING_VERIFICATION' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED' | 'LEFT';
export type ScopeType = 'ORGANIZATION' | 'DEPARTMENT' | 'BATCH' | 'ASSIGNED' | 'OWN';
export type OrgStatus = 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  emailVerified: boolean;
  createdAt: string;
  isPlatformAdmin: boolean;
  consentRequired: boolean;
  twoFactor?: { on: boolean; recoveryCodesLeft: number };
  memberships: {
    id: string;
    status: MembershipStatus;
    userType: MembershipUserType;
    organization: { id: string; name: string; slug: string; shortName: string | null; status: OrgStatus };
    roles: { key: string; name: string }[];
  }[];
  /** Recruiter portal access (one per organization the user recruits from). */
  recruiterAccounts: { id: string; organization: { id: string; name: string }; company: { id: string; name: string } }[];
}

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface EffectiveScope {
  organization: boolean;
  departmentIds: string[];
  batchIds: string[];
  assigned: boolean;
  own: boolean;
}

export interface OrgMe {
  organization: { id: string; name: string; shortName: string | null; slug: string; city: string | null; state: string | null; status: OrgStatus };
  membershipId: string;
  userType: MembershipUserType;
  departmentId: string | null;
  batchId: string | null;
  roles: string[];
  permissions: Record<string, EffectiveScope>;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  activeMembers: number;
  batches: number;
}

export interface Batch {
  id: string;
  name: string;
  programme: string;
  startYear: number;
  graduationYear: number;
  isActive: boolean;
  departmentId: string | null;
  department: { id: string; code: string; name: string } | null;
  activeMembers: number;
}

export interface AcademicSession {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
}

export interface RoleSummary {
  id: string;
  key: string;
  name: string;
  description: string | null;
  userType: MembershipUserType;
  isSystem: boolean;
  isProtected: boolean;
  defaultScope: ScopeType;
  activeAssignments: number;
  permissions: string[];
}

export interface PermissionDef {
  key: string;
  module: string;
  description: string;
  isCritical: boolean;
  scopable: boolean;
  allowedUserTypes: MembershipUserType[];
}

export interface RoleAssignment {
  id: string;
  scopeType: ScopeType;
  departmentIds: string[];
  batchIds: string[];
  assignedAt: string;
  role: { id: string; key: string; name: string; isSystem: boolean; isProtected: boolean };
}

export interface Member {
  id: string;
  status: MembershipStatus;
  userType: MembershipUserType;
  title: string | null;
  studentId: string | null;
  employeeId: string | null;
  requestedAt: string;
  verifiedAt: string | null;
  verificationMethod: string | null;
  verificationNote: string | null;
  createdAt: string;
  department: { id: string; code: string; name: string } | null;
  batch: { id: string; name: string; graduationYear: number } | null;
  user: { id: string; fullName: string; email: string; emailVerifiedAt: string | null; lastLoginAt: string | null };
  roles: RoleAssignment[];
}

export interface MemberDetail extends Member {
  overrides: {
    id: string;
    effect: 'GRANT' | 'DENY';
    scopeType: ScopeType;
    departmentIds: string[];
    batchIds: string[];
    reason: string;
    expiresAt: string | null;
    createdAt: string;
    permission: { key: string; description: string };
  }[];
}

export interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
  actorType: string;
  actor: { fullName: string; email: string } | null;
  organization?: { name: string } | null;
}

export interface RoleHistoryEntry {
  id: string;
  action: string;
  roleKey: string | null;
  permissionKey: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
  actor: { fullName: string } | null;
  targetMembership: { id: string; user: { fullName: string } } | null;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
  readAt: string | null;
  createdAt: string;
}

export interface RegistrationRequest {
  id: string;
  institutionName: string;
  institutionType: string;
  website: string | null;
  officialEmailDomain: string | null;
  addressLine: string | null;
  city: string;
  state: string;
  country: string;
  postalCode: string | null;
  affiliation: string | null;
  accreditation: string | null;
  estimatedStudents: number | null;
  contactName: string;
  contactDesignation: string;
  contactEmail: string;
  contactPhone: string | null;
  message: string | null;
  status: 'PENDING' | 'INFO_REQUESTED' | 'APPROVED' | 'REJECTED';
  reviewNote: string | null;
  reviewedAt: string | null;
  organizationId: string | null;
  createdAt: string;
}
