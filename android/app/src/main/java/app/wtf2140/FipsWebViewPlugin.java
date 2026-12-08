package app.wtf2140;

import android.webkit.WebSettings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Runtime switch for cleartext WebSockets, used by FIPS mesh relays.
 *
 * The app is served from https://localhost, so Capacitor configures the
 * WebView with mixed content blocked. A FIPS relay is necessarily ws://
 * (the mesh encrypts and authenticates the link itself), which Chromium
 * would otherwise refuse. This plugin lets the user opt in from Network
 * settings instead of enabling mixed content for every build.
 *
 * The cleartext permission itself is scoped to `.fips` in
 * res/xml/network_security_config.xml; this only controls Chromium's
 * mixed-content policy.
 */
@CapacitorPlugin(name = "FipsWebView")
public class FipsWebViewPlugin extends Plugin {

    @PluginMethod
    public void setAllowMixedContent(PluginCall call) {
        Boolean allow = call.getBoolean("allow");
        if (allow == null) {
            call.reject("allow is required");
            return;
        }

        getActivity().runOnUiThread(() -> {
            WebSettings settings = getBridge().getWebView().getSettings();
            settings.setMixedContentMode(
                allow
                    ? WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                    : WebSettings.MIXED_CONTENT_NEVER_ALLOW
            );
            JSObject result = new JSObject();
            result.put("allow", allow);
            call.resolve(result);
        });
    }
}
