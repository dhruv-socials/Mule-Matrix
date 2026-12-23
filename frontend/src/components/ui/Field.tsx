/**
 * Form fields with labels tied to their controls.
 *
 *   <Field label="Maximum hops" hint="0 to 20" error={err}>
 *     {(p) => <Input {...p} type="number" value={hops} onChange={...} />}
 *   </Field>
 *
 * The render prop receives { id, 'aria-describedby', 'aria-invalid' } to spread on the control.
 */
import React, { forwardRef, useId } from 'react';
import { cn } from './cn';

export interface FieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
}

export interface FieldProps {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  /** Use a fixed id (default: generated) */
  id?: string;
  /** Label is visually hidden but still read */
  hideLabel?: boolean;
  /** Mark optional fields rather than required ones */
  optional?: boolean;
  className?: string;
  children: (props: FieldControlProps) => React.ReactNode;
}

export const Field: React.FC<FieldProps> = ({ label, hint, error, id, hideLabel, optional, className, children }) => {
  const auto = useId();
  const controlId = id ?? `f${auto.replace(/:/g, '')}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={className}>
      <label htmlFor={controlId} className={cn('mb-1.5 block text-body font-medium text-ink', hideLabel && 'sr-only')}>
        {label}
        {optional && <span className="ml-1 font-normal text-ink-muted">(optional)</span>}
      </label>
      {children({ id: controlId, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {error && (
        <p id={errorId} className="mt-1 text-dense text-danger">
          {error}
        </p>
      )}
      {hint && (
        <p id={hintId} className="mt-1 text-meta text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  );
};

const controlBase =
  'w-full rounded-control border border-control bg-surface px-3 text-body text-ink placeholder:text-ink-muted ' +
  'transition-colors duration-120 focus:border-n-900 disabled:bg-raised disabled:text-ink-muted ' +
  'aria-[invalid=true]:border-danger';

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref
) {
  return <input ref={ref} className={cn(controlBase, 'h-9', className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...rest },
  ref
) {
  return (
    <select ref={ref} className={cn(controlBase, 'h-9 pr-8', className)} {...rest}>
      {children}
    </select>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, rows = 3, ...rest },
  ref
) {
  return <textarea ref={ref} rows={rows} className={cn(controlBase, 'py-2', className)} {...rest} />;
});

/** Checkbox with its label in one hit target. */
export const Checkbox: React.FC<
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: React.ReactNode; description?: React.ReactNode }
> = ({ label, description, className, id, ...rest }) => {
  const auto = useId();
  const cid = id ?? `c${auto.replace(/:/g, '')}`;
  return (
    <label htmlFor={cid} className={cn('flex cursor-pointer items-start gap-2.5 py-1', className)}>
      <input id={cid} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#171716]" {...rest} />
      <span className="text-body text-ink">
        {label}
        {description && <span className="block text-meta text-ink-muted">{description}</span>}
      </span>
    </label>
  );
};
