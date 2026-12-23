import { api } from '../../api/client';
import type { CaseScope } from './auditMeta';

/**
 * Collects the ids that tie audit events to a case: its trace runs and identity requests.
 * The audit API filters only by action and actor, so case filtering happens in the browser.
 */
export async function loadCaseScope(caseId: string, caseRef: string): Promise<CaseScope> {
  const [runs, requests] = await Promise.all([
    api.listTraceRuns(caseId).catch(() => []),
    api.getIdentityRequests(caseId).catch(() => []),
  ]);
  const relatedIds = new Set<string>();
  runs.forEach((r) => relatedIds.add(r.id));
  requests.forEach((r) => relatedIds.add(r.id));
  return { caseId, caseRef, relatedIds };
}
