package io.inspectorhub.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Before the upload plugin loads: it creates its channel with default importance, and an existing channel is never changed.
        // The same call installs the single upload notification and removes notifications a crashed run left behind.
        UploadShade.install(this);
        // The app's own plugin, registered before the bridge loads: the web side asks it whether
        // Firebase is configured in this build before it registers for push (PushConfigPlugin).
        registerPlugin(PushConfigPlugin.class);
        super.onCreate(savedInstanceState);
        // After the bridge loads, so its WebView exists: picked files are copied into the app cache before the page reads them.
        PickedFiles.install(this);
        EdgeToEdge.enable(this);
    }
}
