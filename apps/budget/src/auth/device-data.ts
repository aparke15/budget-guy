import type { DeviceData } from '@kit/auth'

/**
 * What the app keeps on this device for the person signed in. Nothing yet: the data layer will put
 * its own here, over its cached reads and its outbox.
 */
export const deviceData: DeviceData = {
  unsavedChanges: () => Promise.resolve(0),
  clear: () => Promise.resolve(),
}
