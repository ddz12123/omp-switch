import { existsSync } from 'fs'
import { lstat, readdir, readFile, realpath, rm, rmdir, stat } from 'fs/promises'
import { homedir } from 'os'
import { Worker } from 'worker_threads'
import { basename, dirname, isAbsolute, join, relative, sep } from 'path'
import type {
  SessionMeta,
  SessionRaw,
  SessionRootInfo,
  SessionRootKind,
  SessionTranscript
} from '../shared/types'
import { readAppConfig } from './appConfig'
import { getOmpAgentDir, getOmpProfile } from './agents'
import { logWarn } from './lib/logger'
import {
  SCAN_CONCURRENCY,
  TRANSCRIPT_MAX_BYTES,
  buildParsedMeta,
  buildTranscriptFromContent,
  mapPool,
  normalizeId,
  readHead,
  type ParsedSessionMeta
} from './sessionParse'

/**
 * 会话（sessions）读取与管理。
 *
 * pi / omp 都基于 pi-coding-agent，内部 APP_NAME 均为 "pi"，因此共用同一组 env：
 * - PI_CODING_AGENT_DIR：整个 agent home（会话在 <home>/sessions）
 * - PI_CODING_AGENT_SESSION_DIR：直接指定会话目录
 * 二者只有默认 home 不同（~/.pi/agent vs ~/.omp/agent）。
 * 会话文件同为 version:3 JSONL，仅字段方言不同（model_change / 标题），
 * 因此用一套解析器 + 按记录自动适配方言，root 来源只是优先提示。
 *
 * 主进程只负责路径安全校验与结果组装；所有 JSON 解析跑在 sessionWorker
 * （worker_threads）里，大文件解析不再阻塞托盘与 IPC（见 sessionParse.ts）。
 */

const OMP_DEFAULT_SESSIONS = join(homedir(), '.omp', 'agent', 'sessions')
const PI_DEFAULT_SESSIONS = join(homedir(), '.pi', 'agent', 'sessions')
const ENV_AGENT_DIR = 'PI_CODING_AGENT_DIR'
const ENV_SESSION_DIR = 'PI_CODING_AGENT_SESSION_DIR'

/** 原始查看上限，超出截断（大会话文件可达数 MB） */
const RAW_MAX_BYTES = 8 * 1024 * 1024

/** 展开 env 里可能的 ~ 前缀 */
function expandTilde(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2))
  return p
}

/**
 * 读取 pi 的 settings.json 里的 sessionDir 设置。
 * omp 没有这个配置项（会话目录固定为 <agent dir>/sessions，实测 `omp config list` 无此键），
 * 因此只探测 pi；相对路径按官方文档相对 agent home 解析，文件缺失或损坏时静默忽略。
 */
async function readConfigSessionDirs(home: string): Promise<string[]> {
  const dirs: string[] = []
  const push = (value: unknown): void => {
    if (typeof value !== 'string' || value.trim() === '') return
    const expanded = expandTilde(value.trim())
    dirs.push(isAbsolute(expanded) ? expanded : join(home, expanded))
  }
  try {
    const raw = await readFile(join(home, 'settings.json'), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null) {
      push((parsed as Record<string, unknown>).sessionDir)
    }
  } catch {
    // settings.json 不存在或解析失败，跳过
  }
  return dirs
}

/**
 * 枚举全部候选会话根目录，去重（按规范化绝对路径）：
 * 默认 home ×2（含 omp 命名 profile）→ PI_CODING_AGENT_DIR/sessions →
 * PI_CODING_AGENT_SESSION_DIR → pi settings.json 的 sessionDir → 用户自定义。
 */
