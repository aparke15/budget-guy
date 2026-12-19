import { Screen, Txt } from '@kit/ui-native'
import { useRefresh } from '../../../use-refresh.ts'

export default function Dashboard() {
  return (
    <Screen title="dashboard" refresh={useRefresh()}>
      <Txt tone="dim">what you have, what's coming up and a quick way to add a transaction go here next.</Txt>
    </Screen>
  )
}
