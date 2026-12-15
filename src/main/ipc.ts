import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { mkdir, stat } from 'fs/promises'
import { existsSync } from 'fs'
import { dirname } from 'path'
import { parseDocument } from 'yaml'
import type {
  AgentId,
  AppConfig,
  ConfigFileKind,
  McpSaveRequest,
  ProviderMap,
  RuleFileInfo,
  SkillSyncMode,
  SwitchState
} from '../shared/types'
import type { FetchRemoteModelsPayload } from '../shared/api'
import {
  getAdapter,
  getAgentStatuses,
  getOmpProfile,
  listOmpProfiles,
  setOmpProfile
} from './agents'
import { fetchRemoteModels } from './remoteModels'
import { getCliVersions } from './cliVersion'
import {
  changeConfigDir,
  getAppConfigPath,
  inspectAppConfig,
  readAppConfig,
  resetInvalidAppConfig,
  restoreAppConfigBackup,
  writeAppConfig
} from './appConfig'
import { readTextFile, withConfigLock, writeTextFileSafe } from './lib/fileio'
import { getMainWindow } from './window'
import { assertTrustedIpcSender, isAllowedExternalUrl } from './lib/security'
import type { PiPluginEventSink } from './piPlugins'

type InvokeHandler = Parameters<typeof ipcMain.handle>[1]

function handle(channel: string, listener: InvokeHandler): void {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedIpcSender(event)
    return listener(event, ...args)
  })
}

function piPluginEventSink(event: IpcMainInvokeEvent): PiPluginEventSink {
  return (payload) => {
    if (!event.sender.isDestroyed()) event.sender.send('pi-plugins:operation', payload)
  }
}

/**
 * 页面级主进程模块按需加载：这些模块及其依赖（electron-updater、adm-zip、
 * cross-spawn、session worker 等）只在对应功能真正使用时才 require，
 * 避免全部压在启动关键路径上拖慢主窗口创建。
 */
const lazy = {
  skills: () => import('./skills'),
  mcp: () => import('./mcp'),
  sessions: () => import('./sessions'),
  piPlugins: () => import('./piPlugins'),
  configBackup: () => import('./configBackup'),
  updater: () => import('./updater')
}

async function revealPath(path: string): Promise<void> {
  const info = await stat(path)
  if (info.isDirectory()) {
    const error = await shell.openPath(path)
    if (error) throw new Error(`无法打开目录：${error}`)
  } else {
    shell.showItemInFolder(path)
  }
}
/** 根据类别取原始配置文件路径 */
function rawConfigPath(agentId: AgentId, kind: ConfigFileKind): string {
  const adapter = getAdapter(agentId)
  return kind === 'providers' ? adapter.providersPath : adapter.switchPath
}

