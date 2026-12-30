package app.wtf2140;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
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

    /** GitHub release links this shell may open in the device browser. */
    private static final String RELEASES_PREFIX =
        "https://github.com/2140wtf/2140wtf/releases";

    private static boolean isAllowedReleaseUrl(String url) {
        if (url == null || url.contains("\n") || url.contains("\r")) return false;
        return url.equals(RELEASES_PREFIX) || url.startsWith(RELEASES_PREFIX + "/");
    }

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

    /**
     * Open a 2140.wtf GitHub release / APK URL in the device browser so an
     * installed APK can update itself. Only the project's release prefix is
     * accepted — this stays far narrower than a general URL launcher.
     */
    @PluginMethod
    public void openRelease(PluginCall call) {
        String url = call.getString("url");
        if (!isAllowedReleaseUrl(url)) {
            call.reject("URL not allowed", "URL_NOT_ALLOWED");
            return;
        }

        Intent launch = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(launch);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No browser available", "NO_BROWSER");
        }
    }
}
