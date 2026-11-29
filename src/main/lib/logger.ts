import { app } from 'electron'
import { appendFile, mkdir, rename, stat } from 'fs/promises'
import { join } from 'path'
import { inspect } from 'util'

/**
 * 主进程轻量日志：写入系统日志目录，超过 1MB 轮转为 .old，同时镜像到 console
 * 便于开发期观察。只用于记录此前被静默吞掉的降级/异常路径，不给正常流程增加 IO。
 */
const MAX_LOG_BYTES = 1024 * 1024
let logPathPromise: Promise<string> | null = null

function getLogPath(): Promise<string> {
  if (!logPathPromise) {
    logPathPromise = (async () => {
      const dir = join(app.getPath('logs'))
      await mkdir(dir, { recursive: true })
      return join(dir, `${app.getName()}.log`)
    })()
  }
  return logPathPromise
}

async function write(
  level: 'WARN' | 'ERROR',
  scope: string,
  message: string,
  detail: unknown
): Promise<void> {
  const stamp = new Date().toISOString()
  const detailText = detail === undefined ? '' : ` :: ${inspect(detail, { depth: 3 })}`
  const line = `${stamp} [${level}] [${scope}] ${message}${detailText}\n`
  if (level === 'ERROR') console.error(line.trimEnd())
  else console.warn(line.trimEnd())
  try {
    const path = await getLogPath()
    try {
      const info = await stat(path)
      if (info.size > MAX_LOG_BYTES) await rename(path, `${path}.old`)
    } catch {
      // 日志文件尚不存在，无需轮转
    }
    await appendFile(path, line)
  } catch {
    // 日志落盘失败不影响主流程
  }
}

/** 记录降级/可恢复的异常路径 */
export function logWarn(scope: string, message: string, detail?: unknown): void {
  void write('WARN', scope, message, detail)
}

/** 记录需要关注的错误（不改变调用方的异常传播行为） */
export function logError(scope: string, message: string, detail?: unknown): void {
  void write('ERROR', scope, message, detail)
}