export async function resolveSessionRoots(): Promise<SessionRootInfo[]> {
  const roots: SessionRootInfo[] = []
  const seen = new Set<string>()
  const add = (rawPath: string, label: string, kind: SessionRootKind): void => {
    const id = normalizeId(expandTilde(rawPath.trim()))
    if (!id || seen.has(id)) return
    seen.add(id)
    roots.push({ id, label, path: id, kind, exists: existsSync(id) })
  }

  add(OMP_DEFAULT_SESSIONS, 'OMP · 默认目录', 'omp-default')
  add(PI_DEFAULT_SESSIONS, 'Pi · 默认目录', 'pi-default')

  // omp 命名 profile 有独立的 agent 目录，会话也存在各自目录下
  const ompProfile = getOmpProfile()
  if (ompProfile !== '') {
    add(join(getOmpAgentDir(), 'sessions'), `OMP · profile ${ompProfile}`, 'omp-default')
  }

  const envHome = process.env[ENV_AGENT_DIR]?.trim()
  if (envHome)
    add(join(expandTilde(envHome), 'sessions'), `自定义 · ${ENV_AGENT_DIR}`, 'env-agent-dir')

  const envSession = process.env[ENV_SESSION_DIR]?.trim()
  if (envSession) add(envSession, `自定义 · ${ENV_SESSION_DIR}`, 'env-session-dir')

  // pi settings.json 里的 sessionDir（env home 生效时 pi 会用该 home 下的配置）
  const homes: { home: string; label: string }[] = [
    { home: join(homedir(), '.pi', 'agent'), label: 'pi' }
  ]
  if (envHome) homes.push({ home: expandTilde(envHome), label: ENV_AGENT_DIR })
  for (const { home, label } of homes) {
    for (const dir of await readConfigSessionDirs(home)) {
      add(dir, `配置 · ${label} sessionDir`, 'config-session-dir')
    }
  }

  const config = await readAppConfig()
  const customDirs = Array.isArray(config.sessions?.customDirs) ? config.sessions.customDirs : []
  for (const dir of customDirs) {
    if (typeof dir === 'string' && dir.trim()) add(dir, '自定义 · 手动', 'custom')
  }

  // 真实路径去重：字符串级归一化挡不住 Windows 大小写/链接风格差异
  // （如 C:\USERS\X\.pi\agent 与 C:\Users\X\.pi\agent 指向同一目录），
  // 不去重会让同一批会话列出两份、totalSize 翻倍
  const resolved = await Promise.all(
    roots.map(async (root) => ({ root, real: await resolveRealSessionRoot(root) }))
  )
  const seenReal = new Set<string>()
  const deduped: SessionRootInfo[] = []
  for (const { root, real } of resolved) {
    if (real !== null) {
      // Windows 文件系统大小写不敏感，统一小写后再比较
      const key = normalizeId(real).toLowerCase()
      if (seenReal.has(key)) continue
      seenReal.add(key)
    }
    deduped.push(root)
  }
  return deduped
}

