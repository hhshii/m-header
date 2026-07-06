import * as React from 'react';
import { cn } from '@/lib/utils';

type SwitchProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>;

const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, checked, ...props }, ref) => {
    return (
      <label className={cn('relative inline-flex h-5 w-9 shrink-0 items-center', className)}>
        <input ref={ref} type="checkbox" checked={checked} className="peer sr-only" {...props} />
        <span className="absolute inset-0 rounded-full bg-muted transition-colors peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:opacity-50" />
        <span className="pointer-events-none relative left-0.5 size-4 rounded-full bg-background shadow-sm transition-transform peer-checked:translate-x-4" />
      </label>
    );
  },
);
Switch.displayName = 'Switch';

export { Switch };
