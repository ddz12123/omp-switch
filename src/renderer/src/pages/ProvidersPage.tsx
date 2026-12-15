import { useState } from 'react'
import {
  Copy,
  ExternalLink,
  SquarePen,
  FolderOpen,
  Pencil,
  Play,
  Plus,
  Send,
  Trash2
} from 'lucide-react'
import { AGENT_IDS, type AgentId, type Provider } from '@shared/types'
import { toast } from 'sonner'
import { useApp } from '../stores/app'
import { getWebsite, removeWebsite, setWebsite } from '../lib/websites'
import { cn } from '../lib/utils'
import { Button } from '../components/ui/button'
import { Badge } from '../components/ui/badge'
import ProviderDialog from '../components/ProviderDialog'
import CopyProviderDialog from '../components/CopyProviderDialog'
import ConfirmDialog from '../components/ConfirmDialog'
import ConfigFileDialog from '../components/ConfigFileDialog'

/** 徽章内最多展示的角色数，超出部分折叠为 +N（完整列表走 title 提示） */
const MAX_VISIBLE_ROLES = 4

/** 角色列表折叠为 "a/b/c +N" 形式，避免徽章过长挤爆卡片 */
const usedByLabel = (roles: string[]): string => {
  const visible = roles.slice(0, MAX_VISIBLE_ROLES).join('/')
  const rest = roles.length - MAX_VISIBLE_ROLES
  return rest > 0 ? `${visible} +${rest}` : visible
}

