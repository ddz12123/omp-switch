import type { JSX } from 'react'
import { Switch as GlassSwitch } from '../liquid-glass/controls/Switch'
import { cn } from '../../lib/utils'

/**
 * 开关（玻璃实现，Liquid Glass 上游 MIT 源码，见 ../liquid-glass/LICENSE）。
 * 对外保持原 Radix Switch 的调用接口（checked / onCheckedChange / aria-label），
 * 内部换成上游玻璃开关；size 默认 sm 与原 18px 高的行高更匹配。
 */
type SwitchOwnProps = {
  checked?: boolean
  defaultChecked?: boolean
  onCheckedChange?: (checked: boolean) => void
  disabled?: boolean
  size?: 'sm' | 'md' | 'lg'
  className?: string
  title?: string
  id?: string
  name?: string
  'aria-label'?: string
  [key: `data-${string}`]: unknown
}

function Switch({
  checked,
  defaultChecked,
  onCheckedChange,
  disabled,
  size = 'sm',
  className,
  title,
  name,
  'aria-label': ariaLabel,
  ...rest
}: SwitchOwnProps): JSX.Element {
  return (
    <span
      className={cn('inline-flex items-center leading-none', className)}
      title={title}
      {...rest}
    >
      <GlassSwitch
        label=""
        size={size}
        checked={checked ?? defaultChecked}
        onChange={onCheckedChange}
        disabled={disabled}
        aria-label={ariaLabel}
        name={name}
      />
    </span>
  )
}

export { Switch }
