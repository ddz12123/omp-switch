import { existsSync } from 'fs'
import { homedir } from 'os'
import { isAbsolute, join } from 'path'
import { applyEdits, modify, parse, type FormattingOptions, type ParseError } from 'jsonc-parser'
import { OPENCODE_NPM_PACKAGES } from '../../shared/types'
import type { ModelDef, Provider, ProviderMap, RuleFileSpec, SwitchState } from '../../shared/types'
import { readTextFile, withConfigLock, writeTextFileSafe } from '../lib/fileio'
import { isPlainObject, type AgentAdapter } from './types'
import { getByPath } from '../lib/paths'
import { OPENCODE_CONFIG_SCHEMA } from './configSchema'

/**
 * OpenCode 适配器：
 * - 配置文件: ~/.config/opencode/opencode.json(c)（OPENCODE_CONFIG_DIR 环境变量可覆盖根目录；
 *   已存在 opencode.jsonc 时优先读写它，与 OpenCode 本身的查找顺序一致）
 * - 供应商与默认模型同住一个文件：供应商在 provider 对象下（npm 字段指定 SDK 包，
 *   连接参数在 options 里，models 是 id → 定义的映射）；默认模型是顶层 model 字段，
 *   值形如 "provider/model" 字符串（v2 起也支持 {providerID, model} 对象形式）
 * - 读写走 jsonc-parser 的 modify 定点编辑：注释、格式与未触及的键（mcp/agent 等）原样保留
 *
 * 与本应用统一 Provider 模型的换算：
 * - app 的 api 字段 ⇔ OpenCode 的 npm 字段；从 pi/omp 复制过来的 api 名（如
 *   openai-completions）写入时按表映射到对应 SDK 包，映射不到的回退 openai-compatible
 * - options.baseURL/apiKey/headers ⇔ baseUrl/apiKey/headers；options 其余键
 *   （setCacheKey、timeout 等）原样保留；provider 与 model 层级的未知字段全部透传
 * - model 的 limit.context/output ⇔ contextWindow/maxTokens，cost 的
 *   cache_read/cache_write ⇔ cacheRead/cacheWrite
 */

const FORMAT: FormattingOptions = { tabSize: 2, insertSpaces: true }

const NPM_SET = new Set<string>(OPENCODE_NPM_PACKAGES)

/** pi/omp 的 api 名 → OpenCode npm 包（跨 Agent 复制供应商时换算） */
const API_TO_NPM: Record<string, string> = {
  'openai-completions': '@ai-sdk/openai-compatible',
  'openai-responses': '@ai-sdk/openai',
  'openai-codex-responses': '@ai-sdk/openai',
  'anthropic-messages': '@ai-sdk/anthropic',
  'google-generative-ai': '@ai-sdk/google',
  'google-vertex': '@ai-sdk/google-vertex',
  'azure-openai-responses': '@ai-sdk/azure',
  'bedrock-converse-stream': '@ai-sdk/amazon-bedrock',
  'mistral-conversations': '@ai-sdk/mistral',
  openrouter: '@openrouter/ai-sdk-provider',
  'openrouter-decisions': '@openrouter/ai-sdk-provider'
}

function mapApiToNpm(api: unknown): string {
  if (typeof api !== 'string' || api === '') return '@ai-sdk/openai-compatible'
  if (NPM_SET.has(api)) return api
  return API_TO_NPM[api] ?? '@ai-sdk/openai-compatible'
}

/** OpenCode 原生 provider 对象 → 本应用统一 Provider 模型 */
function toAppProvider(raw: Record<string, unknown>): Provider {
  const { npm, api, options, models, ...rest } = raw
  const provider: Provider = { ...rest }
  const npmValue = typeof npm === 'string' ? npm : typeof api === 'string' ? api : undefined
  if (npmValue) provider.api = npmValue
  if (isPlainObject(options)) {
    const { baseURL, apiKey, headers, ...restOptions } = options
    if (typeof baseURL === 'string') provider.baseUrl = baseURL
    if (typeof apiKey === 'string') provider.apiKey = apiKey
    if (headers !== undefined) provider.headers = headers
    if (Object.keys(restOptions).length > 0) provider.options = restOptions
  }
  if (isPlainObject(models)) {
    provider.models = Object.entries(models).map(([id, def]) =>
      toAppModel(id, isPlainObject(def) ? def : {})
    )
  }
  return provider
}

function toAppModel(id: string, raw: Record<string, unknown>): ModelDef {
  const { limit, cost, ...rest } = raw
  delete rest.id
  const model: ModelDef = { ...rest, id }
  if (isPlainObject(limit)) {
    if (typeof limit.context === 'number') model.contextWindow = limit.context
    if (typeof limit.output === 'number') model.maxTokens = limit.output
  }
  if (isPlainObject(cost)) {
    const mapped: Record<string, unknown> = { ...cost }
    if ('cache_read' in mapped) {
      mapped.cacheRead = mapped.cache_read
      delete mapped.cache_read
    }
    if ('cache_write' in mapped) {
      mapped.cacheWrite = mapped.cache_write
      delete mapped.cache_write
    }
    model.cost = mapped as ModelDef['cost']
  }
  return model
}

