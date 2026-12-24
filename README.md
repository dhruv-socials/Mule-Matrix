# Mule Matrix

**Fund provenance and mule-network investigation for Indian cyber-fraud cases.**

Mule Matrix follows a reported fraud payment through the accounts it passes, splits and cashes out of, and turns that trail into evidence an investigator can act on: a verifiable money tree, freeze recommendations capped at the traced amount, a tracing schedule, and a draft STR.

> Prototype built on synthetic data. It does not connect to live banks, NPCI, I4C or FIU-IND systems.

---

## What it does

### Trace the money
- **Ledger-replay attribution.** Each account's ledger is replayed in time order and the tainted amount is attributed under one of four rules: **FIFO**, **LIFO**, **Proportional** (rateable) or **LIBR** (lowest intermediate balance).
- **Hash-linked fund lots.** Every split of the money is a block whose SHA-256 hash covers its parent hash, transfer, amount, hop and time. Each trace run stores a **Merkle root** over its leaves.
- **Verify.** Recomputes every hash and the Merkle root and names the first broken link. A built-in tamper demo shows a failed check.
- **Stop reasons.** Every leaf says why tracing stopped: ATM cash-out, merchant, crypto/VASP, external bank, still in account, hop limit, cycle or below threshold.
- **Reconciliation to the rupee.** Off-ramps, residual balances and dissipated amounts must add up to the seed amount exactly, and the UI says when they don't.

### Act on it
- **Freeze/hold recommendations** labelled by layer (L1 = received directly from the victim) and capped at the traced amount, with the release amount when a whole-account freeze would over-freeze (I4C NCRP / CFCFRMS SOP).
- **CFCFRMS-style action list**: hold, trail update only, VASP hold request, cash withdrawn or merchant settlement, with a draft BNSS s.94/s.106 notice for each row.
- **Policy comparison**: the same trace under all four rules, with min/max/spread per off-ramp and a defensible floor and ceiling.

