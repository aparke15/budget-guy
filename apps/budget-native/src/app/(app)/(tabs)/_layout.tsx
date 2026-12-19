import { useTheme } from '@kit/ui-native'
import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

/** How far the add button sits over the bottom of the screen's safe part: clear of the tab bar. */
const ADD_BUTTON_LIFT = 68
const ADD_BUTTON_SIZE = 56

/** The four places in the app, on iOS' own tab bar, and the button that adds a transaction from any of them. */
export default function Tabs() {
  const { colors } = useTheme()
  const router = useRouter()
  const { bottom } = useSafeAreaInsets()
  // From an account's page, a new transaction starts on that account.
  const { accountId } = useGlobalSearchParams<{ accountId?: string }>()
  const onAccount = usePathname().startsWith('/accounts/') ? accountId : undefined
  return (
    <View style={styles.fill}>
      <NativeTabs tintColor={colors.accent}>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
          <NativeTabs.Trigger.Label>dashboard</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="accounts">
          <NativeTabs.Trigger.Icon sf={{ default: 'creditcard', selected: 'creditcard.fill' }} />
          <NativeTabs.Trigger.Label>accounts</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="plan">
          <NativeTabs.Trigger.Icon sf={{ default: 'chart.pie', selected: 'chart.pie.fill' }} />
          <NativeTabs.Trigger.Label>plan</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="more">
          <NativeTabs.Trigger.Icon sf={{ default: 'ellipsis.circle', selected: 'ellipsis.circle.fill' }} />
          <NativeTabs.Trigger.Label>more</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="add transaction"
        onPress={() => router.push(onAccount ? { pathname: '/add', params: { accountId: onAccount } } : '/add')}
        style={({ pressed }) => [styles.add, { bottom: bottom + ADD_BUTTON_LIFT, backgroundColor: colors.accent, opacity: pressed ? 0.85 : 1 }]}
      >
        <Text style={[styles.plus, { color: colors['on-accent'] }]}>+</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  add: {
    position: 'absolute',
    right: 20,
    width: ADD_BUTTON_SIZE,
    height: ADD_BUTTON_SIZE,
    borderRadius: ADD_BUTTON_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  plus: { fontSize: 34, lineHeight: 38, fontWeight: '400' },
})
