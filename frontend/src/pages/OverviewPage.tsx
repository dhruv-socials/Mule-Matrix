import React, { useEffect, useState } from 'react';
import { ArrowRight, Play, Check } from 'lucide-react';
import { api } from '../api/client';
import { Case, GraphResponse } from '../types';
import { StatStrip, Pill, inr } from '../components/ui';

interface OverviewPageProps {
  onNavigateToWorkspace: () => void;
  onNavigateToScreening: () => void;
}

const PIPELINE = [
  {
    step: '01',
    title: 'Complaint or alert',
    desc: 'A seed transfer is reported, or one of 5 screening typologies flags a candidate',
  },
  {
    step: '02',
    title: 'Provenance lots',
    desc: 'Suspicious rupees are split into parent and child lots that follow each hop between banks',
  },
  {
    step: '03',
    title: 'Temporal traversal',
    desc: 'The graph is walked in time order, branch by branch, until each path reaches an off-ramp',
  },
  {
    step: '04',
    title: 'Identity disclosure',
    desc: 'Accounts stay pseudonymous until a compliance reviewer approves a purpose-bound request',
  },
];

const SAFEGUARDS = [
  'Exact decimal money math (NUMERIC 18,2)',
  'Merchants that receive funds are not classified as mules',
  'Cycle detection stops circular flows from looping',
  'Reversals keep the original lineage intact',
];

export const OverviewPage: React.FC<OverviewPageProps> = ({
  onNavigateToWorkspace,
  onNavigateToScreening,
}) => {
  const [cases, setCases] = useState<Case[]>([]);
  const [graphData, setGraphData] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const casesList = await api.getCases();
        setCases(casesList);
        if (casesList.length > 0) {
          const graph = await api.getCaseGraph(casesList[0].id);
          setGraphData(graph);
        }
      } catch (err) {
        console.error('Failed to load overview data', err);
        setLoadError(true);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const mainCase = cases[0];
  const originAmount = mainCase?.origins?.[0]?.origin_amount;
  const summary = graphData?.summary;
  const recon = summary?.reconciliation;
  const empty = loading ? 'Loading' : 'No trace yet';

  const statItems = [
    {
      label: 'Traced origin volume',
      value: summary ? inr(summary.total_attributed, 0) : '—',
      note: summary ? `Origin ${summary.origin_ref}` : empty,
    },
    {
      label: 'Accounts discovered',
      value: summary ? summary.discovered_accounts : '—',
      note: summary ? 'Reached by the trace' : empty,
    },
    {
      label: 'Off-ramps',
      value: summary ? summary.endpoints_count : '—',
      note: summary ? 'Where traced funds left the network' : empty,
    },
    {
      label: 'Reconciliation',
      value: recon ? (recon.is_balanced ? 'Balanced' : 'Unbalanced') : '—',
      note: recon ? `Discrepancy ${inr(recon.discrepancy)}` : empty,
    },
  ];

  return (
    <div className="space-y-6">
      <section className="bg-black text-white rounded-xl p-8">
        <div className="max-w-3xl space-y-4">
          <p className="font-mono text-[13px] text-neutral-400">Cross-bank fund lineage</p>

          <h1 className="text-3xl sm:text-4xl font-medium leading-tight text-white">
            Trace suspicious funds across banks to where they leave the system
          </h1>

          <p className="text-neutral-300 text-[15px] leading-relaxed max-w-2xl">
            Mule Matrix follows a reported transfer through simulated banks, splits and intermediaries.
            Each rupee is tracked as a fund lot, every hop respects time order, and identities stay
            masked until a compliance reviewer approves disclosure.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button onClick={onNavigateToWorkspace} className="btn btn-primary">
              <Play className="w-4 h-4" />
              Open the demo case
            </button>
            <button
              onClick={onNavigateToScreening}
              className="btn bg-neutral-900 text-white hover:bg-neutral-800 border border-neutral-700"
            >
              Screen 5 typologies
            </button>
          </div>
        </div>
      </section>

      {loadError && (
        <div className="card px-6 py-4 text-sm text-mute">
          Could not reach the backend. Start it on port 8000 and reload.
        </div>
      )}

      <StatStrip items={statItems} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="card card-pad flex flex-col justify-between gap-5">
          {mainCase ? (
            <>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-mute">Active investigation</span>
                  <Pill tone="orange">{mainCase.case_ref}</Pill>
                </div>
                <h2 className="text-xl font-medium leading-snug">{mainCase.title}</h2>
                {mainCase.description && (
                  <p className="text-sm text-mute leading-relaxed">{mainCase.description}</p>
                )}
              </div>

              <dl className="space-y-2.5 pt-4 border-t border-line text-sm">
                <div className="flex justify-between items-center">
                  <dt className="text-mute">Status</dt>
                  <dd><Pill tone="green">{mainCase.status}</Pill></dd>
                </div>
                <div className="flex justify-between items-center">
                  <dt className="text-mute">Created by</dt>
                  <dd className="font-medium">{mainCase.created_by}</dd>
                </div>
                {originAmount != null && (
                  <div className="flex justify-between items-center">
                    <dt className="text-mute">Seed origin</dt>
                    <dd className="font-medium num">{inr(originAmount)}</dd>
                  </div>
                )}
              </dl>

              <button onClick={onNavigateToWorkspace} className="btn btn-dark w-full">
                Open in workspace
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          ) : (
            <div className="space-y-2">
              <span className="text-sm text-mute">Active investigation</span>
              <p className="text-sm text-mute">
                {loading ? 'Loading cases' : 'No cases yet. Reset the demo to load the synthetic case.'}
              </p>
            </div>
          )}
        </section>

        <section className="lg:col-span-2 card card-pad space-y-6">
          <div>
            <h2 className="text-xl font-medium">Investigation pipeline</h2>
            <p className="text-sm text-mute mt-1">
              Four steps from a reported transfer to a reviewed disclosure
            </p>
          </div>

          <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {PIPELINE.map((gate) => (
              <li key={gate.step} className="p-4 rounded-lg border border-line space-y-2">
                <span className="font-mono text-xs text-mute block num">{gate.step}</span>
                <h3 className="font-medium text-[15px]">{gate.title}</h3>
                <p className="text-[13px] text-mute leading-snug">{gate.desc}</p>
              </li>
            ))}
          </ol>

          <div className="p-4 rounded-lg border border-line space-y-3">
            <h3 className="text-sm font-medium">Safeguards</h3>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[13px] text-mute">
              {SAFEGUARDS.map((s) => (
                <li key={s} className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-neutral-500 shrink-0" strokeWidth={1.5} />
                  {s}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
};
