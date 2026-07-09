import * as React from 'react';
import { cn } from '@/lib/utils';

export function Badge({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-md border border-border/80 bg-secondary/75 px-2 text-xs font-medium text-secondary-foreground',
        className,
      )}
      {...props}
    />
  );
}