/** Compare canonical paths so a symlinked parent cannot bypass containment checks. */
function isInsideRealPath(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * Resolve an existing session root. An explicitly configured root may itself be a symlink or
 * junction, but its canonical destination must be a directory.
 */
async function resolveRealSessionRoot(root: SessionRootInfo): Promise<string | null> {
  try {
    const lexicalStat = await lstat(root.path)
    if (!lexicalStat.isDirectory() && !lexicalStat.isSymbolicLink()) return null
    const resolved = normalizeId(await realpath(root.path))
    const resolvedStat = await stat(resolved)
    return resolvedStat.isDirectory() ? resolved : null
  } catch {
    return null
  }
}

/** Require an existing regular .jsonl file inside one of the canonical session roots. */
async function assertSessionPathInRoots(roots: SessionRootInfo[], target: string): Promise<string> {
  const lexicalTarget = normalizeId(target)
  if (!/\.jsonl$/i.test(lexicalTarget)) {
    throw new Error(`Only regular .jsonl session files are allowed: ${target}`)
  }

  const targetStat = await lstat(lexicalTarget)
  // lstat does not follow the final symlink, so symbolic links and junctions are rejected here.
  if (!targetStat.isFile()) throw new Error(`Session path is not a regular file: ${target}`)
  const realTarget = normalizeId(await realpath(lexicalTarget))

  for (const root of roots) {
    const realRoot = await resolveRealSessionRoot(root)
    if (realRoot && isInsideRealPath(realRoot, realTarget)) return realTarget
  }
  throw new Error(`Refusing to access a path outside the session roots: ${target}`)
}

/** Validate one session file and return its canonical absolute path. */
async function assertSessionPath(target: string): Promise<string> {
  return assertSessionPathInRoots(await resolveSessionRoots(), target)
}

/** A recursively removed sibling log directory must be a real in-root directory, never a link. */
async function resolveSafeSessionLogDir(
  roots: SessionRootInfo[],
  target: string
): Promise<string | null> {
  try {
    const lexicalTarget = normalizeId(target)
    const targetStat = await lstat(lexicalTarget)
    if (!targetStat.isDirectory()) return null
    const realTarget = normalizeId(await realpath(lexicalTarget))
    for (const root of roots) {
      const realRoot = await resolveRealSessionRoot(root)
      if (realRoot && isInsideRealPath(realRoot, realTarget) && realRoot !== realTarget) {
        return realTarget
      }
    }
  } catch {
    // Missing or unsafe sibling log directories are intentionally left untouched.
  }
  return null
}

// ── 会话解析 worker（大文件 JSON.parse 不再阻塞主进程） ────────────────

interface WorkerResponse {
  id: number
  ok: boolean
  result?: unknown
  error?: string
}

let worker: Worker | null = null
/** worker 无法创建（极端环境/文件缺失）后不再反复尝试，直接走主进程回退 */
let workerBroken = false
let workerSeq = 0
const pendingWorkerRequests = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()

/** 托盘常驻场景下空闲 worker 白占一个线程堆，空闲一段时间后 terminate，下次请求懒重建 */
const WORKER_IDLE_MS = 5 * 60 * 1000
let workerIdleTimer: NodeJS.Timeout | null = null

function scheduleWorkerIdleTerminate(): void {
  if (workerIdleTimer) clearTimeout(workerIdleTimer)
  workerIdleTimer = setTimeout(() => {
    workerIdleTimer = null
    // 有在途请求则不杀，该请求结束后会再次调度
    if (pendingWorkerRequests.size > 0) return
    const w = worker
    worker = null
    void w?.terminate().catch(() => {})
  }, WORKER_IDLE_MS)
  workerIdleTimer.unref?.()
}

/**
 * worker 文件路径：打包后解包到 app.asar.unpacked，规避 asar 内 Worker 加载的兼容风险。
 * 本文件被拆进 chunks/ 后 __dirname 是 chunks 目录，与入口同级的 sessionWorker.js 在上一级，
 * 故按候选顺序探测存在的文件（同级 → 上一级），找不到时回退到上一级（生产布局的预期位置）。
 */
function sessionWorkerPath(): string {
  const candidates = [
    join(__dirname, 'sessionWorker.js'),
    join(__dirname, '..', 'sessionWorker.js')
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate.replace('app.asar', 'app.asar.unpacked')
  }
  return candidates[1].replace('app.asar', 'app.asar.unpacked')
}

function failPending(error: Error): void {
  for (const task of pendingWorkerRequests.values()) task.reject(error)
  pendingWorkerRequests.clear()
}

function ensureWorker(): Worker | null {
  if (worker) return worker
  if (workerBroken) return null
  try {
    const w = new Worker(sessionWorkerPath())
    w.on('message', (msg: WorkerResponse) => {
      const task = pendingWorkerRequests.get(msg.id)
      if (!task) return
      pendingWorkerRequests.delete(msg.id)
      if (msg.ok) task.resolve(msg.result)
      else task.reject(new Error(msg.error ?? 'session worker 返回失败'))
    })
    w.on('error', (error) => {
      failPending(error instanceof Error ? error : new Error(String(error)))
      worker = null
    })
    w.on('exit', () => {
      failPending(new Error('session worker 已退出'))
      if (worker === w) worker = null
    })
    worker = w
    return w
  } catch (error) {
    workerBroken = true
    logWarn('sessions', '会话解析 worker 启动失败，回退主进程解析', error)
    return null
  }
}

/** 发起 worker 请求；启动失败或运行中崩溃时回退主进程解析，功能不丢 */
async function withWorker<T>(
  payload: { op: 'meta' | 'transcript'; [key: string]: unknown },
  fallback: () => Promise<T>
): Promise<T> {
  const w = ensureWorker()
  if (!w) return fallback()
  const id = ++workerSeq
  try {
    return (await new Promise<unknown>((resolve, reject) => {
      pendingWorkerRequests.set(id, { resolve, reject })
      w.postMessage({ id, ...payload })
    })) as T
  } catch (error) {
    logWarn(
      'sessions',
      `session worker 请求失败（op=${String(payload.op)}），回退主进程解析`,
      error
    )
    return fallback()
  } finally {
    scheduleWorkerIdleTerminate()
  }
}

// ── 元数据组装 ──────────────────────────────────────────────────────

/** 把 worker / 回退路径解析出的裸元信息组装为列表用的 SessionMeta */
function assembleMeta(
  parsed: ParsedSessionMeta,
  args: { rootId: string; filePath: string; fileBase: string; mtimeMs: number; size: number }
): SessionMeta {
  return {
    rootId: args.rootId,
    id: parsed.id || args.fileBase,
    filePath: args.filePath,
    title: parsed.title,
    summary: parsed.summary,
    cwd: parsed.cwd,
    createdAt: parsed.createdAt,
    updatedAt: new Date(args.mtimeMs).toISOString(),
    model: parsed.model,
    agent: parsed.agent,
    size: args.size
  }
}

/**
 * 只认 root/<项目>/<file>.jsonl 三层结构：
 * 跳过 subagent-artifacts 目录、与 .jsonl 同名的 sidecar 目录（其中的嵌套 jsonl 是子代理/日志噪声）。
 * 目录项一律不递归，符号链接（Dirent.isFile=false）也不会被收集。
 */
async function collectSessionFiles(root: string): Promise<string[]> {
  const projects = await readdir(root, { withFileTypes: true }).catch(() => [])
  const files: string[] = []
  for (const project of projects) {
    if (!project.isDirectory() || project.name.toLowerCase() === 'subagent-artifacts') continue
    const projectPath = join(root, project.name)
    const entries = await readdir(projectPath, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.isFile() && /\.jsonl$/i.test(entry.name)) files.push(join(projectPath, entry.name))
    }
  }
  return files
}

