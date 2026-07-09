import { Check } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/lib/utils';

type CheckboxProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>;

const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, checked, ...props }, ref) => {
    return (
      <label
        className={cn(
          'relative inline-flex size-5 shrink-0 items-center justify-center',
          className,
        )}
      >
        <input ref={ref} type="checkbox" checked={checked} className="peer sr-only" {...props} />
        <span className="flex size-5 items-center justify-center rounded-[3px] border border-input bg-card text-background transition-[background-color,border-color,box-shadow] duration-150 peer-checked:border-primary peer-checked:bg-primary peer-checked:shadow-[0_0_10px_hsl(var(--primary)/0.26)] peer-focus-visible:ring-2 peer-focus-visible:ring-ring/60 peer-disabled:opacity-50">
          <Check aria-hidden="true" className="size-4 stroke-[3]" />
        </span>
      </label>
    );
  },
);
Checkbox.displayName = 'Checkbox';

export { Checkbox };
