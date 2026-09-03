import * as React from 'react';
import { cn } from '@/lib/utils';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(({ className, ...props }, ref) => {
  return (
    <input
      className={cn(
        'flex h-8 w-full border-0 border-b border-input bg-transparent px-1 py-1 text-sm outline-none transition-[border-color,box-shadow,color] duration-150 placeholder:text-muted-foreground focus:border-primary focus:shadow-[0_1px_0_hsl(var(--primary)/0.45)] disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      ref={ref}
      {...props}
    />
  );
});
Input.displayName = 'Input';

export { Input };
