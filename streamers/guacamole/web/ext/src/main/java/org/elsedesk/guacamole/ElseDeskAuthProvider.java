package org.elsedesk.guacamole;

import java.util.Collections;
import java.util.Map;
import javax.servlet.http.HttpServletRequest;
import org.apache.guacamole.GuacamoleException;
import org.apache.guacamole.GuacamoleServerException;
import org.apache.guacamole.net.auth.Credentials;
import org.apache.guacamole.net.auth.simple.SimpleAuthenticationProvider;
import org.apache.guacamole.protocol.GuacamoleConfiguration;

/**
 * ElseDesk's whole Guacamole auth story, in one class.
 *
 * Guacamole asks its auth extensions two things: "may this request log in?" and
 * "which connections does it get?". We answer both from two facts we control:
 *
 *  - WHO: the request must carry the trusted Remote-User header. Only Caddy can set
 *    it (a plain set REPLACES any client-sent value), and Caddy sets it only after
 *    the gate approved the session. Guacamole is reachable only through Caddy
 *    (internal networks, no published port), so the header IS the authorization.
 *  - WHAT: the single RDP connection to our desktop, built from the same env vars
 *    the compose file already carries. No user-mapping.xml, no database, no
 *    GUAC_PASSWORD, and no token in any URL.
 *
 * Returning null means "no access" — and since this is the ONLY auth extension
 * loaded, null is a failed login. Fail closed.
 *
 * The web app completes the story by itself: whenever it has no valid session it
 * POSTs empty credentials; the header authenticates that invisibly; with exactly
 * one connection the app auto-connects. So reloads, a typed "/", and even a
 * Guacamole restart under an open tab all recover without any visible login.
 */
public class ElseDeskAuthProvider extends SimpleAuthenticationProvider {

    /** The header Caddy injects on every proxied request (see infra/caddy/Caddyfile). */
    private static final String TRUSTED_HEADER = "Remote-User";

    @Override
    public String getIdentifier() {
        return "elsedesk";
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return (value == null || value.isEmpty()) ? fallback : value;
    }

    private static String requireEnv(String name) throws GuacamoleException {
        String value = System.getenv(name);
        if (value == null || value.isEmpty())
            throw new GuacamoleServerException("elsedesk-auth: missing env var " + name);
        return value;
    }

    @Override
    public Map<String, GuacamoleConfiguration> getAuthorizedConfigurations(Credentials credentials)
            throws GuacamoleException {

        // No trusted header, or not the expected user -> no access. The value is not a
        // secret (it names a user, the gate did the real password check), so a plain
        // equality check is enough.
        HttpServletRequest request = credentials.getRequest();
        String user = (request == null) ? null : request.getHeader(TRUSTED_HEADER);
        if (user == null || !user.equals(env("GUAC_USER", "elsedesk")))
            return null;

        // Cosmetic: lets Guacamole's UI show who is signed in.
        credentials.setUsername(user);

        // The one connection — a 1:1 port of what user-mapping.xml used to say.
        GuacamoleConfiguration config = new GuacamoleConfiguration();
        config.setProtocol("rdp");
        config.setParameter("hostname", requireEnv("RDP_HOST"));
        config.setParameter("port", env("RDP_PORT", "3389"));
        config.setParameter("username", requireEnv("RDP_USER"));
        config.setParameter("password", requireEnv("RDP_PASSWORD"));
        config.setParameter("security", "any");
        config.setParameter("ignore-cert", "true");
        config.setParameter("resize-method", "display-update");
        config.setParameter("enable-wallpaper", "true");
        config.setParameter("enable-full-window-drag", "true");
        config.setParameter("enable-font-smoothing", "true");
        config.setParameter("enable-theming", "true");
        // File transfer (host->desktop drag-drop) over SFTP: Guacamole opens an SSH
        // connection to the desktop and drops uploads into ~/Desktop. (This desktop's
        // xrdp has no FUSE, so RDP drive redirection can't surface files.)
        config.setParameter("enable-sftp", "true");
        config.setParameter("sftp-hostname", requireEnv("RDP_HOST"));
        config.setParameter("sftp-port", "22");
        config.setParameter("sftp-username", requireEnv("RDP_USER"));
        config.setParameter("sftp-password", requireEnv("RDP_PASSWORD"));
        config.setParameter("sftp-root-directory", "/config");
        config.setParameter("sftp-directory", "/config/Desktop");

        // Neutral fallback: the connection name becomes the browser-tab title (stealth).
        return Collections.singletonMap(env("CONN_NAME", "Desktop"), config);
    }
}
