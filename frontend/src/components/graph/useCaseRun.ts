/**
 * Loads a case's trace runs and resolves the run a case view shows: the URL run, or the latest
 * completed run (written back to the URL with onSelectRun so other views agree on it).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import type { TraceRunSummary } from '../../types';

export const pickLatestRun = (runs: TraceRunSummary[]) =>
  runs.find((r) => r.status === 'COMPLETED') ?? runs[0] ?? null;

export interface CaseRunState {
  runs: TraceRunSummary[] | null;
  /** The run shown, or null when the case has none (or while loading) */
  run: TraceRunSummary | null;
  /** Id of the run shown: the URL run, else the latest */
  shownId: string | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useCaseRun(
  caseId: string | null,
  runId: string | null,
  onSelectRun: (id: string | null) => void,
  dataVersion: number
): CaseRunState {
  const [runs, setRuns] = useState<TraceRunSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!caseId) {
      setRuns(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .listTraceRuns(caseId)
      .then((r) => alive && setRuns(r))
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [caseId, dataVersion, version]);

  const latest = useMemo(() => (runs ? pickLatestRun(runs) : null), [runs]);
  const shownId = runId ?? latest?.id ?? null;

  useEffect(() => {
    if (!runId && latest) onSelectRun(latest.id);
    // onSelectRun is recreated by the shell on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, latest?.id]);

  const run = useMemo(() => (runs && shownId ? runs.find((r) => r.id === shownId) ?? null : null), [runs, shownId]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  return { runs, run, shownId, loading: loading || (!!caseId && runs === null && !error), error, reload };
}
