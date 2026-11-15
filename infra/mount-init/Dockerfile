# A tiny one-shot that prepares the encrypted-data directory as a SHARED mount, so a
# gocryptfs mount ops makes inside its container becomes visible to the desktop
# container (the mount-propagation trick the whole encryption design rests on).
#
# It enters the host's mount namespace (nsenter into PID 1) and runs a fixed few lines,
# then exits. It is the one place that is briefly root-on-host; see SECURITY.md. On a
# real Linux host, setup can do this host-side instead and this container becomes a
# harmless no-op.
#
# Alpine's busybox already provides nsenter; after entering the host mount namespace the
# host's own `mount` is used, so no extra packages (and no network) are needed to build.
FROM alpine:3.22
COPY prepare.sh /usr/local/bin/prepare.sh
RUN chmod +x /usr/local/bin/prepare.sh
ENTRYPOINT ["/usr/local/bin/prepare.sh"]
