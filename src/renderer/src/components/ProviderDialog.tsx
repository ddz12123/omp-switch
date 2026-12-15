import { useId, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  CloudDownload,
  Copy,
  Eye,
  EyeOff,
  Plus,
  Search,
  Trash2,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { OPENCODE_NPM_PACKAGES, type AgentId, type ModelDef, type Provider } from '@shared/types'
import { errorMessage, useApp } from '../stores/app'
import { getWebsite, renameWebsite, setWebsite } from '../lib/websites'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Switch } from './ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from './ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import ConfirmDialog from './ConfirmDialog'
import ModelThinkingLevels from './ModelThinkingLevels'
import ModelThinkingConfig from './ModelThinkingConfig'
import Combobox from './ui/combobox'

/** Pi models.json 支持的 API 类型（pi-ai KnownApi 全集 10 种，api 字段为自由字符串均可写） */
const PI_API_OPTIONS = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
  'azure-openai-responses',
  'openai-codex-responses',
  'google-vertex',
  'bedrock-converse-stream',
  'mistral-conversations',
  'pi-messages'
]

/** OMP models.yml 支持的 API 类型（omp 18.x KnownApi 16 种 + judge/runner 类 2 种） */
const OMP_API_OPTIONS = [
  'anthropic-messages',
  'openai-completions',
  'openai-responses',
  'openai-codex-responses',
  'azure-openai-responses',
  'google-generative-ai',
  'google-vertex',
  'google-gemini-cli',
  'bedrock-converse-stream',
  'openrouter',
  'ollama-chat',
  'cursor-agent',
  'factory-droid-agent',
  'gitlab-duo-agent',
  'devin-agent',
  'apple-foundation-models',
  'openrouter-decisions',
  'typesafe'
]

/**
 * 自带认证、不走自定义 Base URL 的 api：Bedrock 走 AWS 链、Vertex 走 GCP、
 * Gemini CLI / Codex / 各类 agent 包装走各自登录，typesafe / openrouter-decisions 走判定服务。
 * 选中这些 api 时即使添加了自定义模型也不强制要求 Base URL（pi / omp 通用）。
 */
const OPTIONAL_BASE_URL_APIS = new Set([
  'bedrock-converse-stream',
  'google-vertex',
  'google-gemini-cli',
  'openai-codex-responses',
  'cursor-agent',
  'factory-droid-agent',
  'gitlab-duo-agent',
  'devin-agent',
  'apple-foundation-models',
  'typesafe',
  'openrouter-decisions'
])
const DISCOVERY_TYPES = ['ollama', 'llamacpp', 'lmstudio', 'vllm', 'sglang', 'kilo']
const TRANSPORT_TYPES = ['pi-native']

/** 一个数值快捷档位：label 用于展示，value 为写入配置的真实数字 */
interface NumberPreset {
  label: string
  value: number
}

/** 常用上下文窗口档位（点击即填入，省得手敲 128000 这类数字） */
const CONTEXT_WINDOW_PRESETS: NumberPreset[] = [
  { label: '128k', value: 128_000 },
  { label: '200k', value: 200_000 },
  { label: '256k', value: 256_000 },
  { label: '500k', value: 500_000 },
  { label: '1M', value: 1_000_000 }
]

/** 常用最大输出档位 */
const MAX_TOKENS_PRESETS: NumberPreset[] = [
  { label: '4k', value: 4_096 },
  { label: '8k', value: 8_192 },
  { label: '16k', value: 16_384 },
  { label: '32k', value: 32_768 },
  { label: '64k', value: 65_536 }
]

