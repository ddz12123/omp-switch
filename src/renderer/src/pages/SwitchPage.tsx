import { useMemo, useState } from 'react'
import { FolderOpen, Plus, SquarePen, Trash2, Wand2, X } from 'lucide-react'
import { toast } from 'sonner'
import {
  OMP_KNOWN_ROLES,
  OMP_ROLE_DESCRIPTIONS,
  type AgentId,
  type ModelOption,
  type RoleAssignment
} from '@shared/types'
import { effortLevelsFor, modelKey, parseModelRef } from '@shared/modelRef'
import { useApp } from '../stores/app'
import { Button } from '../components/ui/button'
import { Badge } from '../components/ui/badge'
import ConfirmDialog from '../components/ConfirmDialog'
import AddRoleDialog from '../components/AddRoleDialog'
import BatchAssignDialog from '../components/BatchAssignDialog'
import ModelSelect from '../components/ModelSelect'
import ConfigFileDialog from '../components/ConfigFileDialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../components/ui/select'

/** Radix Select 不允许空字符串 value，用哨兵值表示「无思考等级」 */
const EFFORT_NONE = '__none__'

/** 各 Agent 默认模型配置文件的短路径（页头说明用；完整路径在状态里可点开） */
const SWITCH_FILE_LABEL: Record<AgentId, string> = {
  pi: '~/.pi/agent/settings.json',
  omp: '~/.omp/agent/config.yml',
  opencode: '~/.config/opencode/opencode.json(c)'
}

