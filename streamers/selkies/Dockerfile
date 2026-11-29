# The Selkies desktop image (experimental streamer — present, not the default).
#
# Built on LinuxServer's "webtop": Ubuntu + XFCE with Selkies (WebRTC/WebSocket streaming)
# already inside, serving on :3000, with NO inner login. Home is /config, user is uid 911
# — the SAME volume contract as the Guacamole desktop, so swapping the streamer keeps all
# apps and data. We add a browser + file manager + terminal so a fresh desktop is usable.
#
# Selkies runs inside this container, so this container must have internet (a known
# Selkies trade-off vs Guacamole, where the browser-facing helpers get none).
#
# Pulled from Docker Hub, not lscr.io: see docs/architecture.md §9 for why.
FROM docker.io/linuxserver/webtop:ubuntu-xfce

# A minimal, useful base set of apps into the image. More apps: the user installs into
# the encrypted home (proot-apps / portable apps — see the guide). The flatpak package
# below is a leftover the product does not use; drop it when this image is next touched.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      firefox-esr thunar xfce4-terminal flatpak \
 && rm -rf /var/lib/apt/lists/* || true

# Readiness gate (see the Guacamole desktop for the "cold desktop" race): ops waits for
# "healthy" before it marks the session running, so Caddy never proxies before Selkies is
# actually serving on :3000. Exercised for real by the weekly Selkies VPS e2e run.
HEALTHCHECK --interval=2s --timeout=4s --start-period=3s --retries=30 \
  CMD bash -c '(exec 3<>/dev/tcp/127.0.0.1/3000)'
