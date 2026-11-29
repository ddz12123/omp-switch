import { open } from 'fs/promises'
import { normalize, resolve } from 'path'
import type {
  AgentId,
  SessionMessage,
  SessionMessageRole,
  SessionRootInfo,
  SessionStats,
  SessionToolCall
} from '../shared/types'

/**
 * 会话文件的纯解析逻辑：不依赖 Electron，可同时被主进程与
 * sessionWorker（worker_threads）引用，避免解析阻塞主进程事件循环。
 */

/** 列表阶段每个会话文件只读头/尾各 16KB，避免全量读大文件 */
export const HEAD_BYTES = 16 * 1024
export const TAIL_BYTES = 16 * 1024
/** 结构化全文加载上限，超出只读前 24MB 的完整行 */
export const TRANSCRIPT_MAX_BYTES = 24 * 1024 * 1024
/** 单块文本/工具参数上限，原始视图仍可看全 */
const TEXT_BLOCK_MAX = 2 * 1024
/** 头部被超长 system prompt / 内嵌图片占满时，为找首条 user 消息额外读的上限 */
export const META_USER_SCAN_BYTES = 512 * 1024
const TITLE_MAX = 60
const SUMMARY_MAX = 120
/** 扫描文件的并发池大小（主进程 lstat 池与 worker 解析池共用） */
export const SCAN_CONCURRENCY = 8

/** 规范化为可比较的绝对路径 */
export function normalizeId(path: string): string {
  return normalize(resolve(path))
}

/** 读取文件前若干字节（用于提取头部元信息或截断查看） */
export async function readHead(filePath: string, bytes: number): Promise<string> {
  const fh = await open(filePath, 'r')
  try {
    const buf = Buffer.alloc(bytes)
    const { bytesRead } = await fh.read(buf, 0, bytes, 0)
    return buf.subarray(0, bytesRead).toString('utf-8')
  } finally {
    await fh.close()
  }
}

/** 读取文件末尾若干字节（尾部 model_change / 标题需要）；首行可能残破，调用方跳过 */
export async function readTail(filePath: string, bytes: number, size: number): Promise<string> {
  if (size <= 0) return ''
  const start = Math.max(0, size - bytes)
  const length = Math.min(bytes, size)
  const fh = await open(filePath, 'r')
  try {
    const buf = Buffer.alloc(length)
    const { bytesRead } = await fh.read(buf, 0, length, start)
    return buf.subarray(0, bytesRead).toString('utf-8')
  } finally {
    await fh.close()
  }
}

