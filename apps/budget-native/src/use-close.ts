import { useNavigation, useRouter } from 'expo-router'
import { useCallback, useEffect, useRef } from 'react'

/**
 * Closes the sheet it's used in, and only that one. A save can finish after its sheet was swiped
 * away, with another one open by then: going back then would close the wrong one, and lose what
 * was typed in it. A sheet with nothing under it, opened by a link, goes to the dashboard.
 */
export function useClose(): () => void {
  const router = useRouter()
  const navigation = useNavigation()
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  return useCallback(() => {
    if (!here.current || !navigation.isFocused()) return
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }, [router, navigation])
}
