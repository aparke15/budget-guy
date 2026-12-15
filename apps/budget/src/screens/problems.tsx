import { Button } from '@kit/ui'
import { Link } from 'react-router'
import { Empty, Screen } from './screen.tsx'

export function NotFound() {
  return (
    <Screen title="not found">
      <Empty>
        there's nothing at this address.{' '}
        <Link to="/" className="text-ink underline underline-offset-4">
          go to the dashboard
        </Link>
      </Empty>
    </Screen>
  )
}

/** In place of a screen that couldn't load or broke. */
export function ScreenError() {
  return (
    <Screen title="something went wrong">
      <Empty>this screen couldn't be shown. check your connection, then reload.</Empty>
      <Button variant="primary" onClick={() => location.reload()}>
        reload
      </Button>
    </Screen>
  )
}
