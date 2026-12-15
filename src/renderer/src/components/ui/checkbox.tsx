import type { JSX } from 'react'
import { Checkbox as GlassCheckbox } from '../liquid-glass/controls/Checkbox'
import { cn } from '../../lib/utils'

/**
 * 复选框（玻璃实现，Liquid Glass 上游 MIT 源码，见 ../liquid-glass/LICENSE）。
 * 接口与 ui/switch 对齐（checked / onCheckedChange）；indeterminate 视为未勾选展示。
 */
type CheckboxOwnProps = {
  checked?: boolean | 'indeterminate'
  defaultChecked?: boolean
  onCheckedChange?: (checked: boolean) => void
  disabled?: boolean
  size?: 'sm' | 'md' | 'lg'
  className?: string
  name?: string
  'aria-label'?: string
  [key: `data-${string}`]: unknown
}

function Checkbox({
  checked,
  defaultChecked,
  onCheckedChange,
  disabled,
  size = 'md',
  className,
  name,
  'aria-label': ariaLabel,
  ...rest
}: CheckboxOwnProps): JSX.Element {
  return (
    <span className={cn('inline-flex items-center leading-none', className)} {...rest}>
      <GlassCheckbox
        label=""
        size={size}
        checked={(checked ?? defaultChecked) === true}
        onChange={onCheckedChange}
        disabled={disabled}
        aria-label={ariaLabel}
        name={name}
      />
    </span>
  )
}

export { Checkbox }