/** 固定大小的并发池，避免一次性打开成百上千个文件 */
export async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await fn(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/** 逐行解析 JSON 记录，坏行/半行跳过；tail 的首行一律丢弃 */
function* parseRecords(chunk: string, skipFirstLine = false): Generator<Record<string, unknown>> {
  const lines = chunk.split('\n')
  for (let i = skipFirstLine ? 1 : 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (!trimmed) continue
    let rec: unknown
    try {
      rec = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (typeof rec === 'object' && rec !== null && !Array.isArray(rec)) {
      yield rec as Record<string, unknown>
    }
  }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function truncateText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/** 动态拼接避免正则字面量里出现控制字符（ESLint no-control-regex） */
const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[a-zA-Z]`, 'g')

function stripAnsi(value: string): string {
  return value.replace(ANSI_PATTERN, '')
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

/**
 * Agent 会把图片附件与上下文以标记/XML 注入 user 文本，结构化阅读时不应原样展示。
 * 这里只做展示层清洗，原始 JSON 视图仍通过 readSessionRaw 看全文。
 */
const INJECTED_CONTEXT =
  /<t3_context[\s\S]*?<\/t3_context>|<system-reminder[\s\S]*?<\/system-reminder>|<context\b[^>]*>/gi
const IMAGE_MARKER = /\[Image:\s*([^\];]+?)\s*(?:;[\s\S]*?)?\]/gi
const ATTACHED_IMAGE = /\[Attached image\s+"[^"]*"[^\]]*\]/gi
const ATTACHMENT_META = /^(?:name|mimeType|sizeBytes|attachmentId|ref)\s*:\s*[^\n]*$/gim

function cleanDisplayText(value: string): string {
  return value
    .replace(INJECTED_CONTEXT, '')
    .replace(IMAGE_MARKER, (_match, name: string) => `［图片附件：${name.trim()}］`)
    .replace(ATTACHED_IMAGE, '')
    .replace(ATTACHMENT_META, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** content 兼容字符串与块数组两种形态，只取 text 块 */
function extractText(content: unknown): string {
  if (typeof content === 'string') return cleanDisplayText(stripAnsi(content))
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const b = block as Record<string, unknown>
    if (b.type === 'text' && typeof b.text === 'string') {
      parts.push(cleanDisplayText(stripAnsi(b.text)))
    }
  }
  return parts.join('\n')
}

/**
 * 方言适配：
 * - omp：model_change.model 已是 provider/model
 * - pi：model_change.provider + modelId 归一为 provider/modelId
 * 两种字段同时识别，因此 env/custom 等来源无需预先知道方言。
 */
function normalizeModelChange(rec: Record<string, unknown>): string {
  const model = asString(rec.model).trim()
  if (model) return model
  const provider = asString(rec.provider).trim()
  const modelId = asString(rec.modelId).trim()
  return [provider, modelId].filter(Boolean).join('/')
}

function normalizeMessageModel(message: Record<string, unknown>): string {
  const provider = asString(message.provider).trim()
  const model = asString(message.model).trim()
  if (!model) return ''
  if (provider && !model.includes('/') && !model.startsWith(`${provider}/`)) {
    return `${provider}/${model}`
  }
  return model
}

/** root kind 推断 + 路径兜底（/.omp/ → omp、/.pi/ → pi） */
function inferAgentFromRoot(root: SessionRootInfo | null): AgentId | null {
  if (!root) return null
  if (root.kind === 'omp-default') return 'omp'
  if (root.kind === 'pi-default') return 'pi'
  const parts = normalizeId(root.path).toLowerCase().split(/[\\/]/)
  if (parts.includes('.omp')) return 'omp'
  if (parts.includes('.pi')) return 'pi'
  return null
}

export interface ParsedSessionMeta {
  id: string
  title: string
  summary: string
  /** 首条 user 文本（未截断），供大头部补偿复用 */
  firstUserText: string
  cwd: string
  createdAt: string
  model?: string
  agent: AgentId | null
}

/**
 * 轻量元数据索引：只读头 16KB + 尾 16KB。
 * 标题优先级：文件顺序上最后出现的 title / title_change 记录 → pi session_info.name →
 * 首条 user 文本（60 字）→ 文件名。model 取头尾合并后的最后一条 model_change。
 */
export function parseSessionMeta(
  head: string,
  tail: string,
  fileBase: string,
  root: SessionRootInfo | null = null
): ParsedSessionMeta {
  let id = ''
  let cwd = ''
  let createdAt = ''
  // title 与 title_change 共用同一个变量：记录按文件顺序到达（head 在前、tail 在后），
  // 后出现的覆盖先出现的，避免头部旧 title 记录压过尾部更新的 title_change
  let lastTitle = ''
  let sessionInfoName = ''
  let firstUserText = ''
  let model = ''
  let sawPi = false
  let sawOmp = false

  // 头尾可能有重叠；重复的旧记录不影响"取最后一条"的结果
  for (const rec of [...parseRecords(head), ...parseRecords(tail, true)]) {
    const type = asString(rec.type)
    if (type === 'session') {
      if (!id) id = asString(rec.id)
      if (!cwd) cwd = asString(rec.cwd)
      if (!createdAt) createdAt = asString(rec.timestamp)
      if (asString(rec.titleSource) || asString(rec.title)) sawOmp = true
    } else if (type === 'title' || type === 'title_change') {
      const value = asString(rec.title).trim()
      if (value) lastTitle = value
    } else if (type === 'session_info') {
      const value = asString(rec.name).trim()
      if (value) sessionInfoName = value
      sawPi = true
    } else if (type === 'model_change') {
      const value = normalizeModelChange(rec)
      if (value) model = value
      if (asString(rec.model)) sawOmp = true
      else if (asString(rec.provider) || asString(rec.modelId)) sawPi = true
    } else if (type === 'message' && !firstUserText) {
      const raw = rec.message
      if (typeof raw === 'object' && raw !== null) {
        const message = raw as Record<string, unknown>
        if (message.role === 'user') firstUserText = oneLine(extractText(message.content))
      }
    }
  }

  const title =
    lastTitle ||
    sessionInfoName ||
    truncateText(firstUserText, TITLE_MAX) ||
    truncateText(fileBase, TITLE_MAX)
  const agent =
    inferAgentFromRoot(root) ?? (sawPi && !sawOmp ? 'pi' : sawOmp && !sawPi ? 'omp' : null)

  return {
    id,
    title,
    summary: truncateText(firstUserText, SUMMARY_MAX),
    firstUserText,
    cwd,
    createdAt,
    model: model || undefined,
    agent
  }
}

/**
 * 读取并解析单个会话文件的元信息：头尾 16KB 为主，头部没有 user 文本时
 * 只补读一次更大的头部（≤512KB）找首条 user 文本，其余字段仍以头尾解析结果为准。
 * 供 worker 与主进程回退路径共用。
 */
export async function buildParsedMeta(
  filePath: string,
  fileBase: string,
  root: SessionRootInfo | null,
  size: number
): Promise<ParsedSessionMeta> {
  const head = await readHead(filePath, HEAD_BYTES)
  const tail = size > HEAD_BYTES ? await readTail(filePath, TAIL_BYTES, size) : ''
  const parsed = parseSessionMeta(head, tail, fileBase, root)

  if (!parsed.firstUserText && size > HEAD_BYTES) {
    const widerHead = await readHead(filePath, Math.min(size, META_USER_SCAN_BYTES))
    const wider = parseSessionMeta(widerHead, '', fileBase, root)
    if (wider.firstUserText) {
      parsed.firstUserText = wider.firstUserText
      parsed.summary = truncateText(wider.firstUserText, SUMMARY_MAX)
      if (parsed.title === truncateText(fileBase, TITLE_MAX)) {
        parsed.title = truncateText(wider.firstUserText, TITLE_MAX)
      }
    }
  }
  return parsed
}

function recordTimestamp(rec: Record<string, unknown>): string {
  const ts = rec.timestamp
  if (typeof ts === 'string' && ts) return ts
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    const date = new Date(ts)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return ''
}

function messageTimestamp(message: Record<string, unknown>): string {
  const ts = message.timestamp
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    const date = new Date(ts)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return ''
}

function compactArgs(value: unknown): string {
  if (value === undefined || value === null) return ''
  try {
    const json = JSON.stringify(value)
    return typeof json === 'string' ? truncateText(json, TEXT_BLOCK_MAX) : ''
  } catch {
    return ''
  }
}

/** 只取阅读器会展示的 totalTokens，其余 usage 字段一律不进 IPC */
function normalizeTokens(value: unknown): number {
  if (typeof value !== 'object' || value === null) return 0
  return asNumber((value as Record<string, unknown>).totalTokens)
}

/**
 * 解析单条 message 记录为结构化消息。
 * 只拷贝展示所需字段，providerPayload / details / toolResult.details /
 * contextSnapshot / thinkingSignature 等大字段全部剥离。
 */
export function parseSessionMessage(message: Record<string, unknown>, ts: string): SessionMessage {
  const role = asString(message.role) as SessionMessageRole
  const texts: string[] = []
  const thinkings: string[] = []
  const toolCalls: SessionToolCall[] = []
  const content = message.content

  if (typeof content === 'string') {
    const text = cleanDisplayText(stripAnsi(content))
    if (text) texts.push(truncateText(text, TEXT_BLOCK_MAX))
  } else if (Array.isArray(content)) {
    for (const item of content) {
      if (typeof item !== 'object' || item === null) continue
      const block = item as Record<string, unknown>
      if (block.type === 'text') {
        const text = cleanDisplayText(stripAnsi(asString(block.text)))
        if (text) texts.push(truncateText(text, TEXT_BLOCK_MAX))
      } else if (block.type === 'thinking') {
        const thinking = cleanDisplayText(
          stripAnsi(asString(block.thinking) || asString(block.text))
        )
        if (thinking) thinkings.push(truncateText(thinking, TEXT_BLOCK_MAX))
      } else if (block.type === 'toolCall') {
        toolCalls.push({
          id: asString(block.id),
          name: asString(block.name) || '未知工具',
          args: compactArgs(block.arguments ?? block.args)
        })
      }
    }
  }

  const result: SessionMessage = {
    role,
    text: texts.join('\n'),
    ts: ts || messageTimestamp(message)
  }
  if (thinkings.length) result.thinking = thinkings.join('\n')
  if (toolCalls.length) result.toolCalls = toolCalls

  if (role === 'toolResult') {
    result.toolCallId = asString(message.toolCallId)
    result.toolName = asString(message.toolName) || '未知工具'
    result.isError = message.isError === true
  }
  if (role === 'assistant') {
    const tokens = normalizeTokens(message.usage)
    if (tokens > 0) result.tokens = tokens
    const model = normalizeMessageModel(message)
    if (model) result.model = model
    const stopReason = asString(message.stopReason)
    const errorMessage = asString(message.errorMessage)
    if (errorMessage || stopReason === 'error' || stopReason === 'aborted') {
      result.errorMessage = errorMessage || `${stopReason}（未提供错误详情）`
    }
  }
  return result
}

/**
 * 按需加载结构化全文的解析部分：逐行解析 type:message 记录，同时汇总
 * 消息/工具/错误计数、tokens、模型与起止时间。文件读取由调用方（worker 或
 * 主进程回退路径）完成，这里只做 CPU 密集的解析。
 */
export function buildTranscriptFromContent(
  content: string,
  truncated: boolean
): { messages: SessionMessage[]; stats: SessionStats; truncated: boolean } {
  const lines = content.split('\n')
  if (truncated) lines.pop() // 截断处最后一行通常残破

  const messages: SessionMessage[] = []
  const stats: SessionStats = {
    messages: 0,
    questions: 0,
    toolCalls: 0,
    errors: 0,
    totalTokens: 0,
    models: [],
    startedAt: '',
    endedAt: ''
  }
  const models = new Set<string>()

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let rec: unknown
    try {
      rec = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (typeof rec !== 'object' || rec === null) continue
    const record = rec as Record<string, unknown>
    const ts = recordTimestamp(record)
    if (ts && !stats.startedAt) stats.startedAt = ts
    if (ts) stats.endedAt = ts

    if (record.type === 'model_change') {
      const model = normalizeModelChange(record)
      if (model) models.add(model)
      continue
    }
    if (record.type !== 'message') continue
    const raw = record.message
    if (typeof raw !== 'object' || raw === null) continue
    const rawMessage = raw as Record<string, unknown>
    const role = asString(rawMessage.role)
    if (role !== 'user' && role !== 'assistant' && role !== 'toolResult') continue

    const message = parseSessionMessage(rawMessage, ts)
    messages.push(message)
    stats.messages++
    if (role === 'user') stats.questions++
    stats.toolCalls += message.toolCalls?.length ?? 0
    if (message.errorMessage) stats.errors++
    if (role === 'toolResult' && message.isError) stats.errors++
    stats.totalTokens += message.tokens ?? 0
    if (message.model) models.add(message.model)
  }

  stats.models = [...models]
  return { messages, stats, truncated }
}
