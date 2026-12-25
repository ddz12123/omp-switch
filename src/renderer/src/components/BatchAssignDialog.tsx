import { useMemo, useState } from 'react'
import { CheckSquare, Square, Wand2 } from 'lucide-react'
import { OMP_ROLE_DESCRIPTIONS, type ModelOption, type RoleAssignment } from '@shared/types'
import { modelKey, parseModelRef } from '@shared/modelRef'
import { Button } from './ui/button'
import { Label } from './ui/label'
import ModelSelect from './ModelSelect'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from './ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

/** Radix Select 不允许空字符串 value，用哨兵值表示「无思考等级」（与 SwitchPage 一致） */
const EFFORT_NONE = '__none__'

interface BatchAssignDialogProps {
  /** 角色名列表（default 最前），值为该角色当前分配（default 可能未设置） */
  roles: Array<[string, RoleAssignment | undefined]>
  /** 候选模型，按供应商分组 */
  groups: Map<string, ModelOption[]>
  /** 思考等级候选 */
  effortLevels: readonly string[]
  /** 预填参考（default 角色当前分配），可能不存在 */
  initial?: RoleAssignment
  onApply: (assignment: RoleAssignment, roles: string[]) => void
  onClose: () => void
}

/**
 * 一键设置弹框：选一次「模型 + 思考等级」，批量应用到勾选的角色，
 * 替代逐个角色点两遍下拉。模型/等级默认沿用 default 的当前值，直接点应用即「全部跟 default」。
 */
export default function BatchAssignDialog({
  roles,
  groups,
  effortLevels,
  initial,
  onApply,
  onClose
}: BatchAssignDialogProps): React.JSX.Element {
  /** 默认全选所有角色 */
  const [selected, setSelected] = useState<Set<string>>(() => new Set(roles.map(([r]) => r)))
  /** 预填 default 当前模型，没有则留空让用户选 */
  const [selectedKey, setSelectedKey] = useState(initial ? modelKey(initial) : '')
  const [effort, setEffort] = useState(initial?.effort ?? EFFORT_NONE)

  /** key → assignment 反查（与 SwitchPage 的 optionIndex 同构） */
  const optionIndex = useMemo(() => {
    const index = new Map<string, Pick<RoleAssignment, 'provider' | 'model'>>()
    for (const options of groups.values()) {
      for (const option of options) index.set(option.key, option.assignment)
    }
    return index
  }, [groups])

  const valid = selectedKey !== '' && selected.size > 0

  const toggle = (role: string): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(role)) {
        next.delete(role)
      } else {
        next.add(role)
      }
      return next
    })
  }

  const setAll = (all: boolean): void => {
    setSelected(all ? new Set(roles.map(([r]) => r)) : new Set())
  }

  const apply = (): void => {
    if (!valid) return
    const target = optionIndex.get(selectedKey) ?? parseModelRef(selectedKey, effortLevels)
    const assignment: RoleAssignment = {
      provider: target.provider,
      model: target.model,
      ...(effort === EFFORT_NONE ? {} : { effort })
    }
    onApply(assignment, [...selected])
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>一键设置</DialogTitle>
          <DialogDescription>
            选择模型与思考等级，批量应用到勾选的角色，一次写入配置
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>模型</Label>
            <ModelSelect
              value={selectedKey}
              groups={groups}
              className="w-full font-mono text-sm"
              onValueChange={setSelectedKey}
            />
          </div>

          <div className="grid gap-1.5">
            <Label>思考等级</Label>
            <Select value={effort} onValueChange={setEffort}>
              <SelectTrigger className="w-full text-sm">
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
          </div>

          <div className="grid gap-1.5">
            <div className="flex items-center justify-between">
              <Label>
                应用角色
                <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                  已选 {selected.size} / {roles.length}
                </span>
              </Label>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setAll(true)}
                >
                  全选
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setAll(false)}
                >
                  清空
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {roles.map(([role, current]) => {
                const active = selected.has(role)
                const desc = OMP_ROLE_DESCRIPTIONS[role as keyof typeof OMP_ROLE_DESCRIPTIONS]
                return (
                  <Button
                    key={role}
                    type="button"
                    variant={active ? 'default' : 'outline'}
                    size="sm"
                    className="h-7 rounded-full px-3 font-mono text-xs"
                    title={[desc, current ? `当前：${modelKey(current)}` : '当前：未设置']
                      .filter(Boolean)
                      .join(' · ')}
                    aria-pressed={active}
                    onClick={() => toggle(role)}
                  >
                    {active ? (
                      <CheckSquare className="size-3.5" />
                    ) : (
                      <Square className="size-3.5" />
                    )}
                    {role}
                  </Button>
                )
              })}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button disabled={!valid} onClick={apply}>
            <Wand2 />
            应用到 {selected.size} 个角色
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