/** 档位胶囊：当前值命中某个档位时高亮，未命中则全部置灰（自定义值） */
function PresetChips({
  presets,
  value,
  label,
  onSelect
}: {
  presets: NumberPreset[]
  value: number | ''
  label: string
  onSelect: (value: number) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label={`${label} 快捷档位`}>
      {presets.map((preset) => {
        const active = value === preset.value
        return (
          <button
            key={preset.label}
            type="button"
            aria-pressed={active}
            title={`${preset.label}（${preset.value.toLocaleString('en-US')}）`}
            onClick={() => onSelect(preset.value)}
            className={cn(
              'rounded-full px-1.5 py-0.5 text-[11px] leading-4 font-medium tabular-nums transition-colors',
              active
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            {preset.label}
          </button>
        )
      })}
    </div>
  )
}

interface ProviderDialogProps {
  agent: AgentId
  originalName: string | null
  initial?: Provider
  existingNames: string[]
  /**
   * 保存供应商。modelRefs 为模型 id 变更记录（renamed：旧 id → 新 id；
   * removedIds：被删除的模型 id），供调用方联动同步角色引用。
   */
  onSave: (
    name: string,
    provider: Provider,
    modelRefs?: { renamed: Array<[string, string]>; removedIds: string[] }
  ) => Promise<boolean>
  onClose: () => void
}

interface ParsedProvider {
  provider?: Provider
  error?: string
}

/** 深拷贝，编辑过程不污染 store 里的对象；未知字段随拷贝保留。 */
function cloneProvider(p: Provider | undefined, agent: AgentId): Provider {
  if (p) return JSON.parse(JSON.stringify(p)) as Provider
  return {
    api: agent === 'opencode' ? '@ai-sdk/openai-compatible' : 'openai-responses',
    models: []
  }
}

function apiOptionsFor(agent: AgentId): string[] {
  if (agent === 'opencode') return [...OPENCODE_NPM_PACKAGES]
  return agent === 'omp' ? OMP_API_OPTIONS : PI_API_OPTIONS
}

function withUnknownOption(options: string[], current: unknown): string[] {
  return typeof current === 'string' && current && !options.includes(current)
    ? [...options, current]
    : options
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function numberValue(value: unknown): number | '' {
  return typeof value === 'number' && Number.isFinite(value) ? value : ''
}

function objectValue(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function jsonFieldValue(value: unknown): string {
  if (value === undefined) return ''
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return ''
  }
}

function parseObjectField(
  raw: string,
  label: string
): { value?: Record<string, unknown>; error?: string } {
  if (!raw.trim()) return {}
  try {
    const value = JSON.parse(raw) as unknown
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { error: `${label} 必须是 JSON 对象` }
    }
    return { value: value as Record<string, unknown> }
  } catch (error) {
    return { error: `${label} JSON 格式错误：${errorMessage(error)}` }
  }
}

function requiresBaseUrl(provider: Provider): boolean {
  if ((provider.models?.length ?? 0) === 0) return false
  return !(typeof provider.api === 'string' && OPTIONAL_BASE_URL_APIS.has(provider.api))
}

function setUnknownField<T extends Record<string, unknown>>(
  source: T,
  key: string,
  value: unknown
): T {
  const next: Record<string, unknown> = { ...source }
  if (value === undefined || value === '') delete next[key]
  else next[key] = value
  return next as T
}

function ModelFields({
  agent,
  model,
  modelOptions,
  onChange,
  autoFocus = false
}: {
  agent: AgentId
  model: ModelDef
  /** 可选模型（provider/model），供 compactionModel / contextPromotionTarget 下拉使用 */
  modelOptions: string[]
  onChange: (next: ModelDef) => void
  autoFocus?: boolean
}): React.JSX.Element {
  const fieldId = useId()
  const apiOptions = apiOptionsFor(agent)

  const setNumber = (key: string, raw: string): void => {
    const next = { ...model }
    if (raw.trim() === '') delete next[key]
    else {
      const value = Number(raw)
      if (!Number.isNaN(value)) next[key] = value
    }
    onChange(next)
  }

  const setString = (key: string, raw: string): void => onChange(setUnknownField(model, key, raw))
  const setBoolean = (key: string, value: boolean): void => onChange({ ...model, [key]: value })

  const setCost = (key: string, raw: string): void => {
    const next = { ...model }
    const cost = { ...(next.cost ?? {}) }
    if (raw.trim() === '') delete cost[key]
    else {
      const value = Number(raw)
      if (!Number.isNaN(value)) cost[key] = value
    }
    if (Object.keys(cost).length === 0) delete next.cost
    else next.cost = cost
    onChange(next)
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-1">
        <Label htmlFor={`${fieldId}-id`} className="text-muted-foreground text-xs">
          模型 id
        </Label>
        <Input
          id={`${fieldId}-id`}
          autoFocus={autoFocus}
          value={model.id}
          onChange={(event) => onChange({ ...model, id: event.target.value })}
          placeholder="如 gpt-5.6-sol"
          className="font-mono"
        />
      </div>
      <div className={cn('grid gap-3', agent === 'omp' ? 'grid-cols-3' : 'grid-cols-2')}>
        <div className="grid gap-1">
          <Label htmlFor={`${fieldId}-name`} className="text-muted-foreground text-xs">
            显示名称
          </Label>
          <Input
            id={`${fieldId}-name`}
            value={model.name ?? ''}
            onChange={(event) => onChange({ ...model, name: event.target.value || undefined })}
            placeholder="可选"
          />
        </div>
        {agent === 'omp' && (
          <div className="grid gap-1">
            <Label htmlFor={`${fieldId}-api`} className="text-muted-foreground text-xs">
              模型 API 覆盖
            </Label>
            <Select
              value={stringValue(model.api) || '__inherit__'}
              onValueChange={(value) => setString('api', value === '__inherit__' ? '' : value)}
            >
              <SelectTrigger id={`${fieldId}-api`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__inherit__">继承供应商</SelectItem>
                {withUnknownOption(apiOptions, model.api).map((api) => (
                  <SelectItem key={api} value={api}>
                    {api}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-5">
          <label className="flex items-center gap-2 text-sm">
            <Switch
              aria-label="启用 reasoning"
              checked={model.reasoning === true}
              onCheckedChange={(value) => setBoolean('reasoning', value)}
            />
            reasoning
          </label>
          {agent === 'omp' && (
            <label className="flex items-center gap-2 text-sm">
              <Switch
                aria-label="支持工具调用"
                checked={model.supportsTools === true}
                onCheckedChange={(value) => setBoolean('supportsTools', value)}
              />
              supportsTools
            </label>
          )}
        </div>
      </div>
      {/* 带档位胶囊的字段固定一行 2 个：3 列时胶囊会换行并把输入框顶下去 */}
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
        <div className="grid gap-1">
          <Label htmlFor={`${fieldId}-context`} className="text-muted-foreground text-xs">
            contextWindow
          </Label>
          <PresetChips
            presets={CONTEXT_WINDOW_PRESETS}
            value={model.contextWindow ?? ''}
            label="contextWindow"
            onSelect={(value) => setNumber('contextWindow', String(value))}
          />
          <Input
            id={`${fieldId}-context`}
            type="number"
            inputMode="numeric"
            min="0"
            value={model.contextWindow ?? ''}
            onChange={(e) => setNumber('contextWindow', e.target.value)}
            placeholder="255000"
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`${fieldId}-tokens`} className="text-muted-foreground text-xs">
            maxTokens
          </Label>
          <PresetChips
            presets={MAX_TOKENS_PRESETS}
            value={model.maxTokens ?? ''}
            label="maxTokens"
            onSelect={(value) => setNumber('maxTokens', String(value))}
          />
          <Input
            id={`${fieldId}-tokens`}
            type="number"
            inputMode="numeric"
            min="0"
            value={model.maxTokens ?? ''}
            onChange={(e) => setNumber('maxTokens', e.target.value)}
            placeholder="32768"
          />
        </div>
      </div>
      {agent === 'pi' && <ModelThinkingLevels model={model} onChange={onChange} />}
      {agent === 'omp' && <ModelThinkingConfig model={model} onChange={onChange} />}
      {agent === 'omp' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="grid gap-1">
            <Label className="text-muted-foreground text-xs">contextPromotionTarget</Label>
            <Combobox
              value={stringValue(model.contextPromotionTarget) || null}
              options={modelOptions}
              allowCustom
              unsetLabel="未设置"
              searchPlaceholder="搜索模型…"
              onChange={(value) => setString('contextPromotionTarget', value ?? '')}
            />
          </div>
          <div className="grid gap-1">
            <Label className="text-muted-foreground text-xs">compactionModel</Label>
            <Combobox
              value={stringValue(model.compactionModel) || null}
              options={modelOptions}
              allowCustom
              unsetLabel="未设置"
              searchPlaceholder="搜索模型…"
              onChange={(value) => setString('compactionModel', value ?? '')}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`${fieldId}-premium`} className="text-muted-foreground text-xs">
              premiumMultiplier
            </Label>
            <Input
              id={`${fieldId}-premium`}
              type="number"
              min="0"
              step="0.01"
              value={numberValue(model.premiumMultiplier)}
              onChange={(e) => setNumber('premiumMultiplier', e.target.value)}
              placeholder="可选"
            />
          </div>
          <label className="col-span-full flex items-center gap-2 text-sm">
            <Switch
              aria-label="省略最大输出 token 参数"
              checked={model.omitMaxOutputTokens === true}
              onCheckedChange={(value) => setBoolean('omitMaxOutputTokens', value)}
            />
            omitMaxOutputTokens
          </label>
        </div>
      )}
      <fieldset className="grid gap-1">
        <legend className="text-muted-foreground text-xs">输入类型</legend>
        <div className="flex gap-2">
          {(['text', 'image'] as const).map((type) => {
            const current = model.input ?? ['text']
            const active = current.includes(type)
            return (
              <button
                key={type}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  const remaining = current.filter((item) => item !== type)
                  const next = active
                    ? remaining.length > 0
                      ? remaining
                      : ['text']
                    : [...current, type]
                  onChange({ ...model, input: next })
                }}
                className={cn(
                  'rounded-md border px-3 py-1.5 text-sm transition-colors',
                  active
                    ? 'border-primary/50 bg-primary/10 text-foreground'
                    : 'text-muted-foreground hover:bg-muted/40'
                )}
              >
                {type}
              </button>
            )
          })}
        </div>
      </fieldset>
      <fieldset className="grid grid-cols-4 gap-2">
        <legend className="sr-only">模型成本</legend>
        {(
          [
            ['input', '输入价'],
            ['output', '输出价'],
            ['cacheRead', '缓存读'],
            ['cacheWrite', '缓存写']
          ] as const
        ).map(([key, label]) => (
          <div key={key} className="grid gap-1">
            <Label htmlFor={`${fieldId}-cost-${key}`} className="text-muted-foreground text-xs">
              {label}
            </Label>
            <Input
              id={`${fieldId}-cost-${key}`}
              type="number"
              step="0.01"
              min="0"
              value={(model.cost?.[key] as number | undefined) ?? ''}
              onChange={(event) => setCost(key, event.target.value)}
              placeholder="-"
            />
          </div>
        ))}
      </fieldset>
    </div>
  )
}

export default function ProviderDialog({
  agent,
  originalName,
  initial,
  existingNames,
  onSave,
  onClose
}: ProviderDialogProps): React.JSX.Element {
  const [name, setName] = useState(originalName ?? '')
  const [provider, setProvider] = useState<Provider>(() => cloneProvider(initial, agent))
  const [website, setWebsiteState] = useState(() =>
    originalName ? getWebsite(agent, originalName) : ''
  )
  const [headersText, setHeadersText] = useState(() => jsonFieldValue(initial?.headers))
  const [compatText, setCompatText] = useState(() => jsonFieldValue(initial?.compat))
  const [modelOverridesText, setModelOverridesText] = useState(() =>
    jsonFieldValue(initial?.modelOverrides)
  )
  const [showKey, setShowKey] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [removingModel, setRemovingModel] = useState<number | null>(null)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [fetching, setFetching] = useState(false)
  const [fetched, setFetched] = useState<string[] | null>(null)
  const [modelQuery, setModelQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [draft, setDraft] = useState<ModelDef | null>(null)
  const [draftError, setDraftError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  // ── 未保存修改保护（B1）：ESC/取消时若有改动需确认 ──
  const [open, setOpen] = useState(true)
  const [guardOpen, setGuardOpen] = useState(false)
  const initialSnapshot = useState(() => {
    const initialProvider = cloneProvider(initial, agent)
    return {
      name: originalName ?? '',
      /** 初始 provider 的序列化结果：只在关闭确认时做一次深比较 */
      providerJson: JSON.stringify(initialProvider),
      website: originalName ? getWebsite(agent, originalName) : '',
      headers: jsonFieldValue(initial?.headers),
      compat: jsonFieldValue(initial?.compat),
      modelOverrides: jsonFieldValue(initial?.modelOverrides)
    }
  })[0]
  /** 有改动时先弹确认再关闭；无改动直接关闭（仅关闭时深比较，避免每次输入都序列化整份 provider） */
  const requestClose = (): void => {
    const dirty =
      name !== initialSnapshot.name ||
      website !== initialSnapshot.website ||
      JSON.stringify(provider) !== initialSnapshot.providerJson ||
      headersText !== initialSnapshot.headers ||
      compatText !== initialSnapshot.compat ||
      modelOverridesText !== initialSnapshot.modelOverrides
    if (dirty) setGuardOpen(true)
    else onClose()
  }

  // ── 模型 id 变更跟踪（A3）：保存后由调用方联动同步角色引用 ──
  /** 旧 id → 新 id 的改名链条（含多次改名 a→b→c 收敛为 a→c） */
  const [renamed, setRenamed] = useState<Array<[string, string]>>([])
  /** 被删除的模型 id（记录链条起点，角色引用的是最初的 id） */
  const [removedIds, setRemovedIds] = useState<string[]>([])

  const trackRename = (oldId: string, newId: string): void => {
    if (!oldId || !newId || oldId === newId) return
    setRenamed((prev) => {
      // 该模型此前已改过名（a→b，现在 b→c）：把链条起点 a 的目标更新为 c
      const chainKey = prev.find(([, v]) => v === oldId)?.[0] ?? oldId
      const next = prev.filter(([k, v]) => k !== chainKey && v !== newId && k !== newId)
      if (chainKey !== newId) next.push([chainKey, newId])
      return next
    })
    // 新 id 若在删除列表里（删了又重新添加），撤销其删除记录
    setRemovedIds((prev) => prev.filter((id) => id !== newId))
  }

  // ── 模型被角色引用提示（A3） ──
  // 只订阅用到的字段：应用后台刷新/更新状态时不再连带重渲染整个弹窗
  const switchState = useApp((state) => state.switchState)
  const providers = useApp((state) => state.providers)
  /** 引用当前正在编辑的供应商 + 指定模型 id 的角色列表 */
  const rolesUsingModel = (modelId: string): string[] =>
    Object.entries(switchState.roles)
      .filter(([, a]) => a.provider === (originalName ?? name) && a.model === modelId)
      .map(([role]) => role)

  const models = provider.models ?? []
  /** 模型选择下拉的候选：已保存的供应商 + 当前编辑中的供应商（可能尚未保存） */
  const modelOptions = useMemo(() => {
    const keys = new Set<string>()
    for (const [providerName, item] of Object.entries(providers)) {
      for (const entry of item.models ?? []) {
        if (entry.id) keys.add(`${providerName}/${entry.id}`)
      }
    }
    const currentProvider = (name.trim() || originalName || '').trim()
    if (currentProvider) {
      for (const entry of models) {
        if (entry.id.trim()) keys.add(`${currentProvider}/${entry.id}`)
      }
    }
    return [...keys].sort((a, b) => a.localeCompare(b))
  }, [providers, name, originalName, models])
  /** 发现弹框内的模型搜索：只影响勾选列表的可见项，搜索框固定不滚动 */
  const visibleFetched = useMemo(() => {
    const keyword = modelQuery.trim().toLowerCase()
    if (!keyword) return fetched ?? []
    return (fetched ?? []).filter((id) => id.toLowerCase().includes(keyword))
  }, [fetched, modelQuery])
  const apiOptions = apiOptionsFor(agent)
  const baseUrlRequired = requiresBaseUrl(provider)
  const discovery = objectValue(provider.discovery)

  const setField = (key: string, value: unknown): void => {
    setProvider((current) => setUnknownField(current, key, value))
    setFormError(null)
  }

  const setNestedField = (containerKey: string, key: string, value: unknown): void => {
    setProvider((current) => {
      const nested = setUnknownField(objectValue(current[containerKey]), key, value)
      return setUnknownField(
        current,
        containerKey,
        Object.keys(nested).length > 0 ? nested : undefined
      )
    })
    setFormError(null)
  }

  const setModels = (next: ModelDef[]): void => {
    setProvider((current) => ({ ...current, models: next }))
    setFormError(null)
  }

  /** 复制当前 API Key（隐藏状态也可复制，值取自表单而非 DOM） */
  const copyApiKey = async (): Promise<void> => {
    const value = provider.apiKey ?? ''
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      toast.success('API Key 已复制')
    } catch (error) {
      toast.error(`复制失败：${errorMessage(error)}`)
    }
  }

  const addModel = (): void => {
    setDraft({ id: '' })
    setDraftError(null)
  }

  const confirmAddModel = (): void => {
    if (!draft) return
    const id = draft.id.trim()
    if (!id) return setDraftError('模型 id 不能为空')
    if (models.some((model) => model.id.trim() === id)) return setDraftError(`模型「${id}」已存在`)
    // 重新添加同名模型：撤销其改名/删除记录，角色引用仍然有效
    setRenamed((prev) => prev.filter(([, v]) => v !== id))
    setRemovedIds((prev) => prev.filter((removed) => removed !== id))
    setModels([...models, { ...draft, id }])
    setDraft(null)
    toast.success(`已添加模型「${id}」，点击底部「保存」后写入配置`)
  }

  const copyModel = (index: number): void => {
    const clone = JSON.parse(JSON.stringify(models[index])) as ModelDef
    clone.id = `${clone.id}-copy`
    setModels([...models.slice(0, index + 1), clone, ...models.slice(index + 1)])
    setExpanded(index + 1)
  }

  const removeModel = (index: number): void => {
    const removed = models[index]?.id ?? ''
    setModels(models.filter((_, itemIndex) => itemIndex !== index))
    if (removed) {
      // 角色引用的是链条起点（改名前的 id），删除模型记为「起点被删」
      const chainKey = renamed.find(([, v]) => v === removed)?.[0] ?? removed
      setRenamed((prev) => prev.filter(([k, v]) => k !== chainKey && v !== removed))
      setRemovedIds((prev) => [...new Set([...prev.filter((id) => id !== removed), chainKey])])
    }
    setExpanded((current) =>
      current === null || current === index ? null : current > index ? current - 1 : current
    )
  }

  const fetchModels = async (): Promise<void> => {
    const baseUrl = provider.baseUrl?.trim()
    if (!baseUrl) return setFetchError('模型发现需要先填写 Base URL')
    setFetchError(null)
    setFetching(true)
    try {
      const ids = await window.api.fetchRemoteModels({
        baseUrl,
        apiKey: provider.apiKey,
        api: provider.api
      })
      if (ids.length === 0) {
        setFetched(null)
        setFetchError('接口返回成功，但没有发现模型')
      } else {
        setFetched(ids)
        setSelected(new Set())
        setModelQuery('')
      }
    } catch (error) {
      setFetchError(`获取模型列表失败：${errorMessage(error)}`)
    } finally {
      setFetching(false)
    }
  }

  const toggleSelected = (id: string): void => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /** 远程发现只追加 id，不猜测 reasoning/input 等能力。 */
  const addSelectedModels = (): void => {
    const additions = (fetched ?? [])
      .filter((id) => selected.has(id))
      .map<ModelDef>((id) => ({ id }))
    setModels([...models, ...additions])
    setFetched(null)
    setModelQuery('')
  }

  /** 全选 / 清空当前搜索结果（已添加过的跳过） */
  const toggleSelectAllVisible = (): void => {
    const selectable = visibleFetched.filter((id) => !models.some((model) => model.id === id))
    setSelected((previous) => {
      const allSelected = selectable.length > 0 && selectable.every((id) => previous.has(id))
      const next = new Set(previous)
      for (const id of selectable) {
        if (allSelected) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  const buildProvider = (): ParsedProvider => {
    const next = cloneProvider(provider, agent)
    if (agent !== 'omp') return { provider: next }
    for (const [key, raw, label] of [
      ['headers', headersText, 'headers'],
      ['compat', compatText, 'compat'],
      ['modelOverrides', modelOverridesText, 'modelOverrides']
    ] as const) {
      const parsed = parseObjectField(raw, label)
      if (parsed.error) return { error: parsed.error }
      if (parsed.value === undefined) delete next[key]
      else next[key] = parsed.value
    }
    return { provider: next }
  }

  const validate = (): ParsedProvider => {
    const trimmed = name.trim()
    if (!trimmed) return { error: '供应商名称不能为空' }
    if (trimmed !== originalName && existingNames.includes(trimmed))
      return { error: `供应商「${trimmed}」已存在` }
    if (baseUrlRequired && !provider.baseUrl?.trim())
      return { error: '当前 API/模型配置需要填写 Base URL' }
    if (website.trim() && !/^https?:\/\//i.test(website.trim()))
      return { error: '官网地址需以 http(s):// 开头' }
    if (models.some((model) => !model.id.trim())) return { error: '模型 id 不能为空' }
    const ids = models.map((model) => model.id.trim())
    if (new Set(ids).size !== ids.length) return { error: '模型 id 不能重复' }
    return buildProvider()
  }

  const handleSave = async (): Promise<void> => {
    const result = validate()
    if (result.error || !result.provider) {
      const validationError = result.error ?? '配置校验失败'
      if (validationError === '供应商名称不能为空') nameRef.current?.focus()
      if (validationError === '模型 id 不能为空')
        setExpanded(models.findIndex((model) => !model.id.trim()))
      else if (validationError === '模型 id 不能重复') {
        const seen = new Set<string>()
        setExpanded(
          models.findIndex((model) => {
            const id = model.id.trim()
            if (seen.has(id)) return true
            seen.add(id)
            return false
          })
        )
      }
      setFormError(validationError)
      return
    }
    setSaving(true)
    setFormError(null)
    const trimmedName = name.trim()
    try {
      const modelRefs = {
        renamed: renamed.filter(([from, to]) => from !== to),
        removedIds
      }
      const ok = await onSave(trimmedName, result.provider, modelRefs)
      if (!ok) return setFormError('保存失败，请检查上方错误或应用日志后重试')
      if (originalName && originalName !== trimmedName)
        renameWebsite(agent, originalName, trimmedName)
      setWebsite(agent, trimmedName, website)
      onClose()
    } catch (error) {
      setFormError(`保存失败：${errorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // ESC / 点遮罩：有未保存修改时先确认，防止长表单一键丢失
        if (!next) requestClose()
        else setOpen(next)
      }}
    >
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-2xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          nameRef.current?.focus({ preventScroll: true })
        }}
      >
        <DialogHeader>
          <DialogTitle>{originalName ? `编辑供应商 · ${originalName}` : '添加供应商'}</DialogTitle>
          <DialogDescription>
            保存后写入{' '}
            {agent === 'omp'
              ? '~/.omp/agent/models.yml'
              : agent === 'opencode'
                ? '~/.config/opencode/opencode.json（或 opencode.jsonc）'
                : '~/.pi/agent/models.json'}
            （写入前自动备份 .bak）
          </DialogDescription>
        </DialogHeader>

        <div className="-mr-4 grid min-h-0 flex-1 content-start gap-4 overflow-x-hidden overflow-y-auto pr-4 pb-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="p-name">名称</Label>
              <Input
                id="p-name"
                ref={nameRef}
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  setFormError(null)
                }}
                onKeyDown={(event) => {
                  // 名称输入回车直接保存（与 AddRoleDialog 等表单弹窗一致）
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void handleSave()
                  }
                }}
                placeholder="如 openai"
              />
              <p className="text-muted-foreground min-h-4 text-xs">
                配置文件中的供应商键名（唯一）
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="p-api">API 类型</Label>
              <Select value={provider.api ?? ''} onValueChange={(value) => setField('api', value)}>
                <SelectTrigger id="p-api" className="w-full">
                  <SelectValue placeholder="选择 API 类型" />
                </SelectTrigger>
                <SelectContent>
                  {withUnknownOption(apiOptions, provider.api).map((api) => (
                    <SelectItem key={api} value={api}>
                      {api}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-muted-foreground min-h-4 text-xs">
                {agent === 'omp'
                  ? 'OMP 可选 18 类 API'
                  : agent === 'opencode'
                    ? 'OpenCode 的 AI SDK 包（写入 npm 字段）'
                    : 'Pi models.json 可选 10 类 API'}
              </p>
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="p-url">Base URL</Label>
            <Input
              id="p-url"
              value={provider.baseUrl ?? ''}
              onChange={(event) => setField('baseUrl', event.target.value)}
              placeholder="https://api.example.com/v1"
              className="font-mono"
              aria-describedby="p-url-help"
            />
            <p id="p-url-help" className="text-muted-foreground min-h-4 text-xs">
              {baseUrlRequired
                ? '有自定义模型时必填'
                : '可留空：仅覆盖内置供应商，或使用自带认证的 API（Bedrock / Vertex 等）'}
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="p-website">官网</Label>
            <Input
              id="p-website"
              value={website}
              onChange={(e) => setWebsiteState(e.target.value)}
              placeholder="https://example.com"
              className="font-mono"
            />
            <p className="text-muted-foreground min-h-4 text-xs">
              可选，仅本应用展示，不写入 CLI 配置
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="p-key">API Key</Label>
            <div className="flex gap-2">
              <Input
                id="p-key"
                type={showKey ? 'text' : 'password'}
                value={provider.apiKey ?? ''}
                onChange={(event) => setField('apiKey', event.target.value)}
                placeholder="sk-... 或环境变量命令"
                className="font-mono"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={!provider.apiKey}
                onClick={() => void copyApiKey()}
                aria-label="复制 API Key"
                title="复制 API Key"
              >
                <Copy aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setShowKey((value) => !value)}
                aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                title={showKey ? '隐藏 API Key' : '显示 API Key'}
              >
                {showKey ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </Button>
            </div>
            <p className="text-muted-foreground min-h-4 text-xs">
              明文 Key，或环境变量/命令引用（! 开头为命令，拉取模型时无法解析）
            </p>
          </div>

          {agent === 'omp' && (
            <details className="rounded-lg border border-black/[0.06] p-3 dark:border-white/[0.08]">
              <summary className="cursor-pointer text-sm font-medium">OMP 高级供应商字段</summary>
              <div className="mt-4 grid gap-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label htmlFor="p-auth">auth</Label>
                    <Select
                      value={stringValue(provider.auth) || '__default__'}
                      onValueChange={(value) =>
                        setField('auth', value === '__default__' ? undefined : value)
                      }
                    >
                      <SelectTrigger id="p-auth" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__default__">默认认证</SelectItem>
                        {withUnknownOption(['none'], provider.auth).map((value) => (
                          <SelectItem key={value} value={value}>
                            {value}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="p-transport">transport</Label>
                    <Select
                      value={stringValue(provider.transport) || '__default__'}
                      onValueChange={(value) =>
                        setField('transport', value === '__default__' ? undefined : value)
                      }
                    >
                      <SelectTrigger id="p-transport" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__default__">默认</SelectItem>
                        {withUnknownOption(TRANSPORT_TYPES, provider.transport).map((value) => (
                          <SelectItem key={value} value={value}>
                            {value}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="flex flex-wrap gap-6">
                  <label className="flex items-center gap-2 text-sm">
                    <Switch
                      aria-label="使用 Authorization 请求头"
                      checked={provider.authHeader === true}
                      onCheckedChange={(value) => setField('authHeader', value)}
                    />
                    authHeader
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <Switch
                      aria-label="禁用严格工具模式"
                      checked={provider.disableStrictTools === true}
                      onCheckedChange={(value) => setField('disableStrictTools', value)}
                    />
                    disableStrictTools
                  </label>
                </div>

                <fieldset className="grid grid-cols-2 gap-3 rounded-md border border-dashed p-3">
                  <legend className="px-1 text-sm font-medium">discovery</legend>
                  <div className="grid gap-1.5">
                    <Label htmlFor="p-discovery-type">type</Label>
                    <Select
                      value={stringValue(discovery.type) || '__disabled__'}
                      onValueChange={(value) =>
                        setNestedField(
                          'discovery',
                          'type',
                          value === '__disabled__' ? undefined : value
                        )
                      }
                    >
                      <SelectTrigger id="p-discovery-type" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__disabled__">不配置</SelectItem>
                        {withUnknownOption(DISCOVERY_TYPES, discovery.type).map((value) => (
                          <SelectItem key={value} value={value}>
                            {value}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="p-discovery-timeout">timeoutMs（毫秒）</Label>
                    <Input
                      id="p-discovery-timeout"
                      type="number"
                      min="0"
                      value={numberValue(discovery.timeoutMs)}
                      onChange={(event) =>
                        setNestedField(
                          'discovery',
                          'timeoutMs',
                          event.target.value.trim() ? Number(event.target.value) : undefined
                        )
                      }
                      placeholder="可选"
                    />
                  </div>
                </fieldset>

                {(
                  [
                    [
                      'p-headers',
                      'headers',
                      headersText,
                      setHeadersText,
                      '{\n  "X-Header": "value"\n}'
                    ],
                    ['p-compat', 'compat', compatText, setCompatText, '{}'],
                    [
                      'p-model-overrides',
                      'modelOverrides',
                      modelOverridesText,
                      setModelOverridesText,
                      '{\n  "model-id": { "name": "显示名" }\n}'
                    ]
                  ] as const
                ).map(([id, label, value, setter, placeholder]) => (
                  <div key={id} className="grid gap-1.5">
                    <Label htmlFor={id}>{label}（JSON 对象）</Label>
                    <textarea
                      id={id}
                      value={value}
                      onChange={(event) => {
                        setter(event.target.value)
                        setFormError(null)
                      }}
                      placeholder={placeholder}
                      spellCheck={false}
                      rows={label === 'modelOverrides' ? 5 : 3}
                      className="border-input bg-background focus-visible:border-ring focus-visible:ring-ring/50 min-h-20 w-full rounded-md border px-3 py-2 font-mono text-xs outline-none focus-visible:ring-[3px]"
                    />
                  </div>
                ))}
              </div>
            </details>
          )}

          <div className="flex items-center justify-between gap-3">
            <Label>模型（{models.length}）</Label>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={fetching}
                title="请求 Base URL 的 /models 接口"
                onClick={() => void fetchModels()}
              >
                <CloudDownload className={fetching ? 'animate-bounce' : ''} aria-hidden="true" />
                {fetching ? '获取中…' : '获取模型列表'}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={addModel}>
                <Plus aria-hidden="true" />
                添加模型
              </Button>
            </div>
          </div>
          {fetchError && (
            <p className="text-destructive text-sm" role="alert">
              {fetchError}
            </p>
          )}
          <div className="flex flex-col gap-2">
            {models.map((model, index) => {
              const isOpen = expanded === index
              const panelId = `provider-model-${index}`
              const usedBy = rolesUsingModel(model.id)
              // 用索引做 key：模型 id 参与 key 会导致编辑时每敲一个字符整行卸载重挂，
              // 输入框掉焦点并明显卡顿；行内没有依赖 key 的本地状态
              return (
                <div
                  key={index}
                  className="rounded-lg border border-black/[0.06] shadow-xs dark:border-white/[0.08]"
                >
                  <div className="hover:bg-muted/40 flex items-center gap-2 rounded-lg px-2 py-1 transition-colors">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setExpanded(isOpen ? null : index)}
                      className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-1 py-1 text-left"
                    >
                      <span className="flex w-full min-w-0 items-center gap-2">
                        <ChevronRight
                          className={cn(
                            'text-muted-foreground size-4 shrink-0 transition-transform duration-200 [transition-timing-function:var(--ease-fluid)]',
                            isOpen && 'rotate-90'
                          )}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate font-mono text-sm">
                          {model.id || <span className="text-muted-foreground">未命名模型</span>}
                        </span>
                      </span>
                      {/* 角色引用可能很长：单独一行并允许断行，避免把弹窗撑出横向滚动条 */}
                      {usedBy.length > 0 && (
                        <span
                          className="text-muted-foreground w-full pl-6 text-[10px] leading-tight break-words"
                          title={`角色 ${usedBy.join('、')} 正在引用该模型`}
                        >
                          被 {usedBy.join('/')} 引用
                        </span>
                      )}
                    </button>
                    {model.name && (
                      <span className="text-muted-foreground max-w-44 shrink-0 truncate text-xs">
                        {model.name}
                      </span>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0"
                      title={`复制模型 ${model.id || '未命名模型'}`}
                      aria-label={`复制模型 ${model.id || '未命名模型'}`}
                      onClick={() => copyModel(index)}
                    >
                      <Copy aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-destructive/80 hover:text-destructive size-8 shrink-0"
                      title={
                        usedBy.length > 0
                          ? `删除模型（角色 ${usedBy.join('、')} 将重新指派）`
                          : `删除模型 ${model.id || '未命名模型'}`
                      }
                      aria-label={`删除模型 ${model.id || '未命名模型'}`}
                      onClick={() => setRemovingModel(index)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                  {isOpen && (
                    <div
                      id={panelId}
                      className="animate-in fade-in slide-in-from-top-1 border-t border-black/[0.06] p-3 duration-200 dark:border-white/[0.08]"
                    >
                      <ModelFields
                        agent={agent}
                        model={model}
                        modelOptions={modelOptions}
                        onChange={(next) => {
                          // 改模型 id 时记录旧 id → 新 id，保存后联动同步角色引用
                          if (next.id !== model.id) trackRename(model.id, next.id)
                          setModels(
                            models.map((item, itemIndex) => (itemIndex === index ? next : item))
                          )
                        }}
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {formError && (
          <p className="text-destructive text-sm" role="alert">
            {formError}
          </p>
        )}
        <DialogFooter className="shrink-0 pt-2 pb-1">
          <Button type="button" variant="outline" onClick={requestClose}>
            取消
          </Button>
          <Button type="button" onClick={() => void handleSave()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </Button>
        </DialogFooter>

        {guardOpen && (
          <ConfirmDialog
            title="放弃未保存的修改？"
            description="弹窗内的修改尚未写入配置文件，放弃后将无法恢复。"
            confirmLabel="放弃修改"
            onConfirm={() => {
              setGuardOpen(false)
              onClose()
            }}
            onClose={() => setGuardOpen(false)}
          />
        )}

        {removingModel !== null && (
          <ConfirmDialog
            title={`删除模型「${models[removingModel]?.id || '未命名'}」？`}
            description="点击底部「保存」后才会写入配置文件。"
            onConfirm={() => removeModel(removingModel)}
            onClose={() => setRemovingModel(null)}
          />
        )}

        {draft && (
          <Dialog open onOpenChange={(open) => !open && setDraft(null)}>
            <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>添加模型</DialogTitle>
                <DialogDescription>
                  添加到列表后，点击底部「保存」才会写入配置文件
                </DialogDescription>
              </DialogHeader>
              <div className="-mr-4 min-h-0 flex-1 overflow-y-auto pr-4 pb-4">
                <ModelFields
                  agent={agent}
                  model={draft}
                  modelOptions={modelOptions}
                  onChange={setDraft}
                  autoFocus
                />
              </div>
              {draftError && (
                <p className="text-destructive text-sm" role="alert">
                  {draftError}
                </p>
              )}
              <DialogFooter className="shrink-0 pt-2 pb-1">
                <Button type="button" variant="outline" onClick={() => setDraft(null)}>
                  取消
                </Button>
                <Button type="button" onClick={confirmAddModel}>
                  <Plus aria-hidden="true" />
                  添加
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}

        {fetched && (
          <Dialog open onOpenChange={(open) => !open && setFetched(null)}>
            {/* 固定高度：避免搜索过滤后列表变短导致弹框高度跳动
                （列表本身短时底部留白，而不是弹框缩小） */}
            <DialogContent className="flex h-[min(78dvh,40rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-md">
              <DialogHeader className="shrink-0">
                <DialogTitle>选择要添加的模型</DialogTitle>
                <DialogDescription>
                  共 {fetched.length} 个，已添加过的不可重复勾选
                </DialogDescription>
              </DialogHeader>
              {/* 搜索区固定：不随模型列表滚动 */}
              <div className="flex shrink-0 flex-col gap-2">
                <div className="relative">
                  <Search
                    className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <label htmlFor="provider-model-search" className="sr-only">
                    搜索模型
                  </label>
                  <Input
                    id="provider-model-search"
                    value={modelQuery}
                    onChange={(event) => setModelQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape' && modelQuery) {
                        event.stopPropagation()
                        setModelQuery('')
                      }
                    }}
                    placeholder="搜索模型 id"
                    autoComplete="off"
                    spellCheck={false}
                    className="pr-9 pl-8"
                  />
                  {modelQuery && (
                    <button
                      type="button"
                      aria-label="清空搜索"
                      title="清空搜索"
                      onClick={() => setModelQuery('')}
                      className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-0.5"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">
                    {modelQuery.trim()
                      ? `匹配 ${visibleFetched.length} / ${fetched.length} 个`
                      : `已选 ${selected.size} 个`}
                  </span>
                  <button
                    type="button"
                    onClick={toggleSelectAllVisible}
                    disabled={visibleFetched.length === 0}
                    className="text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                  >
                    {visibleFetched.length > 0 &&
                    visibleFetched
                      .filter((id) => !models.some((model) => model.id === id))
                      .every((id) => selected.has(id))
                      ? '清空选择'
                      : '全选'}
                  </button>
                </div>
              </div>
              {/* 只有模型列表滚动 */}
              <div className="-mr-4 min-h-0 flex-1 overflow-y-auto pr-4 pb-1">
                {visibleFetched.length === 0 ? (
                  <div className="flex h-full items-center justify-center">
                    <p className="text-muted-foreground px-4 text-center text-sm">
                      {modelQuery.trim()
                        ? `没有匹配「${modelQuery.trim()}」的模型`
                        : '模型列表为空'}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5" role="listbox" aria-multiselectable="true">
                    {visibleFetched.map((id) => {
                      const added = models.some((model) => model.id === id)
                      const checked = selected.has(id)
                      return (
                        <button
                          key={id}
                          type="button"
                          role="option"
                          aria-selected={checked}
                          disabled={added}
                          onClick={() => toggleSelected(id)}
                          className={cn(
                            // content-visibility：模型多（上千）时只渲染视口附近行，长列表滚动不卡
                            'flex items-center gap-2.5 rounded-md border px-3 py-2 text-left font-mono text-sm transition-colors [content-visibility:auto] [contain-intrinsic-size:auto_40px]',
                            added
                              ? 'text-muted-foreground/60 cursor-not-allowed border-dashed'
                              : checked
                                ? 'border-primary/50 bg-muted/60'
                                : 'hover:bg-muted/40'
                          )}
                        >
                          <span
                            className={cn(
                              'flex size-4 shrink-0 items-center justify-center rounded border',
                              checked &&
                                !added &&
                                'bg-primary border-primary text-primary-foreground'
                            )}
                            aria-hidden="true"
                          >
                            {checked && !added && <Check className="size-3" />}
                          </span>
                          <span className="truncate">{id}</span>
                          {added && (
                            <span className="text-muted-foreground ml-auto shrink-0 text-xs">
                              已添加
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
              <DialogFooter className="shrink-0 pt-2 pb-1">
                <Button type="button" variant="outline" onClick={() => setFetched(null)}>
                  取消
                </Button>
                <Button type="button" disabled={selected.size === 0} onClick={addSelectedModels}>
                  <Plus aria-hidden="true" />
                  添加 {selected.size} 个模型
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  )
}
