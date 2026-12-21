package io.inspectorhub.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.FirebaseApp;

/**
 * Whether this build can register for push at all.
 *
 * Firebase initialises itself from the resources the google-services
 * plugin generates out of android/app/google-services.json. A build
 * without that file (a fork, a local build, this repository before the
 * publisher's secret is set) has no Firebase app, and the push plugin's
 * register() then throws inside FirebaseMessaging.getInstance() — an
 * exception the Capacitor bridge rethrows, crashing the app. The web
 * side asks here first and only registers when the answer is yes;
 * otherwise push reports its registration-failed state and everything
 * else runs as usual.
 */
@CapacitorPlugin(name = "PushConfig")
public class PushConfigPlugin extends Plugin {

    @PluginMethod
    public void isConfigured(PluginCall call) {
        JSObject result = new JSObject();
        result.put("configured", !FirebaseApp.getApps(getContext()).isEmpty());
        call.resolve(result);
    }
}
