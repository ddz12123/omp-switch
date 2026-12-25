import type { ModelOption } from '@shared/types'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from './ui/select'

/** Radix SelectItem 不允许空字符串 value，用哨兵值表示「未设置」 */
const MODEL_NONE = '__omp_switch_none__'

interface ModelSelectProps {
  /** 当前选中项的 modelKey（provider/model），空串显示 placeholder */
  value: string
  /** 候选项，按供应商分组 */
  groups: Map<string, ModelOption[]>
  onValueChange: (key: string) => void
  className?: string
  placeholder?: string
  /** 是否在下拉顶部提供「未设置」清空选项（选中后回传空串） */
  allowClear?: boolean
}

/**
 * 按供应商分组的模型下拉，角色行与一键设置弹框共用。
 * 当前值不在候选中时追加「当前值（未在候选中）」兜底组，避免下拉里显示成空。
 */
export default function ModelSelect({
  value,
  groups,
  onValueChange,
  className,
  placeholder = '选择模型',
  allowClear = false
}: ModelSelectProps): React.JSX.Element {
  // 当前值不在任何分组中时视为未知值，下拉里追加兜底组展示
  const known =
    value !== '' &&
    [...groups.values()].some((options) => options.some((option) => option.key === value))
  const empty = groups.size === 0

  // 空串会命中 Radix 的 shouldShowPlaceholder（value === '' || undefined），保持受控
  return (
    <Select value={value} onValueChange={(next) => onValueChange(next === MODEL_NONE ? '' : next)}>
      <SelectTrigger className={className}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {allowClear && (groups.size > 0 || value !== '') && (
          <>
            <SelectItem value={MODEL_NONE} className="text-muted-foreground font-sans text-sm">
              未设置
            </SelectItem>
            <SelectSeparator />
          </>
        )}
        {empty && !known && (
          <div className="text-muted-foreground px-3 py-2 text-xs">暂无候选模型</div>
        )}
        {!known && value && (
          <SelectGroup>
            <SelectLabel>当前值（未在候选中）</SelectLabel>
            <SelectItem value={value} className="font-mono text-sm">
              {value}
            </SelectItem>
          </SelectGroup>
        )}
        {[...groups.entries()].map(([group, options]) => (
          <SelectGroup key={group}>
            <SelectLabel>{group}</SelectLabel>
            {options.map((option) => (
              <SelectItem key={option.key} value={option.key} className="font-mono text-sm">
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}