### Report it
- **STR draft** (FIU-IND fields) as JSON and **goAML-style XML**, with a *Method and limitations* section that names the legal basis of the chosen rule (Clayton's Case, Barlow Clowes, Roscoe v Winder) and data-driven caveats.
- **STR decision record**: when suspicion was formed, file or not file with a reason, and the 7-working-day due date (PML Rules r.8).
- **Evidence pack** (zip): trail, transactions, report, tracing schedule, Bharatiya Sakshya Adhiniyam 2023 s.63 certificate Parts A and B (templates) and a SHA-256 hash report. Packs can be re-verified by uploading them.
- **Tracing schedule** (CSV/JSON): one row per movement, keyed to UTR/RRN and block hash.

### Spot mules
- Red-flag indicators with codes: pass-through (MM-PASS), fan-in, fan-out, layering, cycle, dwell time, new account, structuring near reporting thresholds (MM-STRUCT) and round amounts (MM-ROUND).
- **Explainable score** (`rules-v1`): points per indicator with the transactions behind them. A score cannot reach *Critical* on one family of indicators alone. Indicators are grounds for suspicion, not proof.
- Merchants that receive tainted money are classified as merchants, not mules.

### Protect identities
- Investigators only see pseudonyms (`PSEUDO-…`). Real identity needs a request with a stated ground and a bank reviewer's approval (maker-checker, no self-approval, decisions are final), and only the approved fields are revealed.
- Every trace, disclosure, report and export is written to the audit log.

---

## Screens

| Area | Screens |
|---|---|
| Work | Cases queue, Alerts |
| Case | Summary, Flow graph, Provenance tree (left-to-right, click a leaf to follow and verify its trail), Timeline, Accounts, Report |
| Governance | Disclosures, Audit log |
| Sandbox | Simulator (fire transactions, reset demo, tamper demo) |

Views are addressable by URL (`?view=&case=&run=&leaf=`).

---

## Stack

- **Backend:** Python 3.11+, FastAPI, SQLAlchemy 2, Pydantic v2, NetworkX. Money is `Decimal` / `NUMERIC(18,2)` throughout. SQLite by default, PostgreSQL via Docker.
- **Frontend:** React 18, Vite, TypeScript, Tailwind CSS, React Flow (`@xyflow/react`), Lucide icons.
- **Live updates:** WebSockets (`/ws/global`, `/ws/investigation/{case_id}`, `/ws/identity`).

---

## Run it locally

Needs Python 3.11+ and Node.js 18+ (npm).

```bash
# Backend: http://localhost:8000 (API docs at /docs)
cd backend
cp ../.env.example .env                           # optional; defaults work without it
python -m venv .venv && .venv/Scripts/activate   # or: source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app.main:app --port 8000 --reload

# Frontend: http://localhost:5173 (proxies /api and /ws to :8000)
cd ../frontend
npm install
npm run dev
```

On Windows, `start.bat` (or `start.ps1`) launches both once dependencies are installed.

The backend uses a local SQLite file (`backend/mule_matrix.db`) by default and seeds it on first start with case `CASE-2026-001` and a ₹1,00,000 seed fraud payment. Delete the file, or use **Simulator → Reset**, to start fresh.

**PostgreSQL instead:** `docker compose -f docker/docker-compose.yml up -d`, then set `DATABASE_URL=postgresql://mule_matrix:mule_matrix_dev@localhost:5432/mule_matrix` in `backend/.env`.

**Demo-only endpoints.** Simulator reset, seed and tamper are allowed by default. Set `ALLOW_DEMO_RESET=false` on any deployment that holds real data.

### Project layout

```
backend/
  app/routers/    REST and WebSocket endpoints
  app/services/   tracing engine, hashing, reports, red flags, seed data
  app/models/     SQLAlchemy tables
  tests/          pytest suite
frontend/src/
  pages/          one file per screen
  components/     provenance tree, graph, report, shared UI
  api/, types/    API client and response types
docker/           optional PostgreSQL
```

### Tests

```bash
cd backend
python -m pytest -q
```

190 tests cover attribution maths, hashing and Merkle proofs, verify and tamper detection, reports and evidence packs, red flags, identity workflow and the API.

---

## Demo walkthrough

1. **Cases**: open `CASE-2026-001`.
2. **Provenance**: start a trace (FIFO by default). Click a leaf to see its trail, then **Verify trail**. Open **Off-ramps** for layer-wise holds and the CFCFRMS action list.
3. **Compare** the four attribution rules and point out the defensible floor.
4. **Simulator → Tamper**: change one fund lot, then verify again to see the broken link named.
5. **Accounts**: open a mule account and show *Why this score*.
6. **Disclosures**: request an identity as investigator, switch role to reviewer, approve selected fields.
7. **Report**: record the STR decision, download the goAML-style XML and the evidence pack, then verify the pack.

---

## Roadmap

Not done yet, in rough priority order:

- [ ] **Real authentication and roles.** `requester` and `viewer` are currently self-asserted query parameters; anyone can claim to be a reviewer. Needs sign-in, server-side roles and per-case access.
- [ ] **Browser walkthrough of the latest screens.** The newest UI (holds, CFCFRMS actions, method block, STR decision, evidence verifier, score breakdown) type-checks and builds but has not been reviewed in a browser.
- [ ] **Legal review of templates.** The s.63 certificate parts and the goAML-style XML are templates and drafts; the XML is not validated against the FIU-IND FINnet 2.0 schema.
- [ ] **Calibrate red-flag thresholds** (structuring limits, round-amount share, dwell windows) on real data; current values are configurable defaults.
- [ ] **Code-split the frontend.** The production bundle is a single ~630 kB chunk.
- [ ] **Small UI gaps:** the selected account is not kept in the URL; the case summary does not show the policy floor/ceiling unless a comparison has been run.
- [ ] **Hash-chain the audit log**, so audit entries are tamper-evident like fund lots.
- [ ] **Crypto off-ramp category.** VASP exits are inferred from wallet/cross-border transfers; a dedicated endpoint category would make this exact.

---

## Limitations

- All people, banks, balances and payments are synthetic.
- Scores and indicators support an investigator's judgement; they are not a finding of guilt.
- Attribution in a mixed account is a legal/accounting convention, not physical tracking of notes. The report states which rule was used and what the others give.
- Tracing stops at the evidence boundary (cash, external bank, merchant); money may move further.
- Reports, notices and certificates are drafts for review, not legal advice.
