import { Screen, Txt } from '@kit/ui-native'
import { useRefresh } from '../../../use-refresh.ts'

export default function Plan() {
  return (
    <Screen title="plan" refresh={useRefresh()}>
      <Txt tone="dim">the month's plan beside what was actually spent goes here.</Txt>
    </Screen>
  )
}
