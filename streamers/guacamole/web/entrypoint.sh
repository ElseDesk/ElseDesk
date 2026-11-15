#!/bin/sh
# Fail fast if the desktop-connection env is missing, then hand off to Guacamole's
# own start script. WHO may log in and WHAT they may open is decided by our auth
# extension (extensions/elsedesk-auth.jar) reading this same env — there is no
# user-mapping.xml and no GUAC_PASSWORD anymore.
set -eu

: "${GUAC_USER:?}" # the only Remote-User header value the extension accepts
: "${RDP_HOST:?}"
: "${RDP_USER:?}"
: "${RDP_PASSWORD:?}"

# Defense: Guacamole's file auth turns itself on if a user-mapping.xml merely EXISTS,
# and it would run next to our extension. Make sure none is lying around.
rm -f "$GUACAMOLE_HOME/user-mapping.xml"

# Hand off to Guacamole's own startup (builds its config from env, starts Tomcat).
# The script was renamed across versions: entrypoint.sh in 1.6+, start.sh in 1.5.x.
if [ -x /opt/guacamole/bin/entrypoint.sh ]; then
  exec /opt/guacamole/bin/entrypoint.sh
else
  exec /opt/guacamole/bin/start.sh
fi
