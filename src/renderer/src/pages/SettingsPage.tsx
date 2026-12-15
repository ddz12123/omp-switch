import {
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent
} from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  FolderPen,
  Github,
  GripVertical,
  Info,
  Loader2,
  MessagesSquare,
  Monitor,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Wrench
} from 'lucide-react'
import { toast } from 'sonner'
import { GlassTabs } from '@renderer/components/liquid-glass/glass-tabs'
import { TactilePushButton } from '@renderer/components/leibox/tactile-push-button/TactilePushButton'
import type {
  AgentId,
  CliVersionInfo,
  OmpProfileInfo,
  SessionRootInfo,
  SkillSyncMode,
  UpdaterEvent
} from '@shared/types'
import type { Theme } from '../lib/theme'
import type { CloseBehavior } from '../lib/closeBehavior'
import { errorMessage, useApp } from '../stores/app'
import { cn } from '../lib/utils'
import { AgentIcon } from '../components/AgentIcon'
import ConfirmDialog from '../components/ConfirmDialog'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Label } from '../components/ui/label'
import { Switch } from '../components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../components/ui/dialog'
import appIcon from '../assets/app-icon.png'

/** 开源仓库地址（关于卡片的 GitHub / 更新日志入口） */
const REPO_URL = 'https://github.com/ddz12123/omp-switch'
const RELEASES_URL = `${REPO_URL}/releases`

const THEME_OPTIONS: {
  value: Theme
  label: string
  icon: React.ComponentType<{ className?: string }>
}[] = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: Monitor }
]

const CLOSE_OPTIONS: { value: CloseBehavior; label: string }[] = [
  { value: 'ask', label: '每次询问' },
  { value: 'minimize', label: '最小化到托盘' },
  { value: 'quit', label: '直接退出' }
]

const SYNC_OPTIONS: { value: SkillSyncMode; label: string; hint: string }[] = [
  { value: 'symlink', label: '软链接', hint: '推荐：不占空间，技能更新实时生效' },
  { value: 'copy', label: '文件复制', hint: '独立副本，兼容性最好' }
]

/** 设置页顶部分区标签（本地环境检查归在「关于」内，与 cc-switch 一致） */
type SettingsTab = 'general' | 'skills' | 'mcp' | 'sessions' | 'about'

const SETTINGS_TABS: {
  value: SettingsTab
  label: string
  icon: React.ComponentType<{ className?: string }>
}[] = [
  { value: 'general', label: '通用', icon: SlidersHorizontal },
  { value: 'skills', label: 'Skills', icon: Wrench },
  { value: 'mcp', label: 'MCP', icon: Plug },
  { value: 'sessions', label: '会话', icon: MessagesSquare },
  { value: 'about', label: '关于', icon: Info }
]

/** 单个 CLI 的环境状态（卡片右上角图标 + 底部状态文案） */
type CliState = 'loading' | 'missing' | 'update' | 'ready' | 'unknown'

function cliState(cli: CliVersionInfo, loading: boolean): CliState {
  if (loading) return 'loading'
  if (!cli.installed) return 'missing'
  if (cli.hasUpdate) return 'update'
  if (cli.latest) return 'ready'
  return 'unknown'
}

const CLI_STATE_TEXT: Record<CliState, string> = {
  loading: '检测中…',
  missing: '未安装',
  update: '可升级',
  ready: '已就绪',
  unknown: '无法获取最新版'
}

/** 会话根目录来源徽章文案 */
function sessionRootBadge(root: SessionRootInfo): string {
  switch (root.kind) {
    case 'omp-default':
      return 'OMP · 默认'
    case 'pi-default':
      return 'Pi · 默认'
    case 'env-agent-dir':
      return 'env · AGENT_DIR'
    case 'env-session-dir':
      return 'env · SESSION_DIR'
    case 'config-session-dir':
      return '配置 · sessionDir'
    default:
      return '手动'
  }
}

/** 自更新提示条的语气 */
type BannerTone = 'info' | 'error' | 'muted'

const BANNER_TONE: Record<BannerTone, string> = {
  info: 'border-blue-500/25 bg-blue-500/10 text-blue-600 dark:text-blue-400',
  error: 'border-destructive/30 bg-destructive/10 text-destructive',
  muted: 'border-border bg-muted/40 text-muted-foreground'
}

/** 根据更新状态生成提示条内容；idle 时不显示提示条 */
function updaterBanner(event: UpdaterEvent): { tone: BannerTone; text: string } | null {
  switch (event.status) {
    case 'checking':
      return { tone: 'muted', text: '正在检查更新…' }
    case 'available':
      return { tone: 'info', text: `检测到新版本 v${event.version}` }
    case 'not-available':
      return { tone: 'muted', text: '已是最新版本' }
    case 'downloading':
      return { tone: 'info', text: `正在下载更新 ${event.percent ?? 0}%` }
    case 'downloaded':
      // 明确告知 autoInstallOnAppQuit 行为：不点「重启并安装」，退出应用时也会自动安装
      return {
        tone: 'info',
        text: `新版本 v${event.version} 已下载完成，退出应用时将自动安装；也可立即重启安装`
      }
    case 'dev':
      return { tone: 'muted', text: '当前为开发版本，暂不检查更新' }
    case 'error':
      return { tone: 'error', text: `检查失败：${event.message ?? '未知错误'}` }
    default:
      return null
  }
}

