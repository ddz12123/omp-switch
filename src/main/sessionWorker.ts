import { lstat, readFile } from 'fs/promises'
import { parentPort } from 'worker_threads'
import type { SessionRootInfo } from '../shared/types'
import {
  SCAN_CONCURRENCY,
  TRANSCRIPT_MAX_BYTES,
  buildParsedMeta,
  buildTranscriptFromContent,
  mapPool,
  readHead,
  type ParsedSessionMeta
} from './sessionParse'

/**
 * 会话解析 worker：所有 JSON.parse / 逐行解析跑在这里，
 * 主进程只做路径安全校验与结果组装，大文件解析不再冻结托盘和 IPC。
 * 通过 electron-vite 的独立入口打包为 out/main/sessionWorker.js。
 */

interface MetaTask {
  /** 会话文件路径（主进程已完成安全校验） */
  filePath: string
  /** 去掉 .jsonl 后缀的文件名（标题兜底用） */
  fileBase: string
  /** 会话根目录信息（agent 方言推断用） */
  root: SessionRootInfo | null
  /** 主进程 lstat 得到的文件大小，避免 worker 重复 stat */
  size: number
}

type WorkerRequest =
  { id: number; op: 'meta'; tasks: MetaTask[] } | { id: number; op: 'transcript'; filePath: string }

async function handleMeta(tasks: MetaTask[]): Promise<Record<string, ParsedSessionMeta>> {
  const out: Record<string, ParsedSessionMeta> = {}
  // 单个文件读失败不影响整批（与原主进程逐文件 catch 行为一致）
  await mapPool(tasks, SCAN_CONCURRENCY, async (task) => {
    try {
      out[task.filePath] = await buildParsedMeta(task.filePath, task.fileBase, task.root, task.size)
    } catch {
      // 留空：主进程按「该文件本次无结果」处理
    }
  })
  return out
}

async function handleTranscript(
  filePath: string
): Promise<ReturnType<typeof buildTranscriptFromContent>> {
  const st = await lstat(filePath)
  const truncated = st.size > TRANSCRIPT_MAX_BYTES
  const content = truncated
    ? await readHead(filePath, TRANSCRIPT_MAX_BYTES)
    : await readFile(filePath, 'utf-8')
  return buildTranscriptFromContent(content, truncated)
}

parentPort?.on('message', (req: WorkerRequest) => {
  if (typeof req !== 'object' || req === null || typeof req.id !== 'number') return
  void (async () => {
    try {
      const result =
        req.op === 'meta'
          ? await handleMeta(req.tasks)
          : req.op === 'transcript'
            ? await handleTranscript(req.filePath)
            : undefined
      parentPort?.postMessage({ id: req.id, ok: true, result })
    } catch (error) {
      parentPort?.postMessage({
        id: req.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  })()
})
