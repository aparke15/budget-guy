#!/bin/bash
# Puts the app's own code into an app that was built with SKIP_BUNDLING=1:
#
#   bash e2e/embed-js.sh <folder>
#
# The folder holds that .app. Xcode would do this at the end of a build. Doing it separately lets CI
# keep the native part, which takes most of the time and rarely changes. The settings that are built
# in (EXPO_PUBLIC_*) are read here, not when the native part is built.
set -euo pipefail
folder=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
app=$(ls -d "$folder"/*.app)
react_native=$(dirname "$(node --print "require.resolve('react-native/package.json')")")

# This is React Native's own script, given what Xcode and Expo's build phase give it.
export CONFIGURATION=Release PLATFORM_NAME=iphonesimulator
export CONFIGURATION_BUILD_DIR="$folder" UNLOCALIZED_RESOURCES_FOLDER_PATH="$(basename "$app")"
export PROJECT_ROOT="$PWD" ENTRY_FILE="$PWD/index.ts"
export CLI_PATH="$(node --print "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json')] })")" BUNDLE_COMMAND=export:embed
# The compiler that React Native pins, which is the one its Pods use: it has to match the Hermes in the app.
export HERMES_CLI_PATH="$(dirname "$(node --print "require.resolve('hermes-compiler/package.json', { paths: ['$react_native'] })")")/hermesc/osx-bin/hermesc"
rm -rf "$app/main.jsbundle" "$app/assets"
bash "$react_native/scripts/react-native-xcode.sh"
test -s "$app/main.jsbundle"

# What's inside changed, so it has to be signed again. The keychain refuses an app that isn't.
codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$app"
codesign --verify "$app"
