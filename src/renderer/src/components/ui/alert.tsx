import * as React from 'react'
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react'

import { cn } from '@renderer/lib/utils'

type AlertTone = 'info' | 'success' | 'warning' | 'danger'

const TONE: Record<
  AlertTone,
  { box: string; icon: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  info: { box: 'border-info/40 bg-info/10', icon: 'text-info', Icon: Info },
  success: { box: 'border-success/40 bg-success/10', icon: 'text-success', Icon: CheckCircle2 },
  warning: { box: 'border-warning/40 bg-warning/10', icon: 'text-warning', Icon: AlertTriangle },
  danger: {
    box: 'border-destructive/40 bg-destructive/10',
    icon: 'text-destructive',
    Icon: XCircle
  }
}

interface AlertProps extends Omit<React.ComponentProps<'div'>, 'title'> {
  tone?: AlertTone
  title?: React.ReactNode
  /** Optional trailing action (e.g. a retry button). */
  action?: React.ReactNode
}

/**
 * One banner for every informational / warning / error message. Replaces the
 * three ad-hoc error cards that used different borders and spacing.
 */
function Alert({
  className,
  tone = 'info',
  title,
  action,
  children,
  ...props
}: AlertProps): React.ReactElement {
  const { box, icon, Icon } = TONE[tone]
  return (
    <div
      role="alert"
      data-slot="alert"
      data-tone={tone}
      className={cn('flex items-start gap-3 rounded-xl border p-4', box, className)}
      {...props}
    >
      <Icon className={cn('mt-0.5 size-4 shrink-0', icon)} />
      <div className="min-w-0 flex-1 space-y-1">
        {title ? <div className="text-sm font-medium text-foreground">{title}</div> : null}
        {children ? (
          <div className="text-xs leading-relaxed text-muted-foreground">{children}</div>
        ) : null}
      </div>
      {action ? <div className="shrink-0 self-center">{action}</div> : null}
    </div>
  )
}

export { Alert }
export type { AlertTone }