export default function SettingsPage({ onBack }: { onBack?: () => void }): React.JSX.Element {
  // 按字段订阅：避免供应商/加载状态等无关变化重渲染整个设置页
  const theme = useApp((state) => state.theme)
  const setTheme = useApp((state) => state.setTheme)
  const closeBehavior = useApp((state) => state.closeBehavior)
  const setCloseBehavior = useApp((state) => state.setCloseBehavior)
  const statuses = useApp((state) => state.statuses)
  const agentOrder = useApp((state) => state.agentOrder)
  const hiddenAgents = useApp((state) => state.hiddenAgents)
  const setAgentOrder = useApp((state) => state.setAgentOrder)
  const setAgentHidden = useApp((state) => state.setAgentHidden)
  const appConfigPath = useApp((state) => state.appConfigPath)
  const appConfigIssue = useApp((state) => state.appConfigIssue)
  const changeAppConfigDir = useApp((state) => state.changeAppConfigDir)
  const restoreAppConfigBackup = useApp((state) => state.restoreAppConfigBackup)
  const resetInvalidAppConfig = useApp((state) => state.resetInvalidAppConfig)
  const skillsDir = useApp((state) => state.skillsDir)
  const skillsSyncMode = useApp((state) => state.skillsSyncMode)
  const setSkillsSyncMode = useApp((state) => state.setSkillsSyncMode)
  const changeSkillsDir = useApp((state) => state.changeSkillsDir)
  const addSessionCustomDir = useApp((state) => state.addSessionCustomDir)
  const removeSessionCustomDir = useApp((state) => state.removeSessionCustomDir)
  const updater = useApp((state) => state.updater)
  const checkUpdate = useApp((state) => state.checkUpdate)
  const downloadUpdate = useApp((state) => state.downloadUpdate)
  const installUpdate = useApp((state) => state.installUpdate)
  const reload = useApp((state) => state.reload)

  const [resetConfigOpen, setResetConfigOpen] = useState(false)

  // MCP 中央库路径异步获取（仅设置页展示）
  const [mcpStorePath, setMcpStorePath] = useState('')
  useEffect(() => {
    void window.api
      .mcpStorePath()
      .then(setMcpStorePath)
      .catch(() => setMcpStorePath(''))
  }, [])

  // 会话根目录列表（默认 home + env + 手动），随手动目录增删刷新
  const [sessionRoots, setSessionRoots] = useState<SessionRootInfo[]>([])
  const loadSessionRoots = useCallback(
    (): Promise<void> =>
      window.api
        .sessionRoots()
        .then(setSessionRoots)
        .catch(() => setSessionRoots([])),
    []
  )
  useEffect(() => {
    void loadSessionRoots()
  }, [loadSessionRoots])

  const handleAddSessionDir = async (): Promise<void> => {
    await addSessionCustomDir()
    await loadSessionRoots()
  }
  const handleRemoveSessionDir = async (path: string): Promise<void> => {
    await removeSessionCustomDir(path)
    await loadSessionRoots()
  }

  // 应用版本号一次性获取；自更新状态与首页角标共用 store（主进程事件推送，双端同步）
  const [appVersion, setAppVersion] = useState('')
  useEffect(() => {
    void window.api
      .appVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion(''))
  }, [])

  const updateBusy = updater.status === 'checking' || updater.status === 'downloading'
  const updateBanner = updaterBanner(updater)

  // omp 命名 profile：只在真的有 profile 时展示（默认 profile 不需要选）
  const [ompProfiles, setOmpProfiles] = useState<OmpProfileInfo[]>([])
  /** null = 跟随主进程状态；手动切换后先本地覆盖，避免等下一次 statuses 刷新 */
  const [ompProfileOverride, setOmpProfileOverride] = useState<string | null>(null)
  const ompProfile = ompProfileOverride ?? statuses.find((s) => s.id === 'omp')?.profile ?? ''
  const [ompProfileBusy, setOmpProfileBusy] = useState(false)
  const loadOmpProfiles = useCallback((): Promise<void> => {
    return window.api
      .listOmpProfiles()
      .then(setOmpProfiles)
      .catch(() => setOmpProfiles([]))
  }, [])
  useEffect(() => {
    void loadOmpProfiles()
  }, [loadOmpProfiles])

  /** 待确认切换的目标 profile：下拉先确认再执行，防止误触整包切换数据目录 */
  const [pendingProfile, setPendingProfile] = useState<string | null>(null)
  const [backupBusy, setBackupBusy] = useState(false)

  const handleExportBackup = async (): Promise<void> => {
    setBackupBusy(true)
    try {
      const result = await window.api.exportConfigBackup()
      if (result) toast.success(`已导出 ${result.count} 个配置文件：${result.file}`)
    } catch (error) {
      toast.error(`导出失败：${errorMessage(error)}`)
    } finally {
      setBackupBusy(false)
    }
  }

  const handleImportBackup = async (): Promise<void> => {
    setBackupBusy(true)
    try {
      const result = await window.api.importConfigBackup()
      if (!result) return
      toast.success(`已恢复：${result.restored.join('、')}`)
      // 导入覆盖了 CLI 配置与应用配置，整体重新初始化（含 profile 恢复与数据重载）
      await useApp.getState().init()
    } catch (error) {
      toast.error(`导入失败：${errorMessage(error)}`)
    } finally {
      setBackupBusy(false)
    }
  }

  const handleOmpProfileChange = async (value: string): Promise<void> => {
    setOmpProfileBusy(true)
    try {
      await window.api.setOmpProfile(value)
      setOmpProfileOverride(value)
      toast.success(value === '' ? '已切回默认 profile' : `已切换到 profile：${value}`)
      // 配置目录变了，重新拉取当前 Agent 的供应商/角色等数据
      await reload()
      await loadOmpProfiles()
      await loadSessionRoots()
    } catch (error) {
      toast.error(`切换 profile 失败：${errorMessage(error)}`)
    } finally {
      setOmpProfileBusy(false)
    }
  }

  // 拖拽排序（Pointer Events 自绘，替代 HTML5 原生拖拽的跟手差/跳变）：
  // - 手柄 pointerdown 后 setPointerCapture 全程跟踪，拖动行 1:1 跟随指针（尊重抓点偏移），微缩放+阴影抬起；
  // - 其余行按目标槽位以 transform 补位（FLIP），200ms ease-fluid 过渡，移动可中断；
  // - 松手按近 100ms 指针速度投影落点选槽位，行从当前呈现位置动画归位后再提交顺序；
  // - 4px 阈值防误触；手柄同时是可聚焦按钮，方向键可直接排序（无障碍替代路径）。
  const [dragId, setDragId] = useState<AgentId | null>(null)
  const [dragDelta, setDragDelta] = useState(0)
  const [dragTarget, setDragTarget] = useState(0)
  const [dragStep, setDragStep] = useState(0)
  const [settling, setSettling] = useState<{ id: AgentId; from: number; animate: boolean } | null>(
    null
  )
  const dragRef = useRef<{
    id: AgentId
    startY: number
    sourceIndex: number
    rowTop: number
    rowHeight: number
    firstCenter: number
    step: number
    active: boolean
    samples: Array<{ t: number; y: number }>
  } | null>(null)
  const rowRefs = useRef(new Map<AgentId, HTMLDivElement>())
  const prefersReducedMotion = useMemo(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    []
  )
  const dragTransition = prefersReducedMotion ? 'none' : 'transform 200ms var(--ease-fluid)'
  const visibleCount = agentOrder.filter((id) => !hiddenAgents.includes(id)).length

  /** 按当前拖拽/归位状态算一行样式：拖动行跟随指针，归位行播放入场过渡，其余行按落点补位 */
  const rowDragStyle = (id: AgentId, index: number): CSSProperties => {
    if (settling?.id === id) {
      return {
        transform: `translateY(${settling.from}px)`,
        transition: settling.animate ? dragTransition : 'none',
        zIndex: 20
      }
    }
    if (!dragId) return {}
    if (id === dragId) {
      return {
        transform: `translateY(${dragDelta}px)${prefersReducedMotion ? '' : ' scale(1.02)'}`,
        zIndex: 30
      }
    }
    const sourceIndex = agentOrder.indexOf(dragId)
    let shift = 0
    if (dragTarget > sourceIndex && index > sourceIndex && index <= dragTarget) shift = -dragStep
    else if (dragTarget < sourceIndex && index < sourceIndex && index >= dragTarget)
      shift = dragStep
    return { transform: shift ? `translateY(${shift}px)` : undefined, transition: dragTransition }
  }

  const handleDragPointerDown = (id: AgentId, e: PointerEvent<HTMLButtonElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const rects = agentOrder
      .map((a) => rowRefs.current.get(a)?.getBoundingClientRect())
      .filter((r): r is DOMRect => !!r)
    if (rects.length === 0) return
    const sourceIndex = agentOrder.indexOf(id)
    const step = rects.length > 1 ? rects[1].top - rects[0].top : rects[0].height
    dragRef.current = {
      id,
      startY: e.clientY,
      sourceIndex,
      rowTop: rects[sourceIndex].top,
      rowHeight: rects[sourceIndex].height,
      firstCenter: rects[0].top + rects[0].height / 2,
      step,
      active: false,
      samples: [{ t: e.timeStamp, y: e.clientY }]
    }
    setDragStep(step)
    setDragTarget(sourceIndex)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // 指针已释放时忽略，move/up 仍可能在元素上继续触发
    }
  }

  const handleDragPointerMove = (id: AgentId, e: PointerEvent<HTMLButtonElement>): void => {
    const d = dragRef.current
    if (!d || d.id !== id) return
    if (!d.active) {
      if (Math.abs(e.clientY - d.startY) < 4) return
      d.active = true
      setDragId(id)
    }
    const now = e.timeStamp
    d.samples.push({ t: now, y: e.clientY })
    while (d.samples.length > 2 && now - d.samples[0].t > 160) d.samples.shift()
    const delta = e.clientY - d.startY
    setDragDelta(delta)
    const center = d.rowTop + delta + d.rowHeight / 2
    const target = Math.min(
      agentOrder.length - 1,
      Math.max(0, Math.round((center - d.firstCenter) / d.step))
    )
    setDragTarget(target)
  }

  /** 松手/取消：按速度投影（约 160ms 前瞻）选落点槽位；cancel 时回到源槽位 */
  const finishDrag = (commit: boolean, endTime: number): void => {
    const d = dragRef.current
    dragRef.current = null
    if (!d || !d.active) {
      setDragId(null)
      setDragDelta(0)
      return
    }
    const now = endTime
    const recent = d.samples.filter((s) => now - s.t <= 120)
    const first = recent[0] ?? d.samples[0]
    const last = d.samples[d.samples.length - 1]
    const velocity =
      last && first && last.t > first.t ? ((last.y - first.y) / (last.t - first.t)) * 1000 : 0
    const projectedCenter = d.rowTop + dragDelta + d.rowHeight / 2 + (commit ? velocity * 0.16 : 0)
    const target = commit
      ? Math.min(
          agentOrder.length - 1,
          Math.max(0, Math.round((projectedCenter - d.firstCenter) / d.step))
        )
      : d.sourceIndex
    const from = dragDelta - (target - d.sourceIndex) * d.step
    setDragId(null)
    setDragDelta(0)
    if (commit && target !== d.sourceIndex) {
      const next = [...agentOrder]
      next.splice(d.sourceIndex, 1)
      next.splice(target, 0, d.id)
      setAgentOrder(next)
    }
    // 先以无过渡落到归位起点（提交后行已在目标槽），下一帧再播放入场过渡到 0
    setSettling({ id: d.id, from, animate: false })
    requestAnimationFrame(() =>
      requestAnimationFrame(() => setSettling((s) => (s ? { ...s, from: 0, animate: true } : s)))
    )
    window.setTimeout(() => setSettling(null), prefersReducedMotion ? 0 : 240)
  }

  /** 手柄键盘排序：方向键与相邻行交换并立即提交 */
  const handleGripKeyDown = (id: AgentId, e: KeyboardEvent<HTMLButtonElement>): void => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    const index = agentOrder.indexOf(id)
    const nextIndex = e.key === 'ArrowUp' ? index - 1 : index + 1
    if (index < 0 || nextIndex < 0 || nextIndex >= agentOrder.length) return
    e.preventDefault()
    const next = [...agentOrder]
    next.splice(index, 1)
    next.splice(nextIndex, 0, id)
    setAgentOrder(next)
  }

  // 顶部分区：默认通用；本地环境检查在「关于」内，首次进入才懒加载（避免每次开设置都跑 CLI）
  const [activeTab, setActiveTab] = useState<SettingsTab>('general')
  const [cliVersions, setCliVersions] = useState<CliVersionInfo[]>([])
  const [cliLoading, setCliLoading] = useState(false)
  const [cliLoaded, setCliLoaded] = useState(false)
  /** 本地环境检查默认折叠：后续 CLI 变多时卡片只保留标题行，不平铺占位 */
  const [cliSectionOpen, setCliSectionOpen] = useState(false)
  /** force=true 时绕过主进程的 5 分钟缓存重跑（供「刷新」按钮） */
  const loadCliVersions = useCallback((force = false): Promise<void> => {
    setCliLoading(true)
    setCliLoaded(true)
    return window.api
      .cliVersions(force)
      .then(setCliVersions)
      .catch(() => setCliVersions([]))
      .finally(() => setCliLoading(false))
  }, [])
  const handleTabChange = (tab: SettingsTab): void => {
    setActiveTab(tab)
    // 首次切到关于（含环境检查）才触发 CLI 检测，之后靠「刷新」按钮手动重查
    if (tab === 'about' && !cliLoaded) void loadCliVersions()
    // 进入关于页自动检查一次应用更新（仅尚未检查过/上次失败时；已有结果不重复触发，避免闪烁）
    if (tab === 'about' && (updater.status === 'idle' || updater.status === 'error')) {
      checkUpdate()
    }
  }

  // 命令对话框：install 模式展示所有 CLI 的安装命令；upgrade 模式展示指定 CLI 的升级命令
  const [cmdDialog, setCmdDialog] = useState<{
    mode: 'install' | 'upgrade'
    cli: CliVersionInfo | null
  } | null>(null)
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null)
  /** 「已复制」状态的复位定时器，组件卸载时清理 */
  const copiedTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(copiedTimerRef.current), [])
  const handleCopyCommand = async (cmd: string): Promise<void> => {
    if (!cmd) return
    try {
      await navigator.clipboard.writeText(cmd)
    } catch (error) {
      toast.error(`复制失败：${errorMessage(error)}`)
      return
    }
    setCopiedCmd(cmd)
    toast.success('已复制命令')
    window.clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = window.setTimeout(() => setCopiedCmd(null), 1500)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5">
      <div className="flex shrink-0 items-center gap-3">
        <TactilePushButton
          className="size-9 shrink-0"
          onClick={onBack}
          title="返回"
          ariaLabel="返回"
        />
        <h2 className="text-lg font-semibold">设置</h2>

        {/* 玻璃分段标签（LeiBox liquid-glass-tabs，上游 MIT 源码见 components/liquid-glass/LICENSE） */}
        <GlassTabs
          aria-label="设置分区"
          size="md"
          className="ml-1"
          value={activeTab}
          onValueChange={(v) => handleTabChange(v)}
          options={SETTINGS_TABS.map((t) => ({
            value: t.value,
            label: t.label,
            icon: <t.icon className="size-4" aria-hidden="true" />
          }))}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        {activeTab === 'general' && (
          <div className="flex flex-col gap-5">
            <Card className="gap-3">
              <CardHeader>
                <CardTitle>外观</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex gap-2">
                  {THEME_OPTIONS.map((option) => (
                    <button
                      type="button"
                      key={option.value}
                      onClick={() => setTheme(option.value)}
                      className={cn(
                        'flex w-28 flex-col items-center gap-2 rounded-lg border py-4 text-sm transition-colors',
                        theme === option.value
                          ? 'border-primary bg-accent text-accent-foreground font-medium'
                          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                      )}
                    >
                      <option.icon className="size-5" />
                      {option.label}
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card className="gap-3">
              <CardHeader>
                <CardTitle>Agent</CardTitle>
                <CardDescription>调整主界面顶部 Agent 的显示与顺序</CardDescription>
              </CardHeader>
              <CardContent className={cn('flex flex-col gap-2', dragId && 'cursor-grabbing')}>
                {agentOrder.map((id, index) => {
                  const status = statuses.find((s) => s.id === id)
                  const visible = !hiddenAgents.includes(id)
                  const lastVisible = visible && visibleCount === 1
                  return (
                    <div
                      key={id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(id, el)
                        else rowRefs.current.delete(id)
                      }}
                      style={rowDragStyle(id, index)}
                      className={cn(
                        'bg-card relative flex items-center gap-3 rounded-lg border border-black/[0.06] px-3 py-2.5 shadow-xs select-none dark:border-white/[0.08]',
                        dragId === id && 'shadow-md',
                        !visible && dragId !== id && 'opacity-50'
                      )}
                    >
                      <button
                        type="button"
                        aria-label="拖动调整顺序（可用方向键上移/下移）"
                        title="拖动排序"
                        className="text-muted-foreground/60 hover:text-muted-foreground -ml-1 shrink-0 cursor-grab touch-none rounded p-1 transition-colors active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none"
                        onPointerDown={(e) => handleDragPointerDown(id, e)}
                        onPointerMove={(e) => handleDragPointerMove(id, e)}
                        onPointerUp={(e) => finishDrag(true, e.timeStamp)}
                        onPointerCancel={(e) => finishDrag(false, e.timeStamp)}
                        onKeyDown={(e) => handleGripKeyDown(id, e)}
                      >
                        <GripVertical className="size-4" />
                      </button>
                      <AgentIcon agent={id} className="size-6" />
                      <div className="flex min-w-0 flex-1 items-baseline gap-2 text-sm">
                        <span className="font-medium">{status?.label ?? id}</span>
                        {status && !status.installed && (
                          <span className="text-muted-foreground text-xs">未检测到配置</span>
                        )}
                      </div>
                      <span
                        title={lastVisible ? '至少保留一个 Agent 显示' : visible ? '隐藏' : '显示'}
                      >
                        <Switch
                          checked={visible}
                          disabled={lastVisible}
                          onCheckedChange={(checked) => setAgentHidden(id, !checked)}
                        />
                      </span>
                    </div>
                  )
                })}
              </CardContent>
            </Card>

            {ompProfiles.length > 0 && (
              <Card className="gap-3">
                <CardHeader>
                  <CardTitle>OMP Profile</CardTitle>
                  <CardDescription>
                    切换后供应商、模型角色、技能、MCP、会话全部指向该 profile 的 agent 目录
                    （~/.omp/profiles/&lt;名称&gt;/agent）
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex items-center gap-3">
                  <Label className="text-muted-foreground shrink-0 text-sm font-normal">
                    当前 profile
                  </Label>
                  {/* 默认 profile 用哨兵值：Radix Select 对 value='' 一律按 placeholder 显示空白 */}
                  <Select
                    value={ompProfile === '' ? '__default__' : ompProfile}
                    disabled={ompProfileBusy}
                    onValueChange={(v) => setPendingProfile(v === '__default__' ? '' : v)}
                  >
                    <SelectTrigger className="w-56" size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__default__">默认（~/.omp/agent）</SelectItem>
                      {ompProfiles.map((p) => (
                        <SelectItem key={p.name} value={p.name}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {ompProfileBusy && <Loader2 className="size-4 animate-spin" />}
                </CardContent>
              </Card>
            )}

            {pendingProfile !== null && (
              <ConfirmDialog
                tone="default"
                title={
                  pendingProfile === ''
                    ? '切回默认 profile？'
                    : `切换到 profile「${pendingProfile}」？`
                }
                description="供应商、模型角色、规则、MCP、Skills、会话目录将全部切换到目标 profile，误触后需再切回来。"
                confirmLabel="切换"
                busy={ompProfileBusy}
                onConfirm={() => void handleOmpProfileChange(pendingProfile)}
                onClose={() => setPendingProfile(null)}
              />
            )}

            <Card className="gap-3">
              <CardHeader>
                <CardTitle>配置备份</CardTitle>
                <CardDescription>
                  导出 / 恢复各 Agent 的模型与默认模型配置及应用配置（含官网映射）。恢复前自动备份
                  .bak，应用配置语法校验失败时拒绝写入。
                </CardDescription>
              </CardHeader>
              <CardContent className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={backupBusy}
                  onClick={() => void handleExportBackup()}
                >
                  导出配置
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={backupBusy}
                  onClick={() => void handleImportBackup()}
                >
                  从备份导入
                </Button>
                {backupBusy && <Loader2 className="size-4 animate-spin" />}
              </CardContent>
            </Card>

            <Card className="gap-3">
              <CardHeader>
                <CardTitle>窗口</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-center gap-3">
                  <Label className="text-muted-foreground shrink-0 text-sm font-normal">
                    点击关闭按钮时
                  </Label>
                  <Select
                    value={closeBehavior}
                    onValueChange={(v) => setCloseBehavior(v as CloseBehavior)}
                  >
                    <SelectTrigger className="w-44" size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CLOSE_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {activeTab === 'skills' && (
          <div className="flex flex-col gap-5">
            <Card className="gap-3">
              <CardHeader>
                <CardTitle>Skills</CardTitle>
                <CardDescription>技能统一存在中央目录，按下方方式同步到各 Agent</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex min-w-0 flex-col gap-1 text-sm">
                    <span className="font-medium">存储位置</span>
                    <span className="text-muted-foreground truncate font-mono">
                      {skillsDir || '加载中…'}
                    </span>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      title="在资源管理器中打开技能目录"
                      onClick={() => void window.api.showSkillsDirInFolder()}
                    >
                      <FolderOpen />
                      打开目录
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      title="选择新目录，技能会自动迁移并重建同步"
                      onClick={() => void changeSkillsDir()}
                    >
                      <FolderPen />
                      更改位置
                    </Button>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <Label className="text-muted-foreground shrink-0 text-sm font-normal">
                    同步方式
                  </Label>
                  <div className="bg-muted flex rounded-lg p-0.5">
                    {SYNC_OPTIONS.map((option) => (
                      <button
                        type="button"
                        key={option.value}
                        title={option.hint}
                        onClick={() => void setSkillsSyncMode(option.value)}
                        className={cn(
                          'rounded-md px-3 py-1.5 text-sm transition-colors',
                          skillsSyncMode === option.value
                            ? 'bg-background text-foreground font-medium shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <span className="text-muted-foreground text-xs">
                    {SYNC_OPTIONS.find((o) => o.value === skillsSyncMode)?.hint}
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {activeTab === 'mcp' && (
          <div className="flex flex-col gap-5">
            <Card className="gap-3">
              <CardHeader>
                <CardTitle>MCP</CardTitle>
                <CardDescription>
                  MCP 服务器统一存在中央库，启用时写入各 Agent 的 mcp.json（无软链接/复制之分）
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex min-w-0 flex-col gap-1 text-sm">
                    <span className="font-medium">中央库</span>
                    <span className="text-muted-foreground truncate font-mono">
                      {mcpStorePath || '加载中…'}
                    </span>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      title="在资源管理器中显示 MCP 中央库文件"
                      onClick={() => void window.api.showMcpInFolder()}
                    >
                      <FolderOpen />
                      打开目录
                    </Button>
                  </div>
                </div>
                {statuses.map((status) => (
                  <div key={status.id} className="flex flex-col gap-1 text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      <AgentIcon agent={status.id} className="size-4 shrink-0" />
                      {status.label}
                      {!status.installed && (
                        <span className="text-muted-foreground font-normal">未检测到</span>
                      )}
                    </span>
                    <span className="text-muted-foreground font-mono">{status.mcpPath}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        )}

        {activeTab === 'sessions' && (
          <div className="flex flex-col gap-5">
            <Card className="gap-3">
              <CardHeader>
                <CardTitle>会话目录</CardTitle>
                <CardDescription>
                  pi / omp 共用 PI_CODING_AGENT_DIR 与 PI_CODING_AGENT_SESSION_DIR
                  环境变量；下列目录会在「会话」页按目录分组展示
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {sessionRoots.map((root) => (
                  <div key={root.id} className="flex items-center justify-between gap-4">
                    <div className="flex min-w-0 flex-col gap-1 text-sm">
                      <span className="flex items-center gap-2 font-medium">
                        {root.kind === 'omp-default' && (
                          <AgentIcon agent="omp" className="size-4 shrink-0" />
                        )}
                        {root.kind === 'pi-default' && (
                          <AgentIcon agent="pi" className="size-4 shrink-0" />
                        )}
                        <span className="truncate">{root.label}</span>
                        <Badge variant="secondary" className="shrink-0 text-[10px]">
                          {sessionRootBadge(root)}
                        </Badge>
                        {!root.exists && (
                          <span className="text-muted-foreground shrink-0 text-xs font-normal">
                            不存在
                          </span>
                        )}
                      </span>
                      <span className="text-muted-foreground truncate font-mono">{root.path}</span>
                    </div>
                    {root.kind === 'custom' && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground hover:text-destructive shrink-0"
                        title="移除该会话目录（不删除磁盘文件）"
                        onClick={() => void handleRemoveSessionDir(root.path)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                ))}
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    title="选择一个目录加入会话扫描范围"
                    onClick={() => void handleAddSessionDir()}
                  >
                    <Plus />
                    添加会话目录
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {activeTab === 'about' && (
          <div className="flex flex-col gap-5">
            <Card className="gap-3">
              <CardHeader className="flex-row items-center justify-between gap-4">
                <div className="flex flex-col gap-1.5">
                  <CardTitle>本地环境检查</CardTitle>
                  <CardDescription>
                    查看各 CLI 的版本状态，可复制安装或升级命令自行执行
                  </CardDescription>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCmdDialog({ mode: 'install', cli: null })}
                  >
                    <Terminal />
                    安装命令
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={cliLoading}
                    onClick={() => void loadCliVersions(true)}
                  >
                    {cliLoading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                    刷新
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-expanded={cliSectionOpen}
                    aria-label={cliSectionOpen ? '收起本地环境检查' : '展开本地环境检查'}
                    title={cliSectionOpen ? '收起' : '展开'}
                    onClick={() => setCliSectionOpen((open) => !open)}
                  >
                    <ChevronDown
                      className={cn(
                        'transition-transform duration-200',
                        cliSectionOpen && 'rotate-180'
                      )}
                    />
                  </Button>
                </div>
              </CardHeader>
              {cliSectionOpen && (
                <CardContent>
                  {cliLoading && cliVersions.length === 0 ? (
                    <div className="text-muted-foreground flex items-center gap-2 py-6 text-sm">
                      <Loader2 className="size-4 animate-spin" />
                      正在检测本地版本…
                    </div>
                  ) : cliVersions.length === 0 ? (
                    <div className="text-muted-foreground py-6 text-sm">暂无可检测的命令行工具</div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {cliVersions.map((cli) => {
                        const state = cliState(cli, cliLoading)
                        return (
                          <div
                            key={cli.id}
                            className="bg-card flex flex-col gap-3 rounded-lg border border-black/[0.06] p-3 shadow-xs dark:border-white/[0.08]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <AgentIcon agent={cli.id} className="size-8 shrink-0" />
                                <span className="text-sm font-medium">{cli.label}</span>
                              </div>
                              {state === 'loading' ? (
                                <Loader2 className="text-muted-foreground size-4 shrink-0 animate-spin" />
                              ) : state === 'ready' ? (
                                <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
                              ) : state === 'update' ? (
                                <Sparkles className="size-4 shrink-0 text-amber-500" />
                              ) : (
                                <AlertCircle className="size-4 shrink-0 text-amber-500" />
                              )}
                            </div>
                            <div className="flex flex-col gap-1 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-muted-foreground">当前版本</span>
                                <span className="font-mono">{cli.current || '—'}</span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-muted-foreground">最新版本</span>
                                <span className="font-mono">{cli.latest || '—'}</span>
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={cn(
                                  'text-xs',
                                  state === 'ready'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : state === 'update'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-muted-foreground'
                                )}
                              >
                                {CLI_STATE_TEXT[state]}
                              </span>
                              {!cli.installed ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setCmdDialog({ mode: 'install', cli })}
                                >
                                  <Terminal />
                                  安装
                                </Button>
                              ) : cli.hasUpdate ? (
                                <Button
                                  size="sm"
                                  onClick={() => setCmdDialog({ mode: 'upgrade', cli })}
                                >
                                  <Download />
                                  升级
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </CardContent>
              )}
            </Card>

            <Card className="gap-3">
              <CardHeader>
                <CardTitle>关于</CardTitle>
                <CardDescription>查看版本信息与检查更新</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <img
                      src={appIcon}
                      alt="OMP Switch"
                      className="size-12 rounded-xl shadow-sm"
                      draggable={false}
                    />
                    <div className="flex flex-col gap-1.5">
                      <span className="text-base leading-none font-semibold">OMP Switch</span>
                      <Badge variant="secondary" className="w-fit font-normal">
                        版本 v{appVersion || '…'}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      title="在浏览器中打开 GitHub 仓库"
                      onClick={() => void window.api.openExternal(REPO_URL)}
                    >
                      <Github />
                      GitHub
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      title="查看历史版本与更新日志"
                      onClick={() => void window.api.openExternal(RELEASES_URL)}
                    >
                      <ExternalLink />
                      更新日志
                    </Button>
                    {updater.status === 'downloaded' ? (
                      <Button size="sm" onClick={installUpdate}>
                        <RotateCw />
                        重启并安装
                      </Button>
                    ) : updater.status === 'available' ? (
                      <Button size="sm" onClick={downloadUpdate}>
                        <Download />
                        更新到 v{updater.version}
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={updateBusy}
                        onClick={checkUpdate}
                      >
                        {updateBusy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                        {updater.status === 'checking'
                          ? '检查中…'
                          : updater.status === 'downloading'
                            ? `下载中 ${updater.percent ?? 0}%`
                            : '检查更新'}
                      </Button>
                    )}
                  </div>
                </div>

                {updateBanner && (
                  <div
                    className={cn(
                      'flex flex-col gap-2 rounded-lg border px-3 py-2.5 text-sm',
                      BANNER_TONE[updateBanner.tone]
                    )}
                  >
                    <div className="flex items-center gap-2">
                      {updater.status === 'error' ? (
                        <AlertCircle className="size-4 shrink-0" />
                      ) : updater.status === 'checking' || updater.status === 'downloading' ? (
                        <Loader2 className="size-4 shrink-0 animate-spin" />
                      ) : updater.status === 'available' ? (
                        <Sparkles className="size-4 shrink-0" />
                      ) : updater.status === 'downloaded' || updater.status === 'not-available' ? (
                        <CheckCircle2 className="size-4 shrink-0" />
                      ) : (
                        <Info className="size-4 shrink-0" />
                      )}
                      <span>{updateBanner.text}</span>
                    </div>
                    {updater.status === 'downloading' && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-500/20">
                        <div
                          className="h-full rounded-full bg-blue-500 transition-[width] duration-300"
                          style={{ width: `${updater.percent ?? 0}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card className="gap-3">
              <CardHeader>
                <CardTitle>配置文件路径</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {appConfigIssue && (
                  <div
                    role="alert"
                    className="border-destructive/40 bg-destructive/5 flex flex-col gap-3 rounded-lg border p-3 text-sm"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="text-destructive mt-0.5 size-4 shrink-0" />
                      <div className="min-w-0 space-y-1">
                        <p className="font-medium">应用配置 JSON 已损坏，当前处于只读保护模式</p>
                        <p className="text-muted-foreground break-words">
                          {appConfigIssue.error ||
                            '无法解析配置文件。恢复或重置前，应用不会覆盖原文件。'}
                        </p>
                        {appConfigIssue.backupError && (
                          <p className="text-muted-foreground break-words">
                            备份也无法解析：{appConfigIssue.backupError}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void restoreAppConfigBackup()}
                        disabled={!appConfigIssue.backupAvailable}
                      >
                        <RotateCw />
                        从备份恢复
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => setResetConfigOpen(true)}
                      >
                        <Trash2 />
                        保留快照并重置
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void window.api.showAppConfigInFolder()}
                      >
                        <FolderOpen />
                        打开文件位置
                      </Button>
                    </div>
                  </div>
                )}{' '}
                <div className="flex items-center justify-between gap-4">
                  <div className="flex min-w-0 flex-col gap-1 text-sm">
                    <span className="font-medium">OMP Switch（本应用：主题、官网映射等）</span>
                    <span className="text-muted-foreground truncate font-mono">
                      {appConfigPath || '加载中…'}
                    </span>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      title="在资源管理器中显示配置文件"
                      onClick={() => void window.api.showAppConfigInFolder()}
                    >
                      <FolderOpen />
                      打开目录
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      title="选择新目录，配置会自动迁移过去"
                      onClick={() => void changeAppConfigDir()}
                    >
                      <FolderPen />
                      更改位置
                    </Button>
                  </div>
                </div>
                {statuses.map((status) => (
                  <div key={status.id} className="flex flex-col gap-1 text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      <AgentIcon agent={status.id} className="size-4 shrink-0" />
                      {status.label}
                      {!status.installed && (
                        <span className="text-muted-foreground font-normal">未检测到</span>
                      )}
                    </span>
                    <span className="text-muted-foreground font-mono">{status.providersPath}</span>
                    <span className="text-muted-foreground font-mono">{status.switchPath}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      {resetConfigOpen && (
        <ConfirmDialog
          title="重置损坏的应用配置？"
          description="当前损坏文件会保留为带时间戳的 .corrupt 快照，然后创建新的空配置。主题、仓库和自定义目录等应用偏好需要重新设置。"
          confirmLabel="保留快照并重置"
          onConfirm={() => void resetInvalidAppConfig()}
          onClose={() => setResetConfigOpen(false)}
        />
      )}
      <Dialog open={cmdDialog !== null} onOpenChange={(open) => !open && setCmdDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {cmdDialog?.mode === 'install'
                ? cmdDialog.cli
                  ? `安装 ${cmdDialog.cli.label}`
                  : '安装命令'
                : `升级 ${cmdDialog?.cli?.label ?? ''}`}
            </DialogTitle>
            <DialogDescription>
              {cmdDialog?.mode === 'install'
                ? '复制对应命令行工具的命令，在终端中执行即可安装（已安装则为重装到最新）。'
                : cmdDialog?.cli
                  ? `当前 v${cmdDialog.cli.current || '—'} → 最新 v${cmdDialog.cli.latest || '—'}，${
                      cmdDialog.cli.upgradeCommands.length > 1
                        ? '任选下面一条命令在终端中执行即可。'
                        : '复制下面的命令在终端中执行即可。'
                    }`
                  : ''}
            </DialogDescription>
          </DialogHeader>
          {cmdDialog?.mode === 'install' ? (
            <div className="flex flex-col gap-4">
              {(cmdDialog.cli ? [cmdDialog.cli] : cliVersions).map((cli) => (
                <div key={cli.id} className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <AgentIcon agent={cli.id} className="size-5 shrink-0" />
                    <span className="text-sm font-medium">{cli.label}</span>
                  </div>
                  {cli.installCommands.map((cmd) => (
                    <div
                      key={cmd}
                      className="bg-muted/40 flex items-center gap-2 rounded-lg border px-3 py-2.5"
                    >
                      <code className="flex-1 font-mono text-sm break-all">{cmd}</code>
                      <Button
                        variant="outline"
                        size="icon"
                        className="shrink-0"
                        title="复制命令"
                        onClick={() => void handleCopyCommand(cmd)}
                      >
                        {copiedCmd === cmd ? <Check /> : <Copy />}
                      </Button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {(cmdDialog?.cli?.upgradeCommands ?? []).map((cmd) => (
                <div
                  key={cmd}
                  className="bg-muted/40 flex items-center gap-2 rounded-lg border px-3 py-2.5"
                >
                  <code className="flex-1 font-mono text-sm break-all">{cmd}</code>
                  <Button
                    variant="outline"
                    size="icon"
                    className="shrink-0"
                    title="复制命令"
                    onClick={() => void handleCopyCommand(cmd)}
                  >
                    {copiedCmd === cmd ? <Check /> : <Copy />}
                  </Button>
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCmdDialog(null)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
