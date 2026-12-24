# iOS builds on Linux (xtool)

Status: the toolchain is ready; **no IPA can be built yet**. It needs the Apple SDK, an Apple login and the SwiftPM
package that wraps the app (see "What is missing").

macOS runners remain the CI path ([continuous delivery](cd.md#ios)). This local path exists so iOS builds do not depend
on paid macOS minutes if the repository becomes private. Scope for now: development-signed IPAs against staging.

## Setup

Docker (or Podman) is the only requirement. The image holds Swift 6.4, Rust with `aarch64-apple-ios` and
xtool 2.0.0-beta.5 (pinned by checksum).

```sh
bun ios setup
bun ios auth                        # API key mode, see below
bun ios sdk ~/Downloads/Xcode.xip   # Xcode 27.1, from developer.apple.com/download/all
bun ios doctor
```

The SDK and the Apple credentials live only in the local `zaimu-ios-state` volume. Never bake them into the image,
upload them to a shared cache or commit them: Xcode's license forbids redistributing the SDK.

## Apple account

Push notifications require the paid Apple Developer Program. Log in with an App Store Connect **Team Key** with the
App Manager role (Key ID, Issuer ID and the `.p8` file, placed somewhere under the repository only while logging in,
never committed). A development profile only installs on registered devices: add each iPhone's UDID in the developer
portal. Free Apple IDs cannot sign the push entitlement.

Development-signed builds use the APNs **sandbox**, so the backend they talk to must not set
`APNS_ENVIRONMENT=production`.

## What is missing

Tauri has no `ios` subcommand on Linux, so `tauri ios init`/`build` cannot run here. xtool builds SwiftPM packages and
Xcode projects, and only those can be signed into an IPA without a connected device (`xtool dev build --sign --ipa`).
The planned wrapper is a SwiftPM package that:

1. links the Rust static library built for `aarch64-apple-ios` (needs the SDK: `cc` build scripts call for it);
2. depends on Tauri's Swift API and the Swift packages of the plugins, which `tauri-build` only compiles on macOS;
3. supplies the `Info.plist` keys, URL scheme, icons and `aps-environment` entitlement that
   `frontend/src-tauri/ios-project.yml.hbs` supplies on macOS.

Nothing of it can be compiled or verified without the SDK.
