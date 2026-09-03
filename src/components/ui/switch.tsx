import * as React from 'react';
import { cn } from '@/lib/utils';

type SwitchProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  insideLabel?: boolean;
};

const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, checked, insideLabel = false, ...props }, ref) => {
    const content = (
      <>
        <input ref={ref} type="checkbox" checked={checked} className="peer sr-only" {...props} />
        <span className="absolute inset-0 rounded-full border border-border bg-muted transition-[background-color,border-color,box-shadow] duration-150 peer-checked:border-primary peer-checked:bg-primary peer-checked:shadow-[0_0_12px_hsl(var(--primary)/0.35)] peer-focus-visible:ring-2 peer-focus-visible:ring-ring/60 peer-disabled:opacity-50" />
        <span className="pointer-events-none relative left-0.5 size-4 rounded-full bg-background shadow-sm transition-transform duration-150 peer-checked:translate-x-4" />
      </>
    );
    const wrapperClassName = cn('relative inline-flex h-5 w-9 shrink-0 items-center', className);

    return insideLabel ? (
      <span className={wrapperClassName}>{content}</span>
    ) : (
      <label className={wrapperClassName}>{content}</label>
    );
  },
);
Switch.displayName = 'Switch';

export { Switch };
