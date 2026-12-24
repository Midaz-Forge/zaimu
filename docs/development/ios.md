# iOS builds on Linux (xtool)

`bun ios build` produces an **unsigned IPA** against staging, meant to be signed by a sideloading tool. It needs no
Apple Developer Program membership. Status: the frontend step and the SwiftPM package are verified; compiling for iOS
and the IPA itself have not run yet, because that needs the Apple SDK.

macOS runners remain the CI path ([continuous delivery](cd.md#ios)). This local path exists so iOS builds do not depend
on paid macOS minutes if the repository becomes private.

## Build

Docker (or Podman) is the only requirement besides the repository's own.

```sh
bun ios setup
bun ios sdk ~/Downloads/Xcode.xip   # once; Xcode 27.1, from developer.apple.com/download/all (free Apple ID)
bun ios build                       # frontend/src-tauri/out/ios/xtool/Zaimu.ipa
```

`bun ios package` stops after generating the SwiftPM package, which works without the SDK.

The image holds Swift 6.4, Rust with `aarch64-apple-ios`, xtool 2.0.0-beta.5 and, from
[to-be-continuous/tauri](https://gitlab.ard.de/to-be-continuous/tauri) (LGPL-3.0, pinned commit, not vendored), the
`tauri-xtool` generator: Tauri has no `ios` subcommand on Linux, so it wraps the Rust static library, Tauri's Swift
API and the plugins' Swift packages in a SwiftPM package that xtool builds.

`setup`, `sdk` and `auth` are needed once per machine, not per project: the image, the SDK and any Apple credentials
are shared through the local `xtool-state` volume, and only the Rust target directory is separate per project.
Deleting the `.xip` after `sdk` is fine. They live only in that volume. Never bake them into the image,
upload them to a shared cache or commit them: Xcode's license forbids redistributing the SDK.

## Installing (sideload)

Sign and install the IPA with a sideloading tool such as Sideloadly (runs on Windows), AltStore or SideStore. With a
free Apple ID the app expires after 7 days, at most 3 sideloaded apps stay installed and **push notifications do not
work**: the build carries no `aps-environment` entitlement, which free accounts cannot sign.

## With the paid Developer Program

It adds year-long profiles, TestFlight and push. `bun ios auth` logs xtool in with an App Store Connect API key. Push
also needs the entitlement in the generated package (`appEntitlements` in `frontend/.tbc/ios-xtool.json`), the
`APNS_*` values in the staging secret and, for development-signed builds, an APNs sandbox backend. None of that is set
up yet.
