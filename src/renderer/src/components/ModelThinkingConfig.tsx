import { useId } from 'react'
import type { ModelDef, OmpThinkingConfig, OmpThinkingEffort, OmpThinkingMode } from '@shared/types'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Switch } from './ui/switch'

/** omp thinking.mode 的全部取值 */
const MODES: OmpThinkingMode[] = [
  'effort',
  'budget',
  'google-level',
  'anthropic-adaptive',
  'anthropic-budget-effort'
]

/** 档位顺序与官方一致（minimal → max） */
const EFFORTS: OmpThinkingEffort[] = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** 新建 thinking 时默认开启的档位（官方最小可用集，避免默认放出未验证的 xhigh/max） */
const DEFAULT_EFFORTS: OmpThinkingEffort[] = ['minimal', 'low', 'medium', 'high']

/** Radix Select 不允许空字符串 value，用哨兵值表示「不配置 / 无默认」 */
const NONE = '__none__'

function asThinking(value: unknown): OmpThinkingConfig | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const mode = (value as { mode?: unknown }).mode
  return typeof mode === 'string' && MODES.includes(mode as OmpThinkingMode)
    ? (value as OmpThinkingConfig)
    : undefined
}

/** 兼容 efforts / 旧 levels / 旧 minLevel+maxLevel 三种写法 */
function resolveEfforts(thinking: OmpThinkingConfig | undefined): OmpThinkingEffort[] {
  if (!thinking) return []
  const declared = thinking.efforts ?? thinking.levels
  if (Array.isArray(declared)) {
    const list = EFFORTS.filter((effort) => declared.includes(effort))
    if (list.length > 0) return list
  }
  if (thinking.minLevel && thinking.maxLevel) {
    const min = EFFORTS.indexOf(thinking.minLevel)
    const max = EFFORTS.indexOf(thinking.maxLevel)
    if (min >= 0 && max >= min) return EFFORTS.slice(min, max + 1)
  }
  return [...DEFAULT_EFFORTS]
}

interface ModelThinkingConfigProps {
  model: ModelDef
  onChange: (next: ModelDef) => void
}

/**
 * omp models.yml 的每模型思考配置（thinking 段）：
 * - 模式必填；选「不配置」会整体删除 thinking
 * - 档位勾选决定哪些档位可用（至少保留一个）
 * - 每档可填发送给供应商的实际值，留空则用官方默认
 * - 旧版 levels / minLevel / maxLevel 在首次修改时归一化为 efforts
 */
export default function ModelThinkingConfig({
  model,
  onChange
}: ModelThinkingConfigProps): React.JSX.Element {
  const fieldId = useId()
  const thinking = asThinking(model.thinking)
  const efforts = resolveEfforts(thinking)
  const effortMap = thinking?.effortMap ?? {}

  const update = (next: OmpThinkingConfig | undefined): void => {
    const copy = { ...model }
    if (next) copy.thinking = next
    else delete copy.thinking
    onChange(copy)
  }

  const setMode = (value: string): void => {
    if (value === NONE) {
      update(undefined)
      return
    }
    const mode = value as OmpThinkingMode
    if (!thinking) {
      update({ mode, efforts: [...DEFAULT_EFFORTS] })
      return
    }
    update({ ...thinking, mode })
  }

  const toggleEffort = (effort: OmpThinkingEffort): void => {
    if (!thinking) return
    const enabled = efforts.includes(effort)
    // 至少保留一个可用档位，否则官方校验会拒绝整个 thinking 段
    if (enabled && efforts.length === 1) return
    const nextEfforts = EFFORTS.filter((item) =>
      item === effort ? !enabled : efforts.includes(item)
    )
    const next: OmpThinkingConfig = { ...thinking, efforts: nextEfforts }
    delete next.levels
    delete next.minLevel
    delete next.maxLevel
    if (next.defaultLevel && !nextEfforts.includes(next.defaultLevel)) delete next.defaultLevel
    update(next)
  }

  const setEffortValue = (effort: OmpThinkingEffort, raw: string): void => {
    if (!thinking) return
    const nextMap: Partial<Record<OmpThinkingEffort, string>> = { ...effortMap }
    const value = raw.trim()
    if (value === '') delete nextMap[effort]
    else nextMap[effort] = value
    const next = { ...thinking }
    if (Object.keys(nextMap).length > 0) next.effortMap = nextMap
    else delete next.effortMap
    update(next)
  }

  const setDefaultLevel = (value: string): void => {
    if (!thinking) return
    const next = { ...thinking }
    if (value === NONE) delete next.defaultLevel
    else next.defaultLevel = value as OmpThinkingEffort
    update(next)
  }

  const defaultLevel = thinking?.defaultLevel

  return (
    <details className="rounded-lg border border-black/[0.06] p-3 dark:border-white/[0.08]">
      <summary className="cursor-pointer text-sm font-medium">
        思考配置
        <span className="text-muted-foreground ml-2 text-xs font-normal">
          {thinking ? `模式 ${thinking.mode}` : '未配置'}
        </span>
      </summary>
      <p className="text-muted-foreground mt-1 text-xs">
        选模式后打开需要启用的档位开关，并填写发送给供应商的值；关闭开关即该档不可用（至少保留一档）。「不配置」会整体删除
        thinking 段。
      </p>
      {model.reasoning !== true && (
        <p className="mt-1 text-xs text-amber-500" role="alert">
          模型未开启 reasoning，思考配置不会生效；请先打开上方的「reasoning」开关。
        </p>
      )}
      <div className="mt-3 grid gap-2">
        <div className="flex items-center gap-2">
          <Label htmlFor={`${fieldId}-mode`} className="w-16 shrink-0 text-xs">
            模式
          </Label>
          <Select value={thinking?.mode ?? NONE} onValueChange={setMode}>
            <SelectTrigger id={`${fieldId}-mode`} className="h-8 flex-1 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>不配置</SelectItem>
              {MODES.map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {mode}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {thinking && (
          <>
            {EFFORTS.map((effort) => {
              const enabled = efforts.includes(effort)
              const mapped = effortMap[effort]
              const lockDisable = enabled && efforts.length === 1
              return (
                <div key={effort} className="flex items-center gap-2">
                  <Label htmlFor={`${fieldId}-${effort}`} className="w-16 shrink-0 text-xs">
                    {effort}
                  </Label>
                  <Input
                    id={`${fieldId}-${effort}`}
                    value={typeof mapped === 'string' ? mapped : ''}
                    disabled={!enabled}
                    placeholder={enabled ? '默认' : '未启用'}
                    onChange={(event) => setEffortValue(effort, event.target.value)}
                    className="h-8 font-mono text-xs"
                  />
                  <Switch
                    aria-label={`${effort} 档位`}
                    checked={enabled}
                    disabled={lockDisable}
                    title={lockDisable ? '至少保留一个可用档位' : undefined}
                    onCheckedChange={() => toggleEffort(effort)}
                  />
                </div>
              )
            })}
            <div className="flex items-center gap-2">
              <Label htmlFor={`${fieldId}-default`} className="w-16 shrink-0 text-xs">
                默认档位
              </Label>
              <Select
                value={defaultLevel && efforts.includes(defaultLevel) ? defaultLevel : NONE}
                onValueChange={setDefaultLevel}
              >
                <SelectTrigger id={`${fieldId}-default`} className="h-8 flex-1 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>无（跟随全局）</SelectItem>
                  {efforts.map((effort) => (
                    <SelectItem key={effort} value={effort}>
                      {effort}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        )}
      </div>
    </details>
  )
}
