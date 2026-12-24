# xtool toolchain for iOS builds on Linux. It holds no Apple SDK and no credentials: Xcode's license forbids
# redistributing the SDK, so both live only in the local volume mounted at /state.
FROM swift:6.4-noble

ARG XTOOL_VERSION=2.0.0-beta.5
# Only its Tauri -> SwiftPM generator and iOS staticlib build are used (LGPL-3.0); fetched by commit, not vendored.
ARG TAURI_XTOOL_COMMIT=e3053dc486fc38f2d10b04ed2215e5346559f3bf
ARG XTOOL_SHA256=40f3e09574912254486c3f27456618409e7cb305b1997e59ddbe09b4f42f14b9

# clang, lld and llvm-ar come with the Swift image; the distribution's older clang would shadow them.
RUN apt-get update \
	&& DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends build-essential ca-certificates curl git python3 unzip zip \
	&& rm -rf /var/lib/apt/lists/*

RUN curl -fsSL -o /tmp/xtool.AppImage "https://github.com/xtool-org/xtool/releases/download/${XTOOL_VERSION}/xtool-x86_64.AppImage" \
	&& echo "${XTOOL_SHA256}  /tmp/xtool.AppImage" | sha256sum -c - \
	&& chmod +x /tmp/xtool.AppImage \
	&& (cd /opt && /tmp/xtool.AppImage --appimage-extract >/dev/null && mv squashfs-root xtool) \
	&& ln -s /opt/xtool/AppRun /usr/local/bin/xtool \
	&& rm /tmp/xtool.AppImage

RUN git init -q /tmp/tbc \
	&& git -C /tmp/tbc fetch -q --depth 1 https://gitlab.ard.de/to-be-continuous/tauri.git "${TAURI_XTOOL_COMMIT}" \
	&& git -C /tmp/tbc checkout -q FETCH_HEAD \
	&& python3 -m zipapp /tmp/tbc/tools/tauri-xtool -m tauri_xtool.cli:main -p "/usr/bin/env python3" -o /usr/local/bin/tauri-xtool \
	&& rm -rf /tmp/tbc

ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --no-modify-path --profile minimal --target aarch64-apple-ios

# xtool resolves the home directory from passwd and ignores HOME: without this, the SDK and the credentials are
# written inside the throwaway container instead of the volume.
RUN sed -i 's|^\(root:.*\):/root:|\1:/state:|' /etc/passwd && grep -q '^root:.*:/state:' /etc/passwd
ENV HOME=/state
WORKDIR /work
