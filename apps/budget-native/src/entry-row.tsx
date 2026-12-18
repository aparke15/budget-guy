import { Row } from '@kit/ui-native'
import { Amount } from './amount.tsx'

/** Money that moved, or will. A tap opens it, where there's something to open. `isMove` is for money that only went from one account to another. */
export function EntryRow({
  title,
  detail,
  cents,
  isMove = false,
  waiting,
  onOpen,
}: {
  title: string
  detail: string
  cents: number
  isMove?: boolean
  waiting?: boolean | undefined
  onOpen?: (() => void) | undefined
}) {
  return <Row title={title} detail={detail} note={waiting && 'not sent yet'} end={<Amount change={!isMove} cents={cents} />} onPress={onOpen} />
}