export default function SwitchPage(): React.JSX.Element {
  const { agent, statuses, providers, switchState, saveSwitch, reload } = useApp()

  const multiRole = statuses.find((s) => s.id === agent)?.multiRole ?? agent === 'omp'
  /** 添加角色弹框开关 */
  const [addOpen, setAddOpen] = useState(false)
  /** 一键设置弹框开关 */
  const [batchOpen, setBatchOpen] = useState(false)
  /** 待移除的角色名（非 null 时显示确认弹框） */
  const [removingRole, setRemovingRole] = useState<string | null>(null)
  /** 原始配置文件编辑弹框开关 */
  const [rawOpen, setRawOpen] = useState(false)

  /** 候选模型：来自各供应商配置，按 provider 分组 */
  const groups = useMemo(() => {
    const map = new Map<string, ModelOption[]>()
    const seen = new Set<string>()
    const push = (group: string, option: ModelOption): void => {
      if (seen.has(option.key)) return
      seen.add(option.key)
      const list = map.get(group) ?? []
      list.push(option)
      map.set(group, list)
    }
    for (const [name, provider] of Object.entries(providers)) {
      for (const model of provider.models ?? []) {
        if (!model.id) continue
        push(name, {
          key: `${name}/${model.id}`,
          label: model.id,
          assignment: { provider: name, model: model.id }
        })
      }
    }
    return map
  }, [providers])

  /** key → assignment 反查表（含分组外的当前值兜底） */
  const optionIndex = useMemo(() => {
    const index = new Map<string, Pick<RoleAssignment, 'provider' | 'model'>>()
    for (const options of groups.values()) {
      for (const option of options) index.set(option.key, option.assignment)
    }
    return index
  }, [groups])

  /** 角色列表（default 始终最前且常驻展示，其余按名称），列表渲染与一键设置弹框共用 */
  const displayRoles = useMemo<Array<[string, RoleAssignment | undefined]>>(() => {
    const others = multiRole
      ? Object.entries(switchState.roles)
          .filter(([role]) => role !== 'default')
          .sort(([a], [b]) => a.localeCompare(b))
      : []
    return [['default', switchState.roles.default], ...others]
  }, [multiRole, switchState.roles])
  /** omp 额外支持 auto 思考等级，pi 只有 7 档 */
  const effortLevels = effortLevelsFor(agent)

  const updateRole = (role: string, assignment: RoleAssignment): void => {
    void saveSwitch({ ...switchState, roles: { ...switchState.roles, [role]: assignment } })
  }

  const clearDefault = (): void => {
    if (!switchState.roles.default) return
    const next = { ...switchState.roles }
    delete next.default
    void saveSwitch({ ...switchState, roles: next }, '已清空默认模型')
  }

  const handleModelChange = (role: string, key: string): void => {
    if (key === '') {
      if (role === 'default') clearDefault()
      return
    }
    const current = switchState.roles[role]
    const target = optionIndex.get(key) ?? parseModelRef(key, effortLevels)
    updateRole(role, { ...target, effort: current?.effort })
  }

  const handleEffortChange = (role: string, value: string): void => {
    const current = switchState.roles[role]
    if (!current) return
    const next = { ...current }
    if (value === EFFORT_NONE) {
      delete next.effort
    } else {
      next.effort = value
    }
    updateRole(role, next)
  }

  const removeRole = (role: string): void => {
    const next = { ...switchState.roles }
    delete next[role]
    void saveSwitch({ ...switchState, roles: next })
  }

  const addRole = (role: string): void => {
    const trimmed = role.trim()
    if (!trimmed || trimmed === 'default' || switchState.roles[trimmed]) return
    // 初始值沿用 default 的模型，没有则取第一个候选
    const fallback = optionIndex.values().next().value
    const base = switchState.roles.default ?? fallback
    if (!base) {
      // 弹框已关闭但没有任何角色被创建，必须给出反馈
      toast.error('没有可用的候选模型，请先在供应商页添加模型后再添加角色')
      return
    }
    updateRole(trimmed, { provider: base.provider, model: base.model })
  }

  /** 一键设置：把同一份「模型 + 思考等级」批量应用到所选角色，单次写盘 */
  const applyBatch = (target: RoleAssignment, targets: string[]): void => {
    const nextRoles = { ...switchState.roles }
    for (const role of targets) {
      nextRoles[role] = { ...target }
    }
    void saveSwitch({ ...switchState, roles: nextRoles }, `已一键设置 ${targets.length} 个角色`)
  }

  const missingKnownRoles = OMP_KNOWN_ROLES.filter((r) => r !== 'default' && !switchState.roles[r])

  /** 内置角色的中文说明，自定义角色返回 undefined */
  const roleDescription = (role: string): string | undefined =>
    OMP_ROLE_DESCRIPTIONS[role as keyof typeof OMP_ROLE_DESCRIPTIONS]

  const renderRow = (role: string, assignment: RoleAssignment | undefined): React.JSX.Element => {
    const currentKey = assignment ? modelKey(assignment) : ''
    const hasModel = currentKey !== ''
    const isDefault = role === 'default'
    const desc = roleDescription(role)
    return (
      <div
        key={role}
        className="bg-card flex items-center gap-3 rounded-xl border border-black/[0.06] p-4 shadow-xs transition-shadow duration-200 hover:shadow-sm dark:border-white/[0.08]"
      >
        <div className="flex w-32 shrink-0 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className="font-mono text-sm font-medium">{multiRole ? role : 'default'}</span>
            {isDefault && (
              <Badge variant="secondary" className="px-1.5 text-[10px]">
                默认
              </Badge>
            )}
          </span>
          {/* 角色用途说明：内置角色显示中文小字，自定义角色不显示 */}
          {desc && <span className="text-muted-foreground text-[11px] leading-tight">{desc}</span>}
        </div>

        <ModelSelect
          value={currentKey}
          groups={groups}
          allowClear={isDefault}
          placeholder={isDefault ? '未设置（选择模型）' : '选择模型'}
          className="min-w-0 flex-1 font-mono text-sm"
          onValueChange={(v) => handleModelChange(role, v)}
        />

        {effortLevels.length > 0 && (
          <Select
            value={hasModel ? (assignment?.effort ?? EFFORT_NONE) : EFFORT_NONE}
            disabled={!hasModel}
            onValueChange={(v) => handleEffortChange(role, v)}
          >
            <SelectTrigger className="w-32 shrink-0 text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EFFORT_NONE}>无</SelectItem>
              {effortLevels.map((level) => (
                <SelectItem key={level} value={level}>
                  {level}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {isDefault ? (
          hasModel ? (
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-destructive size-8 shrink-0"
              title="清空默认模型"
              aria-label="清空默认模型"
              onClick={clearDefault}
            >
              <X />
            </Button>
          ) : (
            <div className="size-8 shrink-0" />
          )
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className="text-destructive/80 hover:text-destructive size-8 shrink-0"
            title={`移除角色「${role}」`}
            aria-label={`移除角色 ${role}`}
            onClick={() => setRemovingRole(role)}
          >
            <Trash2 />
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* flex-wrap：空间不足时按钮整组换行，不挤压标题与副标题 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-y-2">
        <h2 className="text-lg font-semibold">
          模型切换
          <span className="text-muted-foreground ml-2 text-sm font-normal">
            {multiRole
              ? `按角色分配模型，写入 ${SWITCH_FILE_LABEL[agent]}`
              : `默认模型，写入 ${SWITCH_FILE_LABEL[agent]}`}
          </span>
        </h2>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="icon"
            title="打开配置目录"
            aria-label="打开配置目录"
            onClick={() => void window.api.showConfigInFolder(agent, 'switch')}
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
          {multiRole && (
            <>
              <Button variant="outline" onClick={() => setBatchOpen(true)}>
                <Wand2 />
                一键设置
              </Button>
              <Button onClick={() => setAddOpen(true)}>
                <Plus />
                添加角色
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-1 pb-6">
        {/* default 始终排在最前 */}
        {displayRoles.map(([role, assignment]) => renderRow(role, assignment))}
      </div>

      {addOpen && (
        <AddRoleDialog
          knownRoles={missingKnownRoles}
          exists={(role) => role === 'default' || !!switchState.roles[role]}
          onAdd={addRole}
          onClose={() => setAddOpen(false)}
        />
      )}

      {batchOpen && (
        <BatchAssignDialog
          roles={displayRoles}
          groups={groups}
          effortLevels={effortLevels}
          initial={switchState.roles.default}
          onApply={applyBatch}
          onClose={() => setBatchOpen(false)}
        />
      )}

      {removingRole && (
        <ConfirmDialog
          title={`移除角色「${removingRole}」？`}
          description="仅从配置中移除该角色的模型映射，不会删除供应商或模型。"
          confirmLabel="移除"
          onConfirm={() => removeRole(removingRole)}
          onClose={() => setRemovingRole(null)}
        />
      )}

      {rawOpen && (
        <ConfigFileDialog
          agent={agent}
          kind="switch"
          title="编辑模型切换配置文件"
          onSaved={() => void reload()}
          onClose={() => setRawOpen(false)}
        />
      )}
    </div>
  )
}
