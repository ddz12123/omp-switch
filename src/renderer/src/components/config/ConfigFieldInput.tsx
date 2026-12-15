import type { ConfigFieldDef } from '@shared/types'
import { FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import { errorMessage } from '../../stores/app'
import { Input } from '../ui/input'
import { Switch } from '../ui/switch'
import { Button } from '../ui/button'
import Combobox from '../ui/combobox'

interface ConfigFieldInputProps {
  field: ConfigFieldDef
  /** 当前值（未设置时为 undefined） */
  value: unknown
  /** 依赖未满足（父开关关闭）时禁用输入 */
  disabled?: boolean
  onChange: (value: unknown) => void
}

/** array 字段在表单里用逗号分隔文本编辑 */
function arrayToText(value: unknown): string {
  return Array.isArray(value) ? value.map(String).join(', ') : ''
}

function textToArray(text: string): string[] | undefined {
  const items = text
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
  return items.length > 0 ? items : undefined
}

/** 路径字段：输入框 + 系统文件选择按钮 */
function PathInput({
  value,
  placeholder,
  disabled,
  onChange
}: {
  value: unknown
  placeholder?: string
  disabled?: boolean
  onChange: (value: unknown) => void
}): React.JSX.Element {
  return (
    <div className="flex gap-2">
      <Input
        value={typeof value === 'string' ? value : ''}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button
        variant="outline"
        size="icon"
        className="shrink-0"
        title="选择文件"
        disabled={disabled}
        onClick={() => {
          void window.api
            .pickConfigFilePath()
            .then((picked) => {
              if (picked !== null) onChange(picked)
            })
            .catch((error) => toast.error(`选择文件失败：${errorMessage(error)}`))
        }}
      >
        <FolderOpen />
      </Button>
    </div>
  )
}

/** 按字段类型渲染单个配置输入；依赖未满足时整体禁用 */
export default function ConfigFieldInput({
  field,
  value,
  disabled,
  onChange
}: ConfigFieldInputProps): React.JSX.Element {
  switch (field.type) {
    case 'boolean':
      return <Switch checked={value === true} disabled={disabled} onCheckedChange={onChange} />
    case 'select': {
      // valueMap 字段：按实际写入值反查显示项；值不在映射里（手工改过）时原样显示
      const map = field.valueMap
      let selected: string | null
      if (map) {
        const matched = Object.keys(map).find((label) => Object.is(map[label], value))
        selected = matched ?? (value === undefined || value === null ? null : String(value))
      } else {
        // 兼容旧版表单写出的布尔值（如 secrets.enabled 曾是开关）：true/false 按 on/off 显示，
        // 避免存量文件里读出布尔值时 select 显示成空、看起来像未设置
        selected =
          typeof value === 'string' ? value : value === true ? 'on' : value === false ? 'off' : null
      }
      return (
        <Combobox
          value={selected}
          options={field.options ?? []}
          allowCustom={field.allowCustom && !map}
          disabled={disabled}
          onChange={(v) => {
            if (v === null) {
              onChange(undefined)
              return
            }
            onChange(map ? map[v] : v)
          }}
        />
      )
    }
    case 'number':
      return (
        <Input
          type="number"
          min={field.min}
          step={field.step}
          value={typeof value === 'number' ? value : ''}
          placeholder={field.placeholder}
          disabled={disabled}
          onChange={(e) => {
            const raw = e.target.value.trim()
            if (raw === '') return onChange(undefined)
            const num = Number(raw)
            if (Number.isNaN(num)) return
            // min/step 是硬约束而非仅提示：低于下界、或整数要求下填了小数时不接受该输入
            if (field.min !== undefined && num < field.min) return
            if (field.step === 1 && !Number.isInteger(num)) return
            onChange(num)
          }}
        />
      )
    case 'secret':
      return (
        <Input
          type="password"
          value={typeof value === 'string' ? value : ''}
          placeholder={field.placeholder}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      )
    case 'array':
      return (
        <Input
          value={arrayToText(value)}
          placeholder={field.placeholder}
          disabled={disabled}
          onChange={(e) => onChange(textToArray(e.target.value))}
        />
      )
    case 'path':
      return (
        <PathInput
          value={value}
          placeholder={field.placeholder}
          disabled={disabled}
          onChange={onChange}
        />
      )
    default:
      return (
        <Input
          value={typeof value === 'string' ? value : ''}
          placeholder={field.placeholder}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      )
  }
}
