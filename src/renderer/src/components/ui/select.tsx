import * as React from 'react'

import { cn } from '@renderer/lib/utils'

interface SelectProps extends Omit<React.ComponentProps<'select'>, 'size'> {
  size?: 'sm' | 'default'
}

/**
 * Native select with the same height, radius and focus ring as `Input`.
 * Native is deliberate: the app must stay keyboard- and screen-reader-friendly
 * inside Electron, and the option list is long (hosts profiles).
 */
function Select({ className, size = 'default', ...props }: SelectProps): React.ReactElement {
  return (
    <select
      data-slot="select"
      data-size={size}
      className={cn(
        'w-full min-w-0 rounded-lg border border-stroke bg-card/50 px-3 text-sm text-foreground',
        'outline-none transition-[color,box-shadow]',
        'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-stroke',
        'disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-8 text-xs' : 'h-9',
        className
      )}
      {...props}
    />
  )
}

export { Select }
