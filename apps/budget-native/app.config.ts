/*
 * The app's settings are in app.json. This only changes them for the build the tests use (`E2E=1`):
 * it gets a name and an id of its own, so it installs beside the real app instead of over it. The
 * tests wipe the app they run, and what's in the real one may not have reached the server yet.
 */
interface Config {
  name?: string
  ios?: { bundleIdentifier?: string }
}

export default ({ config }: { config: Config }): Config =>
  process.env.E2E ? { ...config, name: `${config.name} tests`, ios: { ...config.ios, bundleIdentifier: `${config.ios?.bundleIdentifier}.e2e` } } : config
