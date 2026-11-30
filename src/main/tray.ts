import {
  app,
  Menu,
  Notification,
  Tray,
  nativeImage,
  type MenuItemConstructorOptions
} from 'electron'
import type { AgentId } from '../shared/types'
import { modelKey } from '../shared/modelRef'
import { withConfigLock } from './lib/fileio'
import { logError } from './lib/logger'
import { getAdapter, listAdapters } from './agents'

interface TraySetupOptions {
  iconPath: string
  showWindow: () => void
  /** 托盘改配置后通知渲染进程重新拉取 */
  onStateChanged: (agentId: AgentId) => void
}

let tray: Tray | null = null
/** 托盘菜单重建防抖：连续保存配置时合并为一次读盘 + 菜单构建 */
let refreshTimer: ReturnType<typeof setTimeout> | null = null

export function setupTray(options: TraySetupOptions): { refreshTray: () => void } {
  const icon = nativeImage.createFromPath(options.iconPath)
  tray = new Tray(icon.resize({ width: 16, height: 16 }))
  tray.setToolTip('OMP Switch')
  tray.on('click', options.showWindow)

  const refreshTray = (): void => {
    // 保存配置会连续触发多次刷新：150ms 内的重复调用合并，避免反复读盘/解析 YAML
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      refreshTimer = null
      void buildMenu(options).then((menu) => tray?.setContextMenu(menu))
    }, 150)
  }
  // 首次菜单由调用方在窗口创建后再触发（见 main/index.ts），避免启动抢主线程
  return { refreshTray }
}

async function buildMenu(options: TraySetupOptions): Promise<Menu> {
  const items: MenuItemConstructorOptions[] = []

  for (const adapter of listAdapters()) {
    if (!adapter.detect()) continue
    items.push(await buildAgentSubmenu(adapter.id, adapter.label, options))
  }

  items.push(
    { type: 'separator' },
    { label: '打开主窗口', click: options.showWindow },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() }
  )
  return Menu.buildFromTemplate(items)
}

/** 某个 Agent 的「模型切换」子菜单：每个角色一级子菜单，角色内按供应商分组二级子菜单 */
async function buildAgentSubmenu(
  agentId: AgentId,
  label: string,
  options: TraySetupOptions
): Promise<MenuItemConstructorOptions> {
  const adapter = getAdapter(agentId)
  try {
    const [providers, state] = await Promise.all([
      adapter.readProviders(),
      adapter.readSwitchState()
    ])
    // 角色排序与主界面一致：default 最前，其余按名称
    const roleEntries = Object.entries(state.roles).sort(([a], [b]) =>
      a === 'default' ? -1 : b === 'default' ? 1 : a.localeCompare(b)
    )

    const roleMenus: MenuItemConstructorOptions[] = roleEntries.map(([role, assignment]) => {
      const currentKey = assignment ? modelKey(assignment) : ''
      const providerMenus: MenuItemConstructorOptions[] = Object.entries(providers).map(
        ([providerName, provider]) => {
          const modelItems: MenuItemConstructorOptions[] = (provider.models ?? []).map((model) => ({
            label: model.id,
            type: 'radio' as const,
            checked: `${providerName}/${model.id}` === currentKey,
            click: (): void => void switchRole(agentId, role, providerName, model.id, options)
          }))
          return {
            label: providerName,
            submenu:
              modelItems.length > 0
                ? modelItems
                : [{ label: '（无可用模型）', enabled: false } as MenuItemConstructorOptions]
          }
        }
      )
      if (providerMenus.length === 0) {
        providerMenus.push({ label: '（无可用模型）', enabled: false })
      }
      return {
        label: role === 'default' ? 'default · 默认模型' : role,
        submenu: providerMenus
      }
    })

    return {
      label: `${label} 模型切换`,
      submenu:
        roleMenus.length > 0
          ? roleMenus
          : [{ label: '（未配置角色）', enabled: false } as MenuItemConstructorOptions]
    }
  } catch (error) {
    return {
      label: `${label}（配置读取失败）`,
      enabled: false,
      toolTip: error instanceof Error ? error.message : String(error)
    }
  }
}

/** 托盘切换任意角色的模型：保留该角色原有 effort/thinkingLevel，只换 provider/model */
async function switchRole(
  agentId: AgentId,
  role: string,
  provider: string,
  model: string,
  options: TraySetupOptions
): Promise<void> {
  const adapter = getAdapter(agentId)
  try {
    // 读改写整体串行：托盘连点或与渲染层保存并发时不会互相覆盖
    const effort = await withConfigLock(async () => {
      const state = await adapter.readSwitchState()
      const previous = state.roles[role]?.effort
      state.roles[role] = { provider, model, effort: previous }
      await adapter.writeSwitchState(state)
      options.onStateChanged(agentId)
      return previous
    })
    new Notification({
      title: `${adapter.label} 已切换`,
      body: `${role} → ${provider}/${model}${effort ? `:${effort}` : ''}`
    }).show()
  } catch (error) {
    // 托盘只有一行失败通知，写日志留排查线索（并发写、YAML 解析失败等）
    logError('tray', `托盘切换失败: ${role} → ${provider}/${model}`, error)
    new Notification({
      title: `${adapter.label} 切换失败`,
      body: error instanceof Error ? error.message : String(error)
    }).show()
  } finally {
    // 无论成败都按磁盘真实状态重建勾选
    void buildMenu(options).then((menu) => tray?.setContextMenu(menu))
  }
}
