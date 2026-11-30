import { useId } from 'react'
import type { ModelDef, ModelThinkingLevelMap } from '@shared/types'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Switch } from './ui/switch'

/** pi 全部思考档位（xhigh / max 为官方 opt-in，需要映射为字符串才可用） */
type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

const THINKING_LEVELS: Array<{ key: ThinkingLevel; label: string }> = [
  { key: 'off', label: '关闭' },
  { key: 'minimal', label: 'Minimal' },
  { key: 'low', label: 'Low' },
  { key: 'medium', label: 'Medium' },
  { key: 'high', label: 'High' },
  { key: 'xhigh', label: 'XHigh' },
  { key: 'max', label: 'Max' }
]

/** 官方 opt-in 档位：未设置时不可用，必须映射为字符串才出现 */
const OPT_IN_LEVELS = new Set<ThinkingLevel>(['xhigh', 'max'])

/** null = 显式隐藏；opt-in 档位还需要字符串映射才算可用 */
function isAvailable(level: ThinkingLevel, value: string | null | undefined): boolean {
  if (value === null) return false
  if (OPT_IN_LEVELS.has(level)) return typeof value === 'string'
  return true
}

interface ModelThinkingLevelsProps {
  model: ModelDef
  onChange: (next: ModelDef) => void
}

/**
 * pi models.json 的每模型思考档位编辑（thinkingLevelMap）：
 * - 开关打开 = 该档可用；关闭 = 写入 null 隐藏该档
 * - 输入框填该档发送给供应商的值，留空沿用官方默认
 * - xhigh / max 打开时先写入同名映射，再按供应商支持的值修改
 */
export default function ModelThinkingLevels({
  model,
  onChange
}: ModelThinkingLevelsProps): React.JSX.Element {
  const fieldId = useId()
  const raw = model.thinkingLevelMap
  const map: ModelThinkingLevelMap =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const configured = THINKING_LEVELS.filter(({ key }) => map[key] !== undefined).length

  /** undefined 删除该档；null 标记不可用；字符串写入发送值 */
  const setLevel = (level: ThinkingLevel, value: string | null | undefined): void => {
    const next: ModelThinkingLevelMap = { ...map }
    if (value === undefined) delete next[level]
    else next[level] = value
    const copy = { ...model }
    if (Object.keys(next).length === 0) delete copy.thinkingLevelMap
    else copy.thinkingLevelMap = next
    onChange(copy)
  }

  const toggleLevel = (level: ThinkingLevel, next: boolean): void => {
    const current = map[level]
    if (!next) {
      setLevel(level, null)
      return
    }
    if (OPT_IN_LEVELS.has(level)) {
      // opt-in 档位必须有字符串映射才可用，先用同名值占位
      if (typeof current !== 'string') setLevel(level, level)
      return
    }
    // 普通档位：null 恢复为「未设置 = 官方默认」
    if (current === null) setLevel(level, undefined)
  }

  return (
    <details className="rounded-lg border border-black/[0.06] p-3 dark:border-white/[0.08]">
      <summary className="cursor-pointer text-sm font-medium">
        思考档位
        <span className="text-muted-foreground ml-2 text-xs font-normal">
          {configured > 0 ? `已配置 ${configured} 档` : '未配置，使用官方默认'}
        </span>
      </summary>
      <p className="text-muted-foreground mt-1 text-xs">
        开关打开即启用该档，输入框填发送给供应商的值（留空用官方默认）；关闭开关会隐藏该档。 xhigh /
        max 打开时会先填入同名值，再改成供应商支持的值。
      </p>
      {model.reasoning !== true && (
        <p className="mt-1 text-xs text-amber-500" role="alert">
          模型未开启 reasoning，思考档位不会生效；请先打开上方的「reasoning」开关。
        </p>
      )}
      <div className="mt-3 grid gap-2">
        {THINKING_LEVELS.map(({ key, label }) => {
          const current = map[key]
          const available = isAvailable(key, current)
          return (
            <div key={key} className="flex items-center gap-2">
              <Label htmlFor={`${fieldId}-${key}`} className="w-16 shrink-0 text-xs">
                {label}
              </Label>
              <Input
                id={`${fieldId}-${key}`}
                value={typeof current === 'string' ? current : ''}
                disabled={!available}
                placeholder={available ? '默认' : '未启用'}
                onChange={(event) => {
                  const value = event.target.value.trim()
                  setLevel(key, value === '' ? undefined : value)
                }}
                className="h-8 font-mono text-xs"
              />
              <Switch
                aria-label={`${label} 档位`}
                checked={available}
                onCheckedChange={(next) => toggleLevel(key, next)}
              />
            </div>
          )
        })}
      </div>
    </details>
  )
}
