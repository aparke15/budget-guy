// Before anything that reads them: a full URL implementation for the Supabase clients, and
// localStorage, kept in SQLite, for the session.
import 'react-native-url-polyfill/auto'
import 'expo-sqlite/localStorage/install'

import { registerRootComponent } from 'expo'
import { App } from './src/app.tsx'

registerRootComponent(App)