export default function ProvidersPage(): React.JSX.Element {
  const { agent, providers, switchState, saveProviders, saveSwitch, importProvider, reload } =
    useApp()
  const [dialogOpen, setDialogOpen] = useState(false)
  /** null = 新增，否则为正在编辑的 provider 名 */
  const [editingName, setEditingName] = useState<string | null>(null)
  /** 待删除的 provider 名（非 null 时显示确认弹框） */
  const [deletingName, setDeletingName] = useState<string | null>(null)
  /** 原始配置文件编辑弹框开关 */
  const [rawOpen, setRawOpen] = useState(false)
  /** 待「复制到其他 Agent」的供应商名（非 null 时显示确认框） */
  const [transferName, setTransferName] = useState<string | null>(null)
  /** 各目标 Agent 已有的供应商名（打开复制弹框时一次取齐），供弹框内切换目标时实时算重名 */
  const [targetNames, setTargetNames] = useState<Partial<Record<AgentId, string[]>>>({})

  const providerNames = Object.keys(providers)

  /** 引用了该供应商的角色列表 */
  const usedBy = (name: string): string[] =>
    Object.entries(switchState.roles)
      .filter(([, a]) => a.provider === name)
      .map(([role]) => role)

  const roleCount = Object.keys(switchState.roles).length

  /** 启用供应商：所有角色切到该供应商（模型 id 存在则保留，否则用第一个模型），无角色时初始化 default */
  const enableProvider = (name: string): void => {
    const models = providers[name]?.models ?? []
    if (models.length === 0) return
    const fallback = models[0].id
    const roles = { ...switchState.roles }
    if (roleCount === 0) {
      roles.default = { provider: name, model: fallback }
    } else {
      for (const [role, prev] of Object.entries(roles)) {
        const keep = models.some((m) => m.id === prev.model) ? prev.model : fallback
        roles[role] = { ...prev, provider: name, model: keep }
      }
    }
    void saveSwitch({ ...switchState, roles }, `已启用「${name}」`)
  }

  const openCreate = (): void => {
    setEditingName(null)
    setDialogOpen(true)
  }

  const openEdit = (name: string): void => {
    setEditingName(name)
    setDialogOpen(true)
  }

  const confirmDelete = async (name: string): Promise<void> => {
    const next = { ...providers }
    delete next[name]
    const ok = await saveProviders(next, `已删除供应商「${name}」`)
    if (!ok) return
    removeWebsite(agent, name)
    // 引用该供应商的角色一并移除映射，避免配置里留下悬空引用导致 CLI 运行报错
    const affected = Object.entries(switchState.roles).filter(([, a]) => a.provider === name)
    if (affected.length === 0) return
    const roles = { ...switchState.roles }
    for (const [role] of affected) delete roles[role]
    const okRoles = await saveSwitch(
      { ...switchState, roles },
      `已移除角色映射：${affected.map(([role]) => role).join('、')}`
    )
    if (!okRoles) {
      toast.error(
        `供应商已删除，但角色 ${affected.map(([role]) => role).join('、')} 的映射移除失败，请在模型切换页手动处理`
      )
    }
  }

  /**
   * 复制供应商：深拷贝原 provider，名字加 -copy 后缀，撞名则递增 -2/-3...
   * 官网一起复制过来（不然复制完就丢了）。saveProviders 失败时跳过 website，
   * 避免给一个不存在的供应商挂上孤立记录——对齐 confirmDelete 的处理。
   */
  const copyProvider = async (name: string): Promise<void> => {
    const source = providers[name]
    if (!source) return
    const base = `${name}-copy`
    let newName = base
    let suffix = 2
    while (newName in providers) {
      newName = `${base}-${suffix}`
      suffix += 1
    }
    const cloned = JSON.parse(JSON.stringify(source)) as Provider
    const next = { ...providers, [newName]: cloned }
    const website = getWebsite(agent, name)
    const ok = await saveProviders(next, `已复制供应商「${name}」 → 「${newName}」`)
    if (ok && website) setWebsite(agent, newName, website)
  }

  /**
   * 供应商改名 / 模型 id 变更后联动同步角色引用：
   * - 改名：引用旧名的角色切到新名
   * - 模型 id 改名：按 dialog 传回的旧 id → 新 id 链条同步
   * - 模型删除：引用角色重指到该供应商剩余的第一个模型；无剩余则提示手动处理
   */
  const syncRoleRefs = async (
    original: string | null,
    name: string,
    modelRefs: { renamed: Array<[string, string]>; removedIds: string[] } | undefined,
    fallbackModel?: string
  ): Promise<void> => {
    const renamed = modelRefs?.renamed ?? []
    const removedIds = modelRefs?.removedIds ?? []
    const renamedProvider = original !== null && original !== name
    if (!renamedProvider && renamed.length === 0 && removedIds.length === 0) return
    const roles = { ...switchState.roles }
    const fallback = fallbackModel
    const dangling: string[] = []
    let changed = false
    for (const [role, a] of Object.entries(switchState.roles)) {
      if (a.provider !== (original ?? name)) continue
      let model = a.model
      for (const [oldId, newId] of renamed) {
        if (model === oldId) model = newId
      }
      if (removedIds.includes(model)) {
        if (fallback) model = fallback
        else dangling.push(role)
      }
      if (model !== a.model || a.provider !== name) {
        roles[role] = { ...a, provider: name, model }
        changed = true
      }
    }
    if (changed) await saveSwitch({ ...switchState, roles }, '已同步相关角色的模型引用')
    if (dangling.length > 0) {
      toast.warning(
        `角色 ${dangling.join('、')} 引用的模型已被删除且该供应商已无剩余模型，请在模型切换页重新选择`
      )
    }
  }

  const handleSave = async (
    name: string,
    provider: Provider,
    modelRefs?: { renamed: Array<[string, string]>; removedIds: string[] }
  ): Promise<boolean> => {
    const next = { ...providers }
    if (editingName && editingName !== name) delete next[editingName]
    next[name] = provider
    const ok = await saveProviders(next)
    if (!ok) return false
    await syncRoleRefs(editingName, name, modelRefs, provider.models?.[0]?.id)
    return true
  }

  /**
   * 点「复制到其他 Agent」：一次取齐其余 Agent 的供应商名，
   * 供弹框内切换目标时实时算重名（某侧读不到就按无重名预览，store 写入时还会再算一次，不会覆盖已有配置）
   */
  const openTransfer = async (name: string): Promise<void> => {
    const entries = await Promise.all(
      AGENT_IDS.filter((id) => id !== agent).map(async (id) => {
        try {
          return [id, Object.keys(await window.api.readProviders(id))] as const
        } catch {
          return [id, []] as const
        }
      })
    )
    setTargetNames(Object.fromEntries(entries))
    setTransferName(name)
  }

  /** 执行复制到所选目标 Agent 并关闭确认框 */
  const confirmTransfer = async (name: string, target: AgentId): Promise<void> => {
    const ok = await importProvider(target, name)
    if (ok) setTransferName(null)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-y-2">
        <h2 className="text-lg font-semibold">
          供应商
          <span className="text-muted-foreground ml-2 text-sm font-normal">
            {providerNames.length} 个
          </span>
        </h2>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="icon"
            title="打开配置目录"
            aria-label="打开配置目录"
            onClick={() => void window.api.showConfigInFolder(agent, 'providers')}
          >
            <FolderOpen />
          </Button>
          <Button
            variant="outline"
            size="icon"
            title="编辑配置文件"
            aria-label="编辑配置文件"
            onClick={() => setRawOpen(true)}
          >
            <SquarePen />
          </Button>
          <Button onClick={openCreate}>
            <Plus />
            添加供应商
          </Button>
        </div>
      </div>

      {providerNames.length === 0 ? (
        <div className="text-muted-foreground rounded-lg border border-dashed py-16 text-center text-sm">
          还没有供应商，点击右上角「添加供应商」创建第一个
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 pb-6">
          {providerNames.map((name) => {
            const provider = providers[name]
            const roles = usedBy(name)
            const models = provider.models ?? []
            const website = getWebsite(agent, name)
            /** 所有角色都在用该供应商才算完全启用 */
            const isActive = roleCount > 0 && roles.length === roleCount
            return (
              <div
                key={name}
                className={cn(
                  'group bg-card flex items-center gap-4 rounded-xl border p-4 shadow-xs transition-all duration-200 [transition-timing-function:var(--ease-fluid)]',
                  isActive
                    ? 'border-primary/30 ring-primary/15 ring-1'
                    : 'border-black/[0.06] hover:-translate-y-0.5 hover:shadow-md dark:border-white/[0.08]'
                )}
              >
                {/* 字母头像 */}
                <div className="bg-muted text-foreground/70 flex size-12 shrink-0 items-center justify-center rounded-xl border text-lg font-bold uppercase">
                  {name.charAt(0)}
                </div>

                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  {/* flex-wrap：徽章放不下时换行，避免把唯一的可收缩项（名字）挤到 0 宽 */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate text-base font-semibold">{name}</span>
                    {provider.api && (
                      <Badge
                        variant="secondary"
                        className="text-muted-foreground px-2 text-xs font-normal"
                      >
                        {provider.api}
                      </Badge>
                    )}
                    {roles.length > 0 && (
                      <Badge
                        variant="success"
                        className="px-2 text-xs"
                        title={`被角色 ${roles.join(' / ')} 引用`}
                      >
                        使用中 · {usedByLabel(roles)}
                      </Badge>
                    )}
                  </div>
                  {/* 有官网显示可点击链接；否则退回展示 baseUrl（纯文本，不是官网） */}
                  {website ? (
                    <button
                      type="button"
                      className="flex min-w-0 items-center gap-1 self-start text-sm text-sky-600 hover:underline dark:text-sky-400"
                      title="在浏览器中打开官网"
                      onClick={() => void window.api.openExternal(website)}
                    >
                      <span className="truncate">{website}</span>
                      <ExternalLink className="size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                    </button>
                  ) : (
                    <span
                      className="text-muted-foreground truncate font-mono text-sm"
                      title="API 地址（编辑供应商可填写官网）"
                    >
                      {provider.baseUrl ?? '（未设置 baseUrl）'}
                    </span>
                  )}
                  <div className="text-muted-foreground truncate font-mono text-xs">
                    {models.length === 0 ? '暂无模型' : models.map((m) => m.id).join(' · ')}
                  </div>
                </div>

                {/* 操作区：hover 浮现，避免视觉噪音 */}
                <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                  {!isActive && (
                    <Button
                      size="sm"
                      className="mr-1"
                      disabled={models.length === 0}
                      title={models.length === 0 ? '请先添加模型' : '所有角色切换到该供应商'}
                      onClick={() => enableProvider(name)}
                    >
                      <Play className="size-3.5" />
                      启用
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-foreground size-8"
                    title="编辑"
                    onClick={() => openEdit(name)}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-foreground size-8"
                    title="复制"
                    onClick={() => void copyProvider(name)}
                  >
                    <Copy />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-foreground size-8"
                    title="复制到其他 Agent"
                    aria-label={`复制供应商 ${name} 到其他 Agent`}
                    onClick={() => void openTransfer(name)}
                  >
                    <Send />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive size-8"
                    title="删除"
                    onClick={() => setDeletingName(name)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {dialogOpen && (
        <ProviderDialog
          key={editingName ?? '__new__'}
          agent={agent}
          originalName={editingName}
          initial={editingName ? providers[editingName] : undefined}
          existingNames={providerNames}
          onSave={handleSave}
          onClose={() => setDialogOpen(false)}
        />
      )}

      {deletingName && (
        <ConfirmDialog
          title={`删除供应商「${deletingName}」？`}
          description={
            usedBy(deletingName).length > 0
              ? `该供应商正被角色 ${usedBy(deletingName).join('、')} 引用，删除后将一并移除这些角色的模型映射（防止配置残留悬空引用）。`
              : '将从配置文件中移除该供应商（写入前自动备份 .bak）。'
          }
          onConfirm={() => void confirmDelete(deletingName)}
          onClose={() => setDeletingName(null)}
        />
      )}

      {transferName && providers[transferName] && (
        <CopyProviderDialog
          from={agent}
          name={transferName}
          provider={providers[transferName]}
          website={getWebsite(agent, transferName)}
          targetNames={targetNames}
          onCopy={(target) => void confirmTransfer(transferName, target)}
          onClose={() => setTransferName(null)}
        />
      )}

      {rawOpen && (
        <ConfigFileDialog
          agent={agent}
          kind="providers"
          title="编辑供应商配置文件"
          onSaved={() => void reload()}
          onClose={() => setRawOpen(false)}
        />
      )}
    </div>
  )
}
