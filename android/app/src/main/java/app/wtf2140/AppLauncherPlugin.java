package app.wtf2140;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens an allowlisted external Android app from the web layer.
 *
 * Added for Amber (the NIP-46 signer) because Amber does not register the
 * `nostrconnect://` scheme. The WebView cannot open another app's launcher
 * activity directly, so the login dialog copies the pairing URI to the
 * clipboard and asks this plugin to foreground Amber.
 *
 * Only the Amber packages are accepted: this is not a general-purpose intent
 * launcher. Calls never throw to JS for "not installed"; they resolve
 * `{ opened: false }` so the caller can show install instructions.
 */
@CapacitorPlugin(name = "AppLauncher")
public class AppLauncherPlugin extends Plugin {

    private static final String[] ALLOWED_PACKAGES = {
        "com.greenart7c3.nostrsigner",
        "com.greenart7c3.nostrsigner.offline",
        "com.greenart7c3.nostrsigner.debug"
    };

    private static boolean isAllowed(String packageName) {
        if (packageName == null) return false;
        for (String allowed : ALLOWED_PACKAGES) {
            if (allowed.equals(packageName)) return true;
        }
        return false;
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        String packageName = call.getString("packageName");
        if (!isAllowed(packageName)) {
            call.reject("Package not allowed", "PACKAGE_NOT_ALLOWED");
            return;
        }

        Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(packageName);
        JSObject result = new JSObject();
        if (launch == null) {
            result.put("opened", false);
            call.resolve(result);
            return;
        }

        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(launch);
            result.put("opened", true);
        } catch (Exception e) {
            result.put("opened", false);
        }
        call.resolve(result);
    }
}
