import * as React from 'react'

import { Label } from '@renderer/components/ui/label'
import { cn } from '@renderer/lib/utils'

interface SettingRowProps {
  label: React.ReactNode
  /** Secondary explanation under the label. */
  description?: React.ReactNode
  htmlFor?: string
  /** The control rendered on the right. */
  children: React.ReactNode
  className?: string
}

/**
 * label + optional hint + control, right-aligned. Replaces the repeated
 * `flex items-center justify-between` blocks on the Settings page.
 */
function SettingRow({
  label,
  description,
  htmlFor,
  children,
  className
}: SettingRowProps): React.ReactElement {
  return (
    <div
      data-slot="setting-row"
      className={cn('flex items-start justify-between gap-4', className)}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <Label htmlFor={htmlFor} className="text-sm font-medium">
          {label}
        </Label>
        {description ? (
          <span className="text-xs leading-relaxed text-muted-foreground">{description}</span>
        ) : null}
      </div>
      <div className="shrink-0 pt-0.5">{children}</div>
    </div>
  )
}

export { SettingRow }
