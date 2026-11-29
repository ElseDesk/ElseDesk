# The Guacamole desktop image.
#
# Built on LinuxServer's rdesktop image (Ubuntu + XFCE + xrdp + a working Firefox). We do
# NOT hand-roll our own ubuntu+xrdp image: an earlier hand-built attempt broke the browser
# and dropped file transfer; this base works (see docs/architecture.md §5.3).
#
# Volume contract: home is /config, user is "abc" (uid 911) — matches the encrypted volume
# and the Selkies (webtop) desktop, so swapping the streamer keeps data.
#
# We add ONE thing over the base: an internal SSH server so Guacamole can transfer files
# over SFTP (host→desktop drag-drop) — this image's xrdp is built without FUSE, so RDP
# drive redirection can't surface files, and SFTP is the clean route.
# Port 22 is NOT published; only guacd reaches it on the private network.
#
# Pulled from Docker Hub, not lscr.io: see docs/architecture.md §9 for why.
FROM docker.io/linuxserver/rdesktop:ubuntu-xfce

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-server \
 && rm -rf /var/lib/apt/lists/*

# LinuxServer's s6 init runs everything in /custom-cont-init.d at startup. This one sets
# the RDP/SFTP account password (from env) and starts sshd.
COPY custom-cont-init.d/10-elsedesk-sshd /custom-cont-init.d/10-elsedesk-sshd
RUN chmod +x /custom-cont-init.d/10-elsedesk-sshd

# Readiness gate for the "cold desktop" race: ops waits for this to report "healthy"
# before it marks the session running, so guacd never dials before xrdp (3389) AND the
# SFTP sshd (22) are actually listening. bash's built-in /dev/tcp opens a TCP connection
# with no extra tool; the subshell closes the socket as it exits.
HEALTHCHECK --interval=2s --timeout=4s --start-period=2s --retries=30 \
  CMD bash -c '(exec 3<>/dev/tcp/127.0.0.1/3389) && (exec 3<>/dev/tcp/127.0.0.1/22)'
