import type { Bond } from '@/modules/placements/Bond';
import type { OfferStatus } from '@/types/placements';

export type ProposalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export const PROPOSAL_STATUS: Record<ProposalStatus, string> = {
  PENDING: 'Waiting for the placement office',
  APPROVED: 'Recorded',
  REJECTED: 'Not recorded',
};

interface Terms extends Bond {
  title: string;
  ctcLpa: number | null;
  stipendMonthly: number | null;
  location: string | null;
  joiningDate: string | null;
}

export interface OfferCandidate {
  applicationId: string;
  name: string;
  offer: (Terms & { status: OfferStatus; respondedAt: string | null; joinedAt: string | null; hasLetter: boolean }) | null;
  proposal: (Terms & { id: string; status: ProposalStatus; decisionNote: string | null; hasLetter: boolean }) | null;
}

export interface OfficeOffer extends Terms {
  id: string;
  name: string;
  status: ProposalStatus;
  decisionNote: string | null;
  hasLetter: boolean;
}
