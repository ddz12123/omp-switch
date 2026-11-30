import { lazy, Suspense, useEffect, useState } from 'react'
import { AlertCircle, LoaderCircle, MessagesSquare, Plug, Wrench, X } from 'lucide-react'
import { AGENT_IDS } from '@shared/types'
import { useApp, GLOBAL_PAGES, type PageId } from './stores/app'
import { Sidebar } from './components/Sidebar'
import { AgentIcon } from './components/AgentIcon'
import { cn } from './lib/utils'
import { Button } from './components/ui/button'
import { Toaster } from './components/ui/sonner'
import CloseConfirmDialog from './components/CloseConfirmDialog'
import appIcon from './assets/app-icon.png'

const ProvidersPage = lazy(() => import('./pages/ProvidersPage'))
const SwitchPage = lazy(() => import('./pages/SwitchPage'))
const ConfigPage = lazy(() => import('./pages/ConfigPage'))
const RulesPage = lazy(() => import('./pages/RulesPage'))
const PiPluginsPage = lazy(() => import('./pages/PiPluginsPage'))
const SkillsPage = lazy(() => import('./pages/SkillsPage'))
const McpPage = lazy(() => import('./pages/McpPage'))
const SessionsPage = lazy(() => import('./pages/SessionsPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))

/** 顶栏右侧共用页导航（点击进入对应全局页） */
const TOP_NAV: { id: PageId; label: string; icon: React.ComponentType<{ className?: string }> }[] =
  [
    { id: 'skills', label: 'Skills', icon: Wrench },
    { id: 'mcp', label: 'MCP', icon: Plug },
    { id: 'sessions', label: '会话', icon: MessagesSquare }
  ]

function PageFallback(): React.JSX.Element {
  return (
    <div
      className="text-muted-foreground flex h-full min-h-40 items-center justify-center gap-2 text-sm"
      role="status"
      aria-live="polite"
    >
      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      页面加载中…
    </div>
  )
}

export default function App(): React.JSX.Element {
  // 按字段订阅：避免后台刷新/更新状态等无关变化重渲染整个外壳
  const agent = useApp((state) => state.agent)
  const page = useApp((state) => state.page)
  const returnPage = useApp((state) => state.returnPage)
  const statuses = useApp((state) => state.statuses)
  const error = useApp((state) => state.error)
  const agentOrder = useApp((state) => state.agentOrder)
  const hiddenAgents = useApp((state) => state.hiddenAgents)
  const initialized = useApp((state) => state.initialized)
  const setAgent = useApp((state) => state.setAgent)
  const setPage = useApp((state) => state.setPage)
  const init = useApp((state) => state.init)
  const reload = useApp((state) => state.reload)
  const clearError = useApp((state) => state.clearError)
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false)

  useEffect(() => {
    void init()
    // 应用更新：事件推送落 store（首页角标 / 设置页关于共用）
    const unsubscribeUpdater = window.api.onUpdaterEvent((event) =>
      useApp.getState().setUpdaterEvent(event)
    )
    // 更新检查延后执行，避免启动瞬间与首屏数据加载抢主进程/网络资源；
    // 仅当尚未检查过时触发，避免与设置页「关于」的自动检查重复
    const updateTimer = window.setTimeout(() => {
      if (useApp.getState().updater.status === 'idle') useApp.getState().checkUpdate()
    }, 3000)
    // 托盘侧改了配置 → 当前 Agent 数据重新拉取
    const unsubscribe = window.api.onStateChanged((changedAgent) => {
      if (changedAgent === useApp.getState().agent) void useApp.getState().reload()
    })
    // 关闭按钮：按偏好直接执行，或弹二次确认
    const unsubscribeClose = window.api.onCloseRequested(() => {
      const behavior = useApp.getState().closeBehavior
      if (behavior === 'ask') {
        setCloseConfirmOpen(true)
      } else {
        window.api.closeAction(behavior)
      }
    })
    // 窗口重新聚焦时刷新，避免外部（CLI/手工编辑）改动后界面陈旧；
    // 800ms 内重复聚焦不重复读盘，避免频繁 Alt+Tab 触发整页重渲染
    let lastFocusReload = 0
    const onFocus = (): void => {
      const now = Date.now()
      if (now - lastFocusReload < 800) return
      lastFocusReload = now
      void useApp.getState().reload()
    }
    window.addEventListener('focus', onFocus)
    // Ctrl/Cmd + 1/2 快速切换 Pi / OMP（AGENT_IDS 顺序）
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      const index = ['1', '2'].indexOf(event.key)
      if (index < 0) return
      const target = AGENT_IDS[index]
      if (!target || !useApp.getState().initialized) return
      event.preventDefault()
      useApp.getState().setAgent(target)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(updateTimer)
      unsubscribeUpdater()
      unsubscribe()
      unsubscribeClose()
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('keydown', onKeyDown)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const currentStatus = statuses.find((s) => s.id === agent)
  const visibleAgents = agentOrder.filter((id) => !hiddenAgents.includes(id))
  const agentIndex = Math.max(0, visibleAgents.indexOf(agent))
  const isGlobal = GLOBAL_PAGES.includes(page)
  const goBack = (): void => setPage(returnPage)

  return (
    <div className="flex h-screen flex-col">
      {isGlobal ? (
        /* 全局页（Skills / MCP / 会话 / 设置）：隐藏侧边栏与 Agent 切换，页面自带返回按钮 */
        <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <div
            key={page}
            className="animate-in fade-in slide-in-from-bottom-2 flex h-full min-h-0 min-w-0 flex-col px-7 pt-6 duration-300 [animation-timing-function:var(--ease-fluid)]"
          >
            <Suspense fallback={<PageFallback />}>
              {page === 'skills' && <SkillsPage onBack={goBack} />}
              {page === 'mcp' && <McpPage onBack={goBack} />}
              {page === 'sessions' && <SessionsPage onBack={goBack} />}
              {page === 'settings' && <SettingsPage onBack={goBack} />}
            </Suspense>
          </div>
        </main>
      ) : (
        <>
          {/* 顶栏：标题 + Agent 切换 + 共用页导航 */}
          <header className="border-border/60 flex h-14 shrink-0 items-center gap-5 border-b px-5">
            <div className="flex shrink-0 items-center gap-2.5" aria-label="OMP Switch">
              <img
                src={appIcon}
                alt=""
                className="size-8 rounded-[10px] shadow-sm ring-1 ring-black/10 dark:ring-white/10"
                draggable={false}
              />
              <div className="flex flex-col justify-center leading-none">
                <div className="text-[13px] font-semibold tracking-[-0.02em]">
                  OMP <span className="text-primary">SWITCH</span>
                </div>
                <div className="text-muted-foreground mt-1 text-[8px] font-medium tracking-[0.2em] uppercase">
                  Agent control
                </div>
              </div>
            </div>
            {/* 分段控件：滑块滑动到目标位置，而不是两个背景瞬间交换。
                初始化完成前整块不可见：首帧的 agent 还是写死的 omp，
                渲染出来会先显示 omp 选中再跳到顺序第一个，看起来像切换了一下 */}
            <div
              className={cn('bg-muted relative flex rounded-lg p-1', !initialized && 'invisible')}
              aria-label="选择 Agent"
              {...(!initialized ? { 'aria-hidden': true } : {})}
            >
              <div
                className={cn(
                  'bg-card absolute inset-y-1 left-1 w-28 rounded-lg shadow-sm',
                  // 过渡只在初始化完成后启用，进一步兜底首帧不播滑动动画
                  initialized &&
                    'transition-transform duration-300 [transition-timing-function:var(--ease-fluid)]'
                )}
                style={{ transform: `translateX(${agentIndex * 7}rem)` }}
                aria-hidden="true"
              />
              {visibleAgents.map((id) => {
                const status = statuses.find((s) => s.id === id)
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={agent === id}
                    onClick={() => setAgent(id)}
                    className={cn(
                      'relative z-10 flex w-28 items-center justify-center gap-2 rounded-lg py-1.5 text-sm font-medium transition-colors duration-200',
                      agent === id
                        ? 'text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <AgentIcon agent={id} className="size-4.5" />
                    {status?.label ?? id}
                    {status && !status.installed && (
                      <span
                        className="size-1.5 rounded-full bg-amber-500/80"
                        title="未检测到配置"
                        aria-label="未检测到配置"
                      />
                    )}
                  </button>
                )
              })}
            </div>
            {/* 共用页导航（右侧）：点击进入全局全屏页 */}
            <nav className="ml-auto flex items-center gap-1" aria-label="全局功能">
              {TOP_NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPage(item.id)}
                  className="text-muted-foreground hover:text-foreground hover:bg-foreground/[0.04] flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors"
                >
                  <item.icon className="size-4" aria-hidden="true" />
                  {item.label}
                </button>
              ))}
            </nav>
          </header>

          <div className="flex min-h-0 flex-1">
            <Sidebar />

            {/* 滚动交给各页面内容区，让页面头部/工具栏保持固定 */}
            <main className="min-w-0 flex-1 overflow-hidden">
              {/* 页面切换：淡入 + 轻微上移，key 变化触发重新入场；初始化落定前不播动画，避免启动时重播 */}
              <div
                key={`${agent}/${page}`}
                className={cn(
                  'flex h-full min-h-0 flex-col px-7 pt-6',
                  initialized &&
                    'animate-in fade-in slide-in-from-bottom-2 duration-300 [animation-timing-function:var(--ease-fluid)]'
                )}
              >
                {/* Agent 未安装提示 */}
                {currentStatus && !currentStatus.installed && (
                  <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-500">
                    未检测到 {currentStatus.label} 的配置文件（{currentStatus.providersPath}）。
                    保存操作会自动创建文件；若已安装请确认路径。
                  </div>
                )}

                {/* 全局错误条 */}
                {error && (
                  <div
                    className="border-destructive/30 bg-destructive/10 text-destructive mb-4 flex items-start gap-2 rounded-lg border px-4 py-3 text-sm"
                    role="alert"
                  >
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1 break-all">{error}</div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2"
                      onClick={() => void reload()}
                    >
                      重试
                    </Button>
                    <button
                      type="button"
                      onClick={clearError}
                      className="opacity-60 hover:opacity-100"
                      aria-label="关闭错误提示"
                      title="关闭错误提示"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                )}

                {/* agent 分支的 5 个页面（providers/plugins/switch/config/rules）均为自管滚动
                    （头部固定、列表内部滚动），容器只负责裁切到可视高度 */}
                <div className="min-h-0 flex-1 overflow-hidden">
                  <Suspense fallback={<PageFallback />}>
                    {page === 'providers' && <ProvidersPage />}
                    {page === 'switch' && <SwitchPage />}
                    {page === 'config' && <ConfigPage />}
                    {page === 'rules' && <RulesPage />}
                    {page === 'plugins' && <PiPluginsPage />}
                  </Suspense>
                </div>
              </div>
            </main>
          </div>
        </>
      )}

      {closeConfirmOpen && <CloseConfirmDialog onClose={() => setCloseConfirmOpen(false)} />}
      <Toaster position="bottom-right" />
    </div>
  )
}