interface CachedSessionMeta {
  mtimeMs: number
  size: number
  rootId: string
  meta: SessionMeta
}

/** 模块级元数据缓存：刷新时只 lstat，未变更项直接复用，消失项剔除 */
const metaCache = new Map<string, CachedSessionMeta>()

/** 遍历所有会话根目录，读取轻量元数据索引，按修改时间倒序 */
export async function listSessions(): Promise<SessionMeta[]> {
  const roots = (await resolveSessionRoots()).filter((root) => root.exists)
  // 每个 root 的 realpath 只解析一次，供下方逐文件包含性校验复用（避免 syscall 放大）
  const realRoots = new Map<string, string | null>()
  for (const root of roots) {
    realRoots.set(root.id, await resolveRealSessionRoot(root))
  }

  const groups = await Promise.all(
    roots.map(async (root) => ({ root, files: await collectSessionFiles(root.path) }))
  )
  const tasks = groups.flatMap(({ root, files }) => files.map((filePath) => ({ root, filePath })))

  const alive = new Set(tasks.map(({ filePath }) => normalizeId(filePath)))
  for (const key of metaCache.keys()) if (!alive.has(key)) metaCache.delete(key)

  const results: (SessionMeta | null)[] = new Array<SessionMeta | null>(tasks.length).fill(null)
  /** 缓存未命中、待 worker 解析的文件（含回填到 results 的下标） */
  const misses: {
    index: number
    root: SessionRootInfo
    filePath: string
    fileBase: string
    size: number
    mtimeMs: number
  }[] = []

  // 主进程只做 lstat / 缓存命中 / 路径安全校验（安全边界不出主进程），解析交给 worker
  await mapPool(tasks, SCAN_CONCURRENCY, async ({ root, filePath }, index) => {
    try {
      const st = await lstat(filePath)
      if (!st.isFile()) return
      const key = normalizeId(filePath)
      const cached = metaCache.get(key)
      if (
        cached &&
        cached.mtimeMs === st.mtimeMs &&
        cached.size === st.size &&
        cached.rootId === root.id
      ) {
        results[index] = cached.meta
        return
      }
      if (!/\.jsonl$/i.test(key)) return
      const realTarget = normalizeId(await realpath(filePath))
      const realRoot = realRoots.get(root.id)
      if (!realRoot || !isInsideRealPath(realRoot, realTarget)) return
      misses.push({
        index,
        root,
        filePath,
        fileBase: basename(filePath).replace(/\.jsonl$/i, ''),
        size: st.size,
        mtimeMs: st.mtimeMs
      })
    } catch (error) {
      // 单个文件读失败或路径校验失败不影响整体列表
      logWarn('sessions', `会话文件读取失败，已跳过: ${filePath}`, error)
    }
  })

  const parsedByPath = await withWorker<Record<string, ParsedSessionMeta>>(
    {
      op: 'meta',
      tasks: misses.map(({ filePath, fileBase, root, size }) => ({
        filePath,
        fileBase,
        root,
        size
      }))
    },
    async () => {
      // 回退：worker 不可用时在主进程解析（牺牲流畅度保功能）
      const out: Record<string, ParsedSessionMeta> = {}
      await mapPool(misses, SCAN_CONCURRENCY, async (task) => {
        try {
          out[task.filePath] = await buildParsedMeta(
            task.filePath,
            task.fileBase,
            task.root,
            task.size
          )
        } catch (error) {
          logWarn('sessions', `会话元数据解析失败: ${task.filePath}`, error)
        }
      })
      return out
    }
  )

  for (const task of misses) {
    const parsed = parsedByPath[task.filePath]
    if (!parsed) continue
    const meta = assembleMeta(parsed, {
      rootId: task.root.id,
      filePath: task.filePath,
      fileBase: task.fileBase,
      mtimeMs: task.mtimeMs,
      size: task.size
    })
    // 列表/删除/查看都按渲染层传回的原始路径定位，保持与 resolveSessionRoots 一致
    metaCache.set(normalizeId(task.filePath), {
      mtimeMs: task.mtimeMs,
      size: task.size,
      rootId: task.root.id,
      meta
    })
    results[task.index] = meta
  }

  return results
    .filter((meta): meta is SessionMeta => meta !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** 读取单个会话文件的原始文本（供只读查看），过大截断 */
export async function readSessionRaw(filePath: string): Promise<SessionRaw> {
  const resolved = await assertSessionPath(filePath)
  const st = await lstat(resolved)
  if (!st.isFile()) throw new Error(`Session path is not a regular file: ${filePath}`)
  if (st.size > RAW_MAX_BYTES) {
    return { filePath: resolved, content: await readHead(resolved, RAW_MAX_BYTES), truncated: true }
  }
  return { filePath: resolved, content: await readFile(resolved, 'utf-8'), truncated: false }
}

/** 读取单个会话文件的元信息（不校验 root 归属，供内部使用） */
export async function readSessionMeta(
  filePath: string,
  root: SessionRootInfo | null = null
): Promise<SessionMeta> {
  const st = await lstat(filePath)
  const fileBase = basename(filePath).replace(/\.jsonl$/i, '')
  const parsed = await buildParsedMeta(filePath, fileBase, root, st.size)
  return assembleMeta(parsed, {
    rootId: root?.id ?? '',
    filePath,
    fileBase,
    mtimeMs: st.mtimeMs,
    size: st.size
  })
}

/** 按需加载结构化全文：路径校验后交给 worker 解析（上限 24MB，超出截断） */
export async function loadTranscript(filePath: string): Promise<SessionTranscript> {
  const resolved = await assertSessionPath(filePath)
  const parsed = await withWorker<{
    messages: SessionTranscript['messages']
    stats: SessionTranscript['stats']
    truncated: boolean
  }>({ op: 'transcript', filePath: resolved }, async () => {
    // 回退：worker 不可用时在主进程读 + 解析
    const st = await lstat(resolved)
    const truncated = st.size > TRANSCRIPT_MAX_BYTES
    const content = truncated
      ? await readHead(resolved, TRANSCRIPT_MAX_BYTES)
      : await readFile(resolved, 'utf-8')
    return buildTranscriptFromContent(content, truncated)
  })
  return { filePath: resolved, ...parsed }
}

/** Resolve the existing working directory recorded inside a validated session file. */
export async function resolveSessionWorkingDirectory(filePath: string): Promise<string> {
  const resolvedSession = await assertSessionPath(filePath)
  const meta = await readSessionMeta(resolvedSession)
  const expanded = meta.cwd ? expandTilde(meta.cwd.trim()) : ''
  if (!expanded || !isAbsolute(expanded)) {
    throw new Error('Session does not contain a valid absolute working directory')
  }

  const workingDirectory = normalizeId(expanded)
  const workingDirectoryStat = await stat(workingDirectory)
  if (!workingDirectoryStat.isDirectory()) {
    throw new Error(`Session working directory does not exist: ${workingDirectory}`)
  }
  return normalizeId(await realpath(workingDirectory))
}

/**
 * 批量删除会话，逐条：
 * ① 路径安全校验（须落在某个会话根内）；② 删 .jsonl；
 * ③ 删同名 sibling 日志目录（去 .jsonl 的同名目录）；④ 父项目目录若空则删（不删根目录）。
 * 共享的 blobs/ 图片附件不动。
 */
export async function deleteSessions(filePaths: string[]): Promise<{ deleted: number }> {
  const roots = await resolveSessionRoots()
  const rootIds = new Set(
    (await Promise.all(roots.map(resolveRealSessionRoot))).filter(
      (root): root is string => root !== null
    )
  )
  // Validate every path before mutating the filesystem. A top-level session can own a same-name
  // log directory containing nested .jsonl sessions; deleting it first must not make validation of
  // another selected nested session fail with ENOENT. Canonical paths also collapse root aliases.
  const resolvedPaths = [
    ...new Set(await Promise.all(filePaths.map((path) => assertSessionPathInRoots(roots, path))))
  ]
  for (const path of [...filePaths, ...resolvedPaths]) metaCache.delete(normalizeId(path))

  for (const resolved of resolvedPaths) {
    await rm(resolved, { force: true })

    const logDir = await resolveSafeSessionLogDir(roots, resolved.replace(/\.jsonl$/i, ''))
    if (logDir) await rm(logDir, { recursive: true, force: true })

    const parent = dirname(resolved)
    if (!rootIds.has(normalizeId(parent))) {
      const remaining = await readdir(parent).catch(() => null)
      // rmdir only removes an empty parent and never recursively removes a session root.
      if (remaining && remaining.length === 0) await rmdir(parent).catch(() => {})
    }
  }
  return { deleted: resolvedPaths.length }
}

/** 校验会话路径合法（供 ipc show-in-folder 复用） */
export async function resolveSafeSessionPath(filePath: string): Promise<string> {
  return assertSessionPath(filePath)
}
