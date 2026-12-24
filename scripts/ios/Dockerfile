# xtool toolchain for iOS builds on Linux. It holds no Apple SDK and no credentials: Xcode's license forbids
# redistributing the SDK, so both live only in the local volume mounted at /state.
FROM swift:6.4-noble

ARG XTOOL_VERSION=2.0.0-beta.5
ARG XTOOL_SHA256=40f3e09574912254486c3f27456618409e7cb305b1997e59ddbe09b4f42f14b9

RUN apt-get update \
	&& DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates clang curl lld unzip zip \
	&& rm -rf /var/lib/apt/lists/*

RUN curl -fsSL -o /tmp/xtool.AppImage "https://github.com/xtool-org/xtool/releases/download/${XTOOL_VERSION}/xtool-x86_64.AppImage" \
	&& echo "${XTOOL_SHA256}  /tmp/xtool.AppImage" | sha256sum -c - \
	&& chmod +x /tmp/xtool.AppImage \
	&& (cd /opt && /tmp/xtool.AppImage --appimage-extract >/dev/null && mv squashfs-root xtool) \
	&& ln -s /opt/xtool/AppRun /usr/local/bin/xtool \
	&& rm /tmp/xtool.AppImage

ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo PATH=/opt/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --no-modify-path --profile minimal --target aarch64-apple-ios

ENV HOME=/state
WORKDIR /work
