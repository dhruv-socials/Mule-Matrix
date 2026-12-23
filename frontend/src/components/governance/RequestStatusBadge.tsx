import React from 'react';
import { CircleCheck, CircleX, Clock } from 'lucide-react';
import type { RequestStatus } from '../../types';
import { Badge } from '../ui';

/** Disclosure request status as icon plus word, never colour alone. */
export const RequestStatusBadge: React.FC<{ status: RequestStatus | string }> = ({ status }) => {
  if (status === 'APPROVED')
    return (
      <Badge tone="outline" icon={CircleCheck}>
        Approved
      </Badge>
    );
  if (status === 'REJECTED')
    return (
      <Badge tone="neutral" icon={CircleX}>
        Rejected
      </Badge>
    );
  return (
    <Badge tone="accent" icon={Clock}>
      Pending review
    </Badge>
  );
};
