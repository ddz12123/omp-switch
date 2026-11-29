import { Loader2 } from 'lucide-react'
import { Button } from './ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from './ui/dialog'

interface ConfirmDialogProps {
  title: string
  description?: string
  /** 确认按钮文案，默认「删除」 */
  confirmLabel?: string
  /** 确认按钮色调：destructive（默认，删除/放弃语境）/ default（普通确认，如切换 profile） */
  tone?: 'destructive' | 'default'
  /** 异步确认进行中：禁用按钮并转圈，防止连点 */
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
}

/** 通用二次确认弹框（默认 destructive 语境：删除/移除/放弃修改） */
export default function ConfirmDialog({
  title,
  description,
  confirmLabel = '删除',
  tone = 'destructive',
  busy = false,
  onConfirm,
  onClose
}: ConfirmDialogProps): React.JSX.Element {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button
            variant={tone}
            disabled={busy}
            onClick={() => {
              onConfirm()
              onClose()
            }}
          >
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
