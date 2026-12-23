import React, { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { Button, Dialog, Field, InlineMessage, Textarea } from '../ui';

interface IdentityRequestDialogProps {
  open: boolean;
  caseId: string;
  caseRef?: string | null;
  pseudoId: string | null;
  onClose: () => void;
  /** Called after the request is recorded */
  onSubmitted: (pseudoId: string) => void;
}

/** Request disclosure of the real identity behind a pseudonymous account. */
export const IdentityRequestDialog: React.FC<IdentityRequestDialogProps> = ({ open, caseId, caseRef, pseudoId, onClose, onSubmitted }) => {
  const [justification, setJustification] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      setJustification(
        `Authorised investigation into suspected mule activity linked to ${caseRef || 'this case'}. The legal identity is needed for a freeze notice.`
      );
    }
  }, [open, caseRef, pseudoId]);

  const tooShort = justification.trim().length < 20;

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!pseudoId || tooShort) return;
    setBusy(true);
    setError(null);
    try {
      await api.submitIdentityRequest({
        case_id: caseId,
        account_pseudo_id: pseudoId,
        requested_by: 'lead_investigator',
        justification: justification.trim(),
      });
      onSubmitted(pseudoId);
    } catch (err) {
      setError(`The request was not sent: ${errorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      dismissible={!busy}
      closeOnBackdrop={!busy}
      title="Request identity disclosure"
      description={
        <>
          Account <span className="id text-ink">{pseudoId}</span>. The bank holds the identity; a compliance reviewer must approve
          before any field is shown.
        </>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="identity-request-form" loading={busy} disabled={tooShort}>
            Send request
          </Button>
        </>
      }
    >
      <form id="identity-request-form" onSubmit={submit} className="space-y-4">
        <Field
          label="Legal basis and purpose"
          hint="Cite the statute, complaint number or court order. At least 20 characters."
          error={justification.length > 0 && tooShort ? 'Add more detail: at least 20 characters.' : undefined}
        >
          {(p) => <Textarea {...p} rows={4} value={justification} onChange={(e) => setJustification(e.target.value)} />}
        </Field>
        {error && <InlineMessage tone="danger">{error}</InlineMessage>}
      </form>
    </Dialog>
  );
};
