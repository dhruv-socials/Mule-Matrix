import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge needs to know the custom font-size and radius names from tailwind.config.js,
 * otherwise it treats `text-body` as a colour and drops it when `text-ink` follows.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['meta', 'dense', 'body', 'title', 'section', 'heading', 'kpi'] }],
      rounded: [{ rounded: ['tag', 'control', 'card'] }],
    },
  },
});

/** Joins class names and resolves Tailwind conflicts (last wins). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
