package com.towapoman.mountainfinder;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.SizeF;
import android.view.View;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/** Shows the web app from the files inside the APK, or from a newer signed update (see Updates). */
public class MainActivity extends Activity {
    // Google reserves this name for apps that serve their own files; https makes camera and sensors work.
    private static final String HOST = "appassets.androidplatform.net";
    private static final String[] NEEDS = {Manifest.permission.CAMERA, Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
    private final List<Runnable> waiting = new ArrayList<>();
    private WebView web;
    private Updates updates;
    private int[] edges = new int[4];

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        updates = new Updates(this);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public double fov() { return cameraFov(); }
            @JavascriptInterface public void ready() { updates.works(); }
            @JavascriptInterface public int version() { return updates.version(); }
            @JavascriptInterface public void buzz(int ms) { MainActivity.this.buzz(Math.max(1, Math.min(200, ms))); }
            @JavascriptInterface public boolean save(String name, String jpeg) { return keep(name, jpeg) != null; }
            @JavascriptInterface public boolean share(String name, String jpeg) { return send(keep(name, jpeg)); }
            @JavascriptInterface public void settings() {
                startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null)));
            }
        }, "Phone");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return serve(r.getUrl()); }
            @Override public void onPageFinished(WebView v, String url) { tellEdges(); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (HOST.equals(r.getUrl().getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception e) { /* no browser */ }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest r) {
                List<String> give = new ArrayList<>();
                for (String x : r.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(x)) give.add(x);
                if (give.isEmpty() || !HOST.equals(r.getOrigin().getHost())) { r.deny(); return; }
                ask(() -> { if (has(Manifest.permission.CAMERA)) r.grant(give.toArray(new String[0])); else r.deny(); });
            }
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                ask(() -> cb.invoke(origin, has(Manifest.permission.ACCESS_COARSE_LOCATION), false));
            }
        });
        web.setBackgroundColor(0);
        setContentView(web);
        fillScreen();
        web.loadUrl("https://" + HOST + "/index.html");
        updates.check();
    }

    /** Draws behind the system bars and the camera hole, and tells the page how wide those edges are. */
    @SuppressWarnings("deprecation") private void fillScreen() {
        if (Build.VERSION.SDK_INT >= 28) getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);
        web.setOnApplyWindowInsetsListener((v, i) -> {
            edges = new int[] {i.getSystemWindowInsetTop(), i.getSystemWindowInsetRight(), i.getSystemWindowInsetBottom(), i.getSystemWindowInsetLeft()};
            tellEdges();
            // the keyboard still pushes the page up
            return i;
        });
    }

    private void tellEdges() {
        float d = getResources().getDisplayMetrics().density;
        String[] names = {"--st", "--sr", "--sb", "--sl"};
        StringBuilder js = new StringBuilder();
        for (int k = 0; k < 4; k++) js.append("document.documentElement.style.setProperty('").append(names[k]).append("','").append(Math.round(edges[k] / d)).append("px');");
        web.evaluateJavascript(js.toString(), null);
    }

    private void buzz(int ms) {
        Vibrator v = getSystemService(Vibrator.class);
        if (v != null && v.hasVibrator()) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
    }

    /** Puts a picture into Pictures/Mountain Finder. Android 10 and newer need no permission for that. */
    private Uri keep(String name, String jpeg) {
        if (Build.VERSION.SDK_INT < 29) return null;
        ContentValues c = new ContentValues();
        c.put(MediaStore.Images.Media.DISPLAY_NAME, name.replaceAll("[^A-Za-z0-9 ._-]", ""));
        c.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
        c.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Mountain Finder");
        Uri u = null;
        try {
            byte[] data = Base64.decode(jpeg, Base64.DEFAULT);
            u = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, c);
            if (u == null) return null;
            try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(data); }
            return u;
        } catch (Exception e) {
            if (u != null) getContentResolver().delete(u, null, null);
            return null;
        }
    }

    private boolean send(Uri u) {
        if (u == null) return false;
        Intent i = new Intent(Intent.ACTION_SEND).setType("image/jpeg").putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        i.setClipData(ClipData.newRawUri(null, u));
        startActivity(Intent.createChooser(i, null));
        return true;
    }

    private boolean has(String p) { return checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED; }

    /** Android allows one permission dialog at a time, so ask for camera and location together. */
    private void ask(Runnable then) {
        if (has(Manifest.permission.CAMERA) && has(Manifest.permission.ACCESS_FINE_LOCATION)) { then.run(); return; }
        waiting.add(then);
        if (waiting.size() == 1) requestPermissions(NEEDS, 1);
    }

    @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) {
        List<Runnable> now = new ArrayList<>(waiting);
        waiting.clear();
        for (Runnable x : now) x.run();
    }

    private WebResourceResponse serve(Uri u) {
        if (!HOST.equals(u.getHost())) return null;
        String path = u.getPath() == null ? "" : u.getPath().replaceFirst("^/+", "");
        if (path.isEmpty()) path = "index.html";
        String type = path.endsWith(".html") ? "text/html" : path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css"
            : path.endsWith(".json") || path.endsWith(".webmanifest") ? "application/json" : path.endsWith(".svg") ? "image/svg+xml"
            : path.endsWith(".png") ? "image/png" : path.endsWith(".webp") ? "image/webp" : path.endsWith(".woff2") ? "font/woff2" : "application/octet-stream";
        try {
            return new WebResourceResponse(type, type.startsWith("text") || type.endsWith("json") ? "utf-8" : null, updates.open(path));
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
        }
    }

    /** Real field of view of the main back camera across its long side, in degrees; 0 when unknown. */
    private double cameraFov() {
        try {
            CameraManager m = getSystemService(CameraManager.class);
            for (String id : m.getCameraIdList()) {
                CameraCharacteristics c = m.getCameraCharacteristics(id);
                Integer side = c.get(CameraCharacteristics.LENS_FACING);
                if (side == null || side != CameraCharacteristics.LENS_FACING_BACK) continue;
                float[] f = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
                SizeF size = c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
                if (f == null || f.length == 0 || size == null) return 0;
                return Math.toDegrees(2 * Math.atan(Math.max(size.getWidth(), size.getHeight()) / 2 / f[0]));
            }
        } catch (Exception e) { /* fall back to the usual value */ }
        return 0;
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.mfBack ? mfBack() : false", r -> { if (!"true".equals(r)) finish(); });
    }
    @Override protected void onPause() { web.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }
}
