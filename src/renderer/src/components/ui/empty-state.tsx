import * as React from 'react'
import { Inbox } from 'lucide-react'

import { cn } from '@renderer/lib/utils'

interface EmptyStateProps extends React.ComponentProps<'div'> {
  icon?: React.ComponentType<{ className?: string }>
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
}

/** Shared empty / not-found / "nothing to show" block. */
function EmptyState({
  className,
  icon: Icon = Inbox,
  title,
  description,
  action,
  ...props
}: EmptyStateProps): React.ReactElement {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        'flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-stroke px-4 py-10 text-center',
        className
      )}
      {...props}
    >
      <Icon className="size-8 text-muted-foreground" />
      <div className="text-sm font-medium text-foreground">{title}</div>
      {description ? (
        <div className="max-w-prose text-xs leading-relaxed text-muted-foreground">
          {description}
        </div>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  )
}

export { EmptyState }
