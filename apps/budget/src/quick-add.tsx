import { Button, Sheet } from '@kit/ui'

export function QuickAdd({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="add transaction" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-dim">you'll add transactions here once there are accounts to put them in.</p>
        <Button variant="primary" onClick={onClose}>
          close
        </Button>
      </div>
    </Sheet>
  )
}