/** 落盘前按扩展名做语法校验，坏文件直接拒绝写入 */
function assertSyntax(path: string, content: string): void {
  if (/\.ya?ml$/i.test(path)) {
    const doc = parseDocument(content)
    if (doc.errors.length > 0) {
      throw new Error(`YAML 语法错误：${doc.errors[0].message}`)
    }
  } else if (/\.json$/i.test(path)) {
    try {
      JSON.parse(content)
    } catch (error) {
      throw new Error(`JSON 语法错误：${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

/**
 * IPC 通道注册。所有写操作完成后刷新托盘菜单，保持勾选态同步。
 * handler 抛出的异常会以 rejected promise 形式传给渲染进程展示。
 */
export function registerIpc(refreshTray: () => void): void {
  handle('agents:status', () => getAgentStatuses())

  handle('providers:read', (_e, agentId: AgentId) => getAdapter(agentId).readProviders())

  handle('providers:write', async (_e, agentId: AgentId, map: ProviderMap) => {
    await getAdapter(agentId).writeProviders(map)
    refreshTray()
  })

  handle('switch:read', (_e, agentId: AgentId) => getAdapter(agentId).readSwitchState())

  handle('switch:write', async (_e, agentId: AgentId, state: SwitchState) => {
    await getAdapter(agentId).writeSwitchState(state)
    refreshTray()
  })

  handle('rules:list', async (_e, agentId: AgentId) => {
    const adapter = getAdapter(agentId)
    const files: RuleFileInfo[] = []
    for (const spec of adapter.ruleFiles) {
      const content = (await readTextFile(spec.path)) ?? ''
      files.push({ ...spec, exists: existsSync(spec.path), content })
    }
    return files
  })

  handle('rules:write', async (_e, agentId: AgentId, name: string, content: string) => {
    const adapter = getAdapter(agentId)
    const spec = adapter.ruleFiles.find((f) => f.name === name)
    if (!spec) throw new Error(`未知规则文件: ${name}`)
    await withConfigLock(() => writeTextFileSafe(spec.path, content))
    refreshTray()
  })

  handle('rules:show-in-folder', (_e, agentId: AgentId, name: string) => {
    const adapter = getAdapter(agentId)
    const spec = adapter.ruleFiles.find((f) => f.name === name)
    if (!spec) throw new Error(`未知规则文件: ${name}`)
    if (existsSync(spec.path)) shell.showItemInFolder(spec.path)
    else void shell.openPath(dirname(spec.path))
  })

  handle('config-fields:read', async (_e, agentId: AgentId) => {
    const adapter = getAdapter(agentId)
    return {
      path: adapter.switchPath,
      schema: adapter.configSchema,
      values: await adapter.readConfigValues()
    }
  })

  handle(
    'config-fields:write',
    async (_e, agentId: AgentId, updates: Record<string, unknown>, deletes: string[]) => {
      const adapter = getAdapter(agentId)
      // 只允许 schema 声明的字段：保证未知字段原样保留
      const knownKeys = new Set(adapter.configSchema.flatMap((g) => g.fields).map((f) => f.key))
      for (const key of [...Object.keys(updates ?? {}), ...(deletes ?? [])]) {
        if (!knownKeys.has(key)) throw new Error(`未知配置项: ${key}`)
      }
      await adapter.writeConfigValues(updates ?? {}, deletes ?? [])
      refreshTray()
    }
  )

  handle('config-fields:pick-file', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options: Electron.OpenDialogOptions = {
      title: '选择文件',
      properties: ['openFile']
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  handle('models:fetch-remote', (_e, payload: FetchRemoteModelsPayload) =>
    fetchRemoteModels(payload)
  )

  handle('cli:versions', (_e, force?: boolean) => getCliVersions(force === true))

  /** 本机存在的 omp 命名 profile 列表 */
  handle('omp-profiles:list', () => listOmpProfiles())

  /**
   * 切换 omp profile：先落应用配置再切适配器；落盘失败则回滚内存态，
   * 保证「设置页显示的那个 profile」始终就是实际在读写的目录。
   */
  handle('omp-profiles:set', async (_e, profile: unknown) => {
    if (typeof profile !== 'string') throw new Error('profile 必须是字符串')
    const name = profile.trim()
    const previous = getOmpProfile()
    if (name !== previous) setOmpProfile(name)
    try {
      // 读改写整体串行，避免与渲染层的偏好合并写互相覆盖
      await withConfigLock(async () => {
        const current = await inspectAppConfig()
        if (current.status === 'invalid') {
          throw new Error('应用配置已损坏，请先到设置页恢复或重置后再切换 profile')
        }
        await writeAppConfig({ ...current.config, ompProfile: name })
      })
    } catch (error) {
      setOmpProfile(previous)
      throw error
    }
    refreshTray()
    getMainWindow()?.webContents.send('state-changed', 'omp')
  })

  handle('config:show-in-folder', async (_e, agentId: AgentId, kind: ConfigFileKind) => {
    const path = rawConfigPath(agentId, kind)
    await mkdir(dirname(path), { recursive: true })
    if (existsSync(path)) shell.showItemInFolder(path)
    else await shell.openPath(dirname(path))
  })

  handle('config:read-raw', async (_e, agentId: AgentId, kind: ConfigFileKind) => {
    const path = rawConfigPath(agentId, kind)
    return { path, content: (await readTextFile(path)) ?? '' }
  })

  handle(
    'config:write-raw',
    async (_e, agentId: AgentId, kind: ConfigFileKind, content: string) => {
      const path = rawConfigPath(agentId, kind)
      assertSyntax(path, content)
      await withConfigLock(() => writeTextFileSafe(path, content))
      refreshTray()
    }
  )

  handle('shell:open-external', (_e, url: string) => {
    // 只放行 http/https，防止渲染层传入任意协议
    if (!isAllowedExternalUrl(url)) throw new Error(`拒绝打开不安全的外部链接: ${url}`)
    return shell.openExternal(url)
  })

  handle('app-config:read', () => inspectAppConfig())

  /**
   * 渲染层偏好合并写：只接受渲染层拥有的键，与磁盘最新内容在写锁内浅合并后落盘。
   * ompProfile 等主进程管理的键永远不会被渲染层快照覆盖（避免切 profile 后被回滚）。
   */
  handle('app-config:merge', async (_e, patch: unknown) => {
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
      throw new Error('配置合并参数必须是对象')
    }
    const allowed = new Set(['theme', 'closeBehavior', 'websites', 'agents', 'skills', 'sessions'])
    const merged = patch as Record<string, unknown>
    for (const key of Object.keys(merged)) {
      if (!allowed.has(key)) throw new Error(`不允许渲染层写入的配置键: ${key}`)
    }
    await withConfigLock(async () => {
      const fresh = await readAppConfig()
      await writeAppConfig({ ...fresh, ...(merged as Partial<AppConfig>) })
    })
  })
  handle('app-config:restore-backup', () => restoreAppConfigBackup())
  handle('app-config:reset-invalid', () => resetInvalidAppConfig())

  handle('app-config:show-in-folder', async () => {
    shell.showItemInFolder(await getAppConfigPath())
  })

  /** 导出配置备份（各 Agent 模型与默认模型配置 + 应用配置打包为 zip），取消返回 null */
  handle('config:export', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: '保存配置备份',
      defaultPath: `omp-switch-backup-${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [{ name: 'ZIP', extensions: ['zip'] }]
    }
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    const { exportConfigBackup } = await lazy.configBackup()
    return exportConfigBackup(result.filePath)
  })

  /** 从备份 zip 恢复配置（写盘前 .bak 备份），取消返回 null */
  handle('config:import', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: '选择配置备份文件',
      properties: ['openFile'] as 'openFile'[],
      filters: [{ name: 'ZIP', extensions: ['zip'] }]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    const { importConfigBackup } = await lazy.configBackup()
    return importConfigBackup(result.filePaths[0])
  })

  /** 弹目录选择框并迁移配置，取消时返回 null，成功返回新的 config.json 路径 */
  handle('app-config:change-dir', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: '选择配置文件存储目录',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return changeConfigDir(result.filePaths[0])
  })

  handle('pi-plugins:list', async (_e, checkUpdates?: boolean) => {
    const { listPiPlugins } = await lazy.piPlugins()
    return listPiPlugins(checkUpdates === true)
  })

  handle('pi-plugins:search', async (_e, query: string) => {
    const { searchPiPlugins } = await lazy.piPlugins()
    return searchPiPlugins(query)
  })

  handle('pi-plugins:install', async (e, source: string) => {
    const { installPiPlugin } = await lazy.piPlugins()
    return installPiPlugin(source, piPluginEventSink(e))
  })

  handle('pi-plugins:update', async (e, source: string) => {
    const { updatePiPlugin } = await lazy.piPlugins()
    return updatePiPlugin(source, piPluginEventSink(e))
  })

  handle('pi-plugins:update-all', async (e) => {
    const { updateAllPiPlugins } = await lazy.piPlugins()
    return updateAllPiPlugins(piPluginEventSink(e))
  })

  handle('pi-plugins:remove', async (e, source: string) => {
    const { removePiPlugin } = await lazy.piPlugins()
    return removePiPlugin(source, piPluginEventSink(e))
  })

  handle('pi-plugins:set-enabled', async (e, source: string, enabled: boolean) => {
    if (typeof enabled !== 'boolean') throw new Error('enabled 必须是布尔值')
    const { setPiPluginEnabled } = await lazy.piPlugins()
    return setPiPluginEnabled(source, enabled, piPluginEventSink(e))
  })

  handle('pi-plugins:pick-path', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: '选择本地 Pi Package 或扩展文件',
      properties: ['openFile', 'openDirectory'] as ('openFile' | 'openDirectory')[]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  handle('pi-plugins:show-in-folder', async (_e, source: string) => {
    const { getPiPluginPath } = await lazy.piPlugins()
    await revealPath(await getPiPluginPath(source))
  })

  handle('pi-plugins:show-local-in-folder', async (_e, path: string) => {
    const { getPiLocalExtensionPath } = await lazy.piPlugins()
    await revealPath(await getPiLocalExtensionPath(path))
  })

  handle('pi-plugins:show-config', async () => {
    const path = getAdapter('pi').switchPath
    await mkdir(dirname(path), { recursive: true })
    if (existsSync(path)) shell.showItemInFolder(path)
    else await shell.openPath(dirname(path))
  })

  handle('skills:dir', async () => {
    const { getSkillsDir } = await lazy.skills()
    return getSkillsDir()
  })

  handle('skills:list', async () => {
    const { listSkills } = await lazy.skills()
    return listSkills()
  })

  handle('skills:sync', async (_e, dir: string, agentId: AgentId, enabled: boolean) => {
    const { setSkillSync } = await lazy.skills()
    return setSkillSync(dir, agentId, enabled)
  })

  handle('skills:delete', async (_e, dir: string) => {
    const { deleteSkill } = await lazy.skills()
    return deleteSkill(dir)
  })

  handle('skills:repo-skills', async (_e, input: string, branch?: string) => {
    const { fetchRepoSkills } = await lazy.skills()
    return fetchRepoSkills(input, branch)
  })

  handle('skills:install', async (_e, repo: string, branch: string, paths: string[]) => {
    const { installSkills } = await lazy.skills()
    return installSkills(repo, branch, paths)
  })

  handle('skills:check-updates', async () => {
    const { checkSkillUpdates } = await lazy.skills()
    return checkSkillUpdates()
  })

  handle('skills:update', async (_e, dir: string) => {
    const { updateSkill } = await lazy.skills()
    return updateSkill(dir)
  })

  handle('skills:search-sh', async (_e, query: string) => {
    const { searchSkillsSh } = await lazy.skills()
    return searchSkillsSh(query)
  })

  handle('skills:resync', async (_e, mode: SkillSyncMode) => {
    const { resyncSkills } = await lazy.skills()
    return resyncSkills(mode)
  })

  handle('skills:show-in-folder', async () => {
    const { getSkillsDir } = await lazy.skills()
    const dir = await getSkillsDir()
    await mkdir(dir, { recursive: true })
    await shell.openPath(dir)
  })

  /** 弹目录选择框迁移技能存储位置，取消返回 null；成功后主进程直接把新目录写入 config */
  handle('skills:change-dir', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: '选择技能存储目录',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    const { migrateSkillsDir } = await lazy.skills()
    const dir = await migrateSkillsDir(result.filePaths[0])
    // 迁移完成后同步链接已指向新目录，配置写入必须在同一流程内完成，
    // 失败要向上抛（渲染层提示），避免「磁盘已迁移、config 仍指旧目录」的永久不一致
    await withConfigLock(async () => {
      const fresh = await readAppConfig()
      await writeAppConfig({ ...fresh, skills: { ...fresh.skills, dir } })
    })
    return dir
  })

  handle('mcp:list', async () => {
    const { listMcpServers } = await lazy.mcp()
    return listMcpServers()
  })

  handle('mcp:store-path', async () => {
    const { getMcpStorePath } = await lazy.mcp()
    return getMcpStorePath()
  })

  /** 在资源管理器中显示中央库文件；文件尚不存在则打开其所在目录 */
  handle('mcp:show-in-folder', async () => {
    const { getMcpStorePath } = await lazy.mcp()
    const path = await getMcpStorePath()
    await mkdir(dirname(path), { recursive: true })
    if (existsSync(path)) shell.showItemInFolder(path)
    else await shell.openPath(dirname(path))
  })

  handle('mcp:save', async (_e, request: McpSaveRequest) => {
    const { saveMcpServer } = await lazy.mcp()
    return saveMcpServer(request)
  })

  handle('mcp:delete', async (_e, name: string) => {
    const { deleteMcpServer } = await lazy.mcp()
    return deleteMcpServer(name)
  })

  handle('mcp:toggle', async (_e, name: string, agentId: AgentId, enabled: boolean) => {
    const { toggleMcpServer } = await lazy.mcp()
    return toggleMcpServer(name, agentId, enabled)
  })

  handle('sessions:roots', async () => {
    const { resolveSessionRoots } = await lazy.sessions()
    return resolveSessionRoots()
  })

  handle('sessions:list', async () => {
    const { listSessions } = await lazy.sessions()
    return listSessions()
  })

  handle('sessions:read-raw', async (_e, filePath: string) => {
    const { readSessionRaw } = await lazy.sessions()
    return readSessionRaw(filePath)
  })

  /** 按需加载结构化全文（只有选中会话时才读整文件） */
  handle('sessions:transcript', async (_e, filePath: string) => {
    const { loadTranscript } = await lazy.sessions()
    return loadTranscript(filePath)
  })

  handle('sessions:delete', async (_e, filePaths: string[]) => {
    const { deleteSessions } = await lazy.sessions()
    return deleteSessions(filePaths)
  })

  /** 在资源管理器中定位会话文件（路径经安全校验，须落在某个会话根内） */
  handle('sessions:show-in-folder', async (_e, filePath: string) => {
    const { resolveSafeSessionPath } = await lazy.sessions()
    shell.showItemInFolder(await resolveSafeSessionPath(filePath))
  })

  /** Open the cwd read from the validated session file; never trust a renderer-provided cwd. */
  handle('sessions:open-working-directory', async (_e, filePath: string) => {
    const { resolveSessionWorkingDirectory } = await lazy.sessions()
    const error = await shell.openPath(await resolveSessionWorkingDirectory(filePath))
    if (error) throw new Error(`Failed to open session working directory: ${error}`)
  })

  /** 弹目录选择框添加自定义会话目录，取消返回 null；新路径由渲染层写回 config */
  handle('sessions:add-dir', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: '选择会话目录',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  // ── 应用自更新 ──────────────────────────────────────────────
  handle('app:version', () => app.getVersion())
  handle('updater:check', async () => {
    const { checkForUpdates } = await lazy.updater()
    return checkForUpdates()
  })
  handle('updater:download', async () => {
    const { downloadUpdate } = await lazy.updater()
    return downloadUpdate()
  })
  handle('updater:quit-install', async () => {
    const { quitAndInstall } = await lazy.updater()
    return quitAndInstall()
  })
}