/** 本应用统一 Provider 模型 → OpenCode 原生 provider 对象 */
function toNativeProvider(provider: Provider): Record<string, unknown> {
  const { api, baseUrl, apiKey, models, headers, options, ...rest } = provider
  const opts: Record<string, unknown> = {}
  if (isPlainObject(options)) Object.assign(opts, options)
  if (typeof baseUrl === 'string' && baseUrl !== '') opts.baseURL = baseUrl
  if (typeof apiKey === 'string' && apiKey !== '') opts.apiKey = apiKey
  if (headers !== undefined) opts.headers = headers
  const native: Record<string, unknown> = { npm: mapApiToNpm(api), ...rest }
  if (Object.keys(opts).length > 0) native.options = opts
  if (Array.isArray(models)) {
    const map: Record<string, unknown> = {}
    for (const model of models) {
      if (model && typeof model.id === 'string' && model.id !== '') {
        map[model.id] = toNativeModel(model)
      }
    }
    native.models = map
  }
  return native
}

function toNativeModel(model: ModelDef): Record<string, unknown> {
  const { name, contextWindow, maxTokens, cost, ...rest } = model
  delete (rest as Record<string, unknown>).id
  const out: Record<string, unknown> = { ...rest }
  if (typeof name === 'string' && name !== '') out.name = name
  const limit: Record<string, unknown> = {}
  if (typeof contextWindow === 'number') limit.context = contextWindow
  if (typeof maxTokens === 'number') limit.output = maxTokens
  if (Object.keys(limit).length > 0) out.limit = limit
  if (isPlainObject(cost)) {
    const mapped: Record<string, unknown> = { ...cost }
    if ('cacheRead' in mapped) {
      mapped.cache_read = mapped.cacheRead
      delete mapped.cacheRead
    }
    if ('cacheWrite' in mapped) {
      mapped.cache_write = mapped.cacheWrite
      delete mapped.cacheWrite
    }
    out.cost = mapped
  }
  return out
}

/** OpenCode v1 的 autoupdate（true/false/'notify'）兼容映射为 v2 原生 update 枚举 */
function normalizeLegacyAutoupdate(raw: unknown): 'auto' | 'notify' | 'disable' | undefined {
  if (raw === false) return 'disable'
  if (raw === 'notify') return 'notify'
  if (raw === true) return 'auto'
  return undefined
}

interface JsoncEdit {
  path: (string | number)[]
  /** undefined 表示删除该键 */
  value: unknown
}

export class OpenCodeAdapter implements AgentAdapter {
  readonly id = 'opencode' as const
  readonly label = 'OpenCode'
  readonly multiRole = false
  /** OPENCODE_CONFIG_DIR 可覆盖；未设置时与 OpenCode 一致走 ~/.config/opencode */
  readonly configDir: string

  constructor() {
    const envDir = process.env.OPENCODE_CONFIG_DIR?.trim()
    this.configDir = envDir
      ? isAbsolute(envDir)
        ? envDir
        : join(process.cwd(), envDir)
      : join(homedir(), '.config', 'opencode')
  }

  /** 已存在 opencode.jsonc 时优先用它（与 OpenCode 查找顺序一致）；都没有时默认写 opencode.json */
  get configPath(): string {
    const jsonc = join(this.configDir, 'opencode.jsonc')
    return existsSync(jsonc) ? jsonc : join(this.configDir, 'opencode.json')
  }

  get providersPath(): string {
    return this.configPath
  }

  get switchPath(): string {
    return this.configPath
  }

  get skillsDir(): string {
    return join(this.configDir, 'skills')
  }

  /** MCP 定义在同一文件顶层 mcp 下（集中管理页另行适配时再用） */
  get mcpPath(): string {
    return this.configPath
  }

  get ruleFiles(): RuleFileSpec[] {
    return [{ name: 'AGENTS.md', path: join(this.configDir, 'AGENTS.md'), kind: 'context' }]
  }

  readonly configSchema = OPENCODE_CONFIG_SCHEMA

  detect(): boolean {
    return existsSync(this.configPath)
  }

