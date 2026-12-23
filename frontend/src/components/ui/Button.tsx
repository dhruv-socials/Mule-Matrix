import React, { forwardRef } from 'react';
import { LoaderCircle } from 'lucide-react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dark';
/** xs 24px (inline, dense rows), sm 32px, md 36px, lg 44px */
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

const variantClass: Record<ButtonVariant, string> = {
  // Flame fill with ink text (7.32:1). One filled primary action per view.
  primary: 'bg-flame-500 text-n-1000 hover:bg-flame-400 border border-transparent',
  secondary: 'bg-surface text-ink border border-control hover:bg-raised',
  ghost: 'bg-transparent text-ink border border-transparent hover:bg-raised',
  danger: 'bg-danger text-n-0 border border-transparent hover:bg-[#912018]',
  dark: 'bg-n-900 text-n-0 border border-transparent hover:bg-n-700',
};

const sizeClass: Record<ButtonSize, string> = {
  xs: 'h-6 px-1.5 text-meta gap-1',
  sm: 'h-8 px-2.5 text-dense gap-1.5',
  md: 'h-9 px-3.5 text-body gap-2',
  lg: 'h-11 px-5 text-body gap-2',
};

const iconOnlySize: Record<ButtonSize, string> = {
  xs: 'h-6 w-6',
  sm: 'h-8 w-8',
  md: 'h-9 w-9',
  lg: 'h-11 w-11',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Lucide icon component shown before the label */
  icon?: React.ElementType;
  /** Lucide icon component shown after the label */
  iconRight?: React.ElementType;
  /** Shows a spinner, sets aria-busy and disables the button */
  loading?: boolean;
}

/**
 * Button. Variants: primary (flame, one per view), secondary (outlined), ghost (quiet), danger
 * (destructive), dark (ink). Sizes xs 24px, sm 32px, md 36px, lg 44px. type defaults to "button".
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon: Icon, iconRight: IconRight, loading = false, className, children, disabled, type, ...rest },
  ref
) {
  const iconSize = size === 'xs' ? 'w-3.5 h-3.5' : size === 'sm' ? 'w-4 h-4' : 'w-[18px] h-[18px]';
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex items-center justify-center rounded-control font-medium whitespace-nowrap select-none',
        'transition-colors duration-120 ease-out disabled:opacity-50 disabled:cursor-not-allowed',
        variantClass[variant],
        sizeClass[size],
        className
      )}
      {...rest}
    >
      {loading ? (
        <LoaderCircle className={cn(iconSize, 'animate-spin motion-reduce:animate-none')} strokeWidth={1.5} aria-hidden="true" />
      ) : Icon ? (
        <Icon className={iconSize} strokeWidth={1.5} aria-hidden="true" />
      ) : null}
      {children}
      {IconRight && !loading ? <IconRight className={iconSize} strokeWidth={1.5} aria-hidden="true" /> : null}
    </button>
  );
});

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Required: name the action and the object, for example "Copy hash of block L-0012". */
  label: string;
  icon: React.ElementType;
  variant?: Exclude<ButtonVariant, 'primary'>;
  size?: ButtonSize;
  /** Show the label as a native tooltip too (default true) */
  showTitle?: boolean;
}

/** Icon-only button with a required accessible name. xs is 24px (the WCAG 2.5.8 minimum), sm 32px. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon: Icon, variant = 'ghost', size = 'md', showTitle = true, className, type, ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      aria-label={label}
      title={showTitle ? label : undefined}
      className={cn(
        'inline-flex items-center justify-center rounded-control shrink-0',
        'transition-colors duration-120 ease-out disabled:opacity-50 disabled:cursor-not-allowed',
        variantClass[variant],
        iconOnlySize[size],
        className
      )}
      {...rest}
    >
      <Icon
        className={size === 'xs' ? 'w-3.5 h-3.5' : size === 'sm' ? 'w-4 h-4' : 'w-[18px] h-[18px]'}
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </button>
  );
});
