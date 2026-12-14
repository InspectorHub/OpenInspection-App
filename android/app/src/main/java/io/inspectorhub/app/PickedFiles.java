package io.inspectorhub.app;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Copies files the person picks into the app cache before the page sees them.
 *
 * The system photo picker hands the WebView a content URI whose backing can change before the page reads it. Chromium then
 * fails the read (ERR_UPLOAD_FILE_CHANGED, or a zero-byte File) and the photo is refused as unreadable, intermittently, on
 * emulators and devices alike. Nothing in the page can recover that File: every retry reads the same broken backing.
 * Copying the bytes here, as the picker result returns and its read grant is fresh, gives the page a plain file that
 * always reads. A copy that itself fails hands the original URI through, so the pick is never lost to the copying.
 * The copy runs off the main thread (a picked video can be hundreds of megabytes); the result is posted back to it.
 */
final class PickedFiles {

    private PickedFiles() {}

    /** Call from the activity after the bridge loads: replaces Capacitor's chrome client with the copying one. */
    static void install(MainActivity activity) {
        Bridge bridge = activity.getBridge();
        bridge.getWebView().setWebChromeClient(new CopyingClient(bridge, activity));
        prune(activity);
    }

    /** Day-old copies have long been read into the store; the cache need not keep them. */
    private static void prune(Context context) {
        File[] files = new File(context.getCacheDir(), "picked").listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - 24L * 60 * 60 * 1000;
        for (File file : files) {
            if (file.lastModified() < cutoff) file.delete();
        }
    }

    private static final class CopyingClient extends BridgeWebChromeClient {

        // One shared thread: activity recreation installs a fresh client, and the copies must not pile up threads.
        private static final ExecutorService COPIER = Executors.newSingleThreadExecutor();
        private static final Handler MAIN = new Handler(Looper.getMainLooper());

        private final Context context;

        CopyingClient(Bridge bridge, Context context) {
            super(bridge);
            this.context = context.getApplicationContext();
        }

        @Override
        public boolean onShowFileChooser(
            WebView webView,
            ValueCallback<Uri[]> filePathCallback,
            WebChromeClient.FileChooserParams fileChooserParams
        ) {
            return super.onShowFileChooser(
                webView,
                result ->
                    COPIER.execute(() -> {
                        Uri[] copied = copyAll(result);
                        MAIN.post(() -> filePathCallback.onReceiveValue(copied));
                    }),
                fileChooserParams
            );
        }

        private Uri[] copyAll(Uri[] result) {
            if (result == null) return null;
            Uri[] copied = new Uri[result.length];
            for (int i = 0; i < result.length; i++) {
                copied[i] = copyOne(result[i]);
            }
            return copied;
        }

        private Uri copyOne(Uri uri) {
            if (uri == null || !"content".equals(uri.getScheme())) return uri;
            File target = null;
            try {
                File dir = new File(context.getCacheDir(), "picked");
                if (!dir.isDirectory() && !dir.mkdirs()) return uri;
                target = new File(dir, freeName(dir, pickedName(uri)));
                try (
                    InputStream in = context.getContentResolver().openInputStream(uri);
                    OutputStream out = new FileOutputStream(target)
                ) {
                    if (in == null) throw new IOException("picker URI cannot be opened");
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                    }
                }
                return Uri.fromFile(target);
            } catch (IOException | RuntimeException e) {
                // A stale or unknown-authority URI can fail with a RuntimeException, not an IOException. Either way the
                // pick itself must survive: hand the original URI through and let the page's own refusal prompt run.
                if (target != null) target.delete();
                return uri;
            }
        }

        /** The name the page will see: the picked file's own, with an extension the type agrees with. */
        private String pickedName(Uri uri) {
            String name = displayName(uri);
            if (name == null || name.trim().isEmpty()) name = "picked";
            name = name.replaceAll("[/\\\\]", "_");
            if (!name.contains(".")) {
                String extension = extensionOf(uri);
                if (extension != null) name = name + "." + extension;
            }
            return name;
        }

        private String freeName(File dir, String name) {
            if (!new File(dir, name).exists()) return name;
            int dot = name.lastIndexOf('.');
            String stem = dot > 0 ? name.substring(0, dot) : name;
            String suffix = dot > 0 ? name.substring(dot) : "";
            for (int i = 1; ; i++) {
                String candidate = stem + " (" + i + ")" + suffix;
                if (!new File(dir, candidate).exists()) return candidate;
            }
        }

        private String displayName(Uri uri) {
            try (
                Cursor cursor = context
                    .getContentResolver()
                    .query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)
            ) {
                if (cursor != null && cursor.moveToFirst()) {
                    int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (column >= 0) return cursor.getString(column);
                }
            } catch (RuntimeException e) {
                // The name is a nicety; the copy does not depend on it.
            }
            return null;
        }

        private String extensionOf(Uri uri) {
            ContentResolver resolver = context.getContentResolver();
            String type = resolver.getType(uri);
            return type == null ? null : MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
        }
    }
}