  /** 读取并解析配置文件；解析失败抛错中止写入，避免覆盖掉用户可手工修复的文件 */
  private async readDocument(): Promise<{ text: string; root: Record<string, unknown> }> {
    const content = (await readTextFile(this.configPath)) ?? ''
    const text = content.trim() === '' ? '{}' : content
    const errors: ParseError[] = []
    const parsed: unknown = parse(text, errors, { allowTrailingComma: true })
    if (errors.length > 0) {
      const first = errors[0]
      const before = text.slice(0, first.offset)
      const line = before.split('\n').length
      const column = first.offset - before.lastIndexOf('\n')
      throw new Error(
        `解析 ${this.configPath} 失败：错误码 ${first.error}（行 ${line}，列 ${column}）`
      )
    }
    if (!isPlainObject(parsed)) {
      throw new Error(`${this.configPath} 根节点必须是 JSON 对象`)
    }
    return { text, root: parsed }
  }

  /** 在原文上定点应用编辑（保留注释/格式）；无变化时原样返回 */
  private applyEdits(text: string, edits: JsoncEdit[]): string {
    let out = text
    for (const edit of edits) {
      const ops = modify(out, edit.path, edit.value, { formattingOptions: FORMAT })
      out = applyEdits(out, ops)
    }
    return out
  }

  private async writeDocument(edits: JsoncEdit[]): Promise<void> {
    await withConfigLock(async () => {
      const { text } = await this.readDocument()
      const next = this.applyEdits(text, edits)
      if (next === text) return
      await writeTextFileSafe(this.configPath, next.endsWith('\n') ? next : `${next}\n`)
    })
  }

  async readProviders(): Promise<ProviderMap> {
    const { root } = await this.readDocument()
    const providers = root.provider
    if (!isPlainObject(providers)) return {}
    const map: ProviderMap = {}
    for (const [id, raw] of Object.entries(providers)) {
      map[id] = toAppProvider(isPlainObject(raw) ? raw : {})
    }
    return map
  }

  async writeProviders(map: ProviderMap): Promise<void> {
    await withConfigLock(async () => {
      const { text, root } = await this.readDocument()
      const current = isPlainObject(root.provider) ? root.provider : {}
      const edits: JsoncEdit[] = []
      for (const [id, provider] of Object.entries(map)) {
        const native = toNativeProvider(provider)
        if (JSON.stringify(current[id]) === JSON.stringify(native)) continue
        edits.push({ path: ['provider', id], value: native })
      }
      for (const id of Object.keys(current)) {
        if (!(id in map)) edits.push({ path: ['provider', id], value: undefined })
      }
      if (edits.length === 0) return
      const next = this.applyEdits(text, edits)
      await writeTextFileSafe(this.configPath, next.endsWith('\n') ? next : `${next}\n`)
    })
  }

  async readSwitchState(): Promise<SwitchState> {
    const { root } = await this.readDocument()
    const model = root.model
    if (typeof model === 'string') {
      const slash = model.indexOf('/')
      if (slash > 0 && slash < model.length - 1) {
        return {
          roles: { default: { provider: model.slice(0, slash), model: model.slice(slash + 1) } }
        }
      }
      return { roles: {} }
    }
    // v2 对象形式 { providerID, model, variant }：读出当前供应商/模型（variant 切换模型时会被字符串形式替换）
    if (
      isPlainObject(model) &&
      typeof model.providerID === 'string' &&
      typeof model.model === 'string' &&
      model.providerID !== '' &&
      model.model !== ''
    ) {
      return { roles: { default: { provider: model.providerID, model: model.model } } }
    }
    return { roles: {} }
  }

  async writeSwitchState(state: SwitchState): Promise<void> {
    const assignment = state.roles.default
    const value = assignment ? `${assignment.provider}/${assignment.model}` : undefined
    await this.writeDocument([{ path: ['model'], value }])
  }

  async readConfigValues(): Promise<Record<string, unknown>> {
    const { root } = await this.readDocument()
    const values: Record<string, unknown> = {}
    for (const field of this.configSchema.flatMap((g) => g.fields)) {
      values[field.key] = getByPath(root, field.key)
    }
    if (values.update === undefined && 'autoupdate' in root) {
      values.update = normalizeLegacyAutoupdate(root.autoupdate)
    }
    if (values['compaction.keep.tokens'] === undefined) {
      const legacyKeep = getByPath(root, 'compaction.preserve_recent_tokens')
      if (typeof legacyKeep === 'number') {
        values['compaction.keep.tokens'] = legacyKeep
      }
    }
    return values
  }

  async writeConfigValues(updates: Record<string, unknown>, deletes: string[]): Promise<void> {
    const edits: JsoncEdit[] = []
    for (const [key, value] of Object.entries(updates)) {
      edits.push({ path: key.split('.'), value })
    }
    for (const key of deletes) {
      edits.push({ path: key.split('.'), value: undefined })
    }
    if ('update' in updates || deletes.includes('update')) {
      edits.push({ path: ['autoupdate'], value: undefined })
    }
    if ('compaction.keep.tokens' in updates || deletes.includes('compaction.keep.tokens')) {
      edits.push({ path: ['compaction', 'preserve_recent_tokens'], value: undefined })
    }
    await this.writeDocument(edits)
  }
}
