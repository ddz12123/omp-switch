import AdmZip from 'adm-zip'
import { existsSync } from 'fs'
import { mkdir } from 'fs/promises'
import { join } from 'path'
import { parseDocument } from 'yaml'
import { getAppConfigPath } from './appConfig'
import { getAdapter } from './agents'
import { withConfigLock, writeTextFileSafe } from './lib/fileio'

/**
 * 配置备份：把 pi / OMP 的模型与角色配置、本应用配置（含官网映射、
 * Skills/Sessions 设置）打包为 zip；导入时逐文件校验语法并经 .bak 备份后恢复。
 */

const BACKUP_ENTRIES: Array<{ name: string; path: () => string }> = [
  { name: 'omp-models.yml', path: () => getAdapter('omp').providersPath },
  { name: 'omp-config.yml', path: () => getAdapter('omp').switchPath },
  { name: 'pi-models.json', path: () => getAdapter('pi').providersPath },
  { name: 'pi-settings.json', path: () => getAdapter('pi').switchPath },
  // OpenCode 供应商与默认模型同住一个文件（opencode.json/jsonc，路径动态解析），备份条目取其一即可
  { name: 'opencode-config.json', path: () => getAdapter('opencode').providersPath }
]

/** 收集当前存在的可导出配置文件（导出包内的固定文件名 → 磁盘路径） */
async function collectBackupEntries(): Promise<Map<string, string>> {
  const entries = new Map<string, string>()
  for (const entry of BACKUP_ENTRIES) {
    const path = entry.path()
    if (existsSync(path)) entries.set(entry.name, path)
  }
  const appConfigPath = await getAppConfigPath()
  if (existsSync(appConfigPath)) entries.set('omp-switch-config.json', appConfigPath)
  return entries
}

/** 校验备份包内文件语法，坏文件拒绝恢复 */
function assertContentSyntax(name: string, content: string): void {
  if (/\.ya?ml$/i.test(name)) {
    const doc = parseDocument(content)
    if (doc.errors.length > 0) {
      throw new Error(`${name} YAML 语法错误：${doc.errors[0].message}`)
    }
  } else if (/\.json$/i.test(name)) {
    JSON.parse(content)
  }
}

/** 导出配置备份到用户选择的 zip 路径 */
export async function exportConfigBackup(
  zipPath: string
): Promise<{ file: string; count: number }> {
  const entries = await collectBackupEntries()
  if (entries.size === 0) throw new Error('没有任何可导出的配置文件')
  await mkdir(join(zipPath, '..'), { recursive: true })
  const zip = new AdmZip()
  for (const path of entries.values()) zip.addLocalFile(path)
  zip.writeZip(zipPath)
  return { file: zipPath, count: entries.size }
}

/** 从备份 zip 恢复配置；写盘走写锁 + .bak 备份，恢复后建议重新初始化应用数据 */
export async function importConfigBackup(zipPath: string): Promise<{ restored: string[] }> {
  const zip = new AdmZip(zipPath)
  const restored: string[] = []

  await withConfigLock(async () => {
    // 可识别条目是固定清单（不按磁盘现状过滤）：
    // 新机器上文件不存在时也要能从备份恢复出来
    const knownNames = [...BACKUP_ENTRIES.map((entry) => entry.name), 'omp-switch-config.json']

    // 先全部读出并校验语法，任何一个坏文件都不落盘
    const contents = new Map<string, string>()
    for (const name of knownNames) {
      const entry = zip.getEntry(name)
      if (!entry) continue
      const content = entry.getData().toString('utf8')
      assertContentSyntax(name, content)
      contents.set(name, content)
    }
    if (contents.size === 0) throw new Error('压缩包中没有可识别的配置文件')

    const map = new Map<string, string>()
    for (const entry of BACKUP_ENTRIES) map.set(entry.name, entry.path())
    map.set('omp-switch-config.json', await getAppConfigPath())

    for (const [name, content] of contents) {
      const dest = map.get(name)
      if (!dest) continue
      // writeTextFileSafe 自带 .bak 备份：恢复前旧配置可手工找回
      await writeTextFileSafe(dest, content.endsWith('\n') ? content : `${content}\n`)
      restored.push(name)
    }
  })
  return { restored }
}
