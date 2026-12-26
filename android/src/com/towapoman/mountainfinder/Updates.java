package com.towapoman.mountainfinder;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.util.Log;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.Signature;
import java.security.cert.CertificateFactory;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Updates over the air. update.zip holds the web part of the app (not the terrain) and a file
 * "version". It must be signed with the key that signed this APK. A new version is used from the
 * next start; one that does not start properly is dropped.
 */
class Updates {
    private static final String[] FROM = {
        "https://github.com/towapoman/mountain-finder/releases/latest/download/",
        "https://github.com/towapoman/mountain-finder-updates/releases/latest/download/"};
    private static final int LIMIT = 20_000_000;
    private final Context app;
    private final SharedPreferences prefs;
    private final int built;
    private final boolean debug;
    private File dir;      // files of the update in use, or null
    private int running;   // its number; the stored one may already be the next

    Updates(Context c) {
        app = c.getApplicationContext();
        prefs = app.getSharedPreferences("updates", Context.MODE_PRIVATE);
        debug = (app.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        int v = 0;
        try { v = app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionCode; } catch (Exception e) { /* cannot happen */ }
        built = v;
        int have = prefs.getInt("version", 0);
        if (have > 0 && prefs.getInt("proven", 0) != have && prefs.getInt("starts", 0) >= 2) {      // twice it never got to works()
            prefs.edit().putInt("bad", have).putInt("version", 0).putInt("starts", 0).commit();
            have = 0;
        }
        File d = folder(have);
        if (have > built && new File(d, "index.html").exists()) {
            dir = d;
            running = have;
            if (prefs.getInt("proven", 0) != have) prefs.edit().putInt("starts", prefs.getInt("starts", 0) + 1).commit();
        }
        File[] all = app.getFilesDir().listFiles();
        if (all != null) for (File f : all) if (f.getName().startsWith("www-") && !f.equals(dir)) delete(f);
    }

    int version() { return dir == null ? built : running; }

    void works() { if (dir != null) prefs.edit().putInt("proven", running).putInt("starts", 0).apply(); }

    InputStream open(String path) throws IOException {
        if (dir != null) {
            File f = new File(dir, path);
            if (inside(dir, f) && f.isFile()) return new FileInputStream(f);
        }
        return app.getAssets().open("www/" + path);
    }

    void check() {
        new Thread(() -> {
            File local = new File(app.getFilesDir(), "incoming.zip");      // for the tests
            if (debug && local.exists()) {
                try { install(read(new FileInputStream(local)), read(new FileInputStream(new File(app.getFilesDir(), "incoming.sig")))); }
                catch (Exception e) { Log.w("Updates", "refused: " + e); }
                return;
            }
            for (String base : FROM) {
                try {
                    int v = Integer.parseInt(new String(get(base + "update.version"), "UTF-8").trim());
                    if (v > Math.max(built, prefs.getInt("version", 0)) && v != prefs.getInt("bad", 0)) install(get(base + "update.zip"), get(base + "update.sig"));
                    return;
                } catch (Exception e) { Log.i("Updates", "nothing at " + base + ": " + e); }
            }
        }).start();
    }

    private void install(byte[] zip, byte[] sig) throws Exception {
        PackageInfo me = app.getPackageManager().getPackageInfo(app.getPackageName(), PackageManager.GET_SIGNATURES);
        Signature s = Signature.getInstance("SHA256withRSA");
        s.initVerify(CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(me.signatures[0].toByteArray())));
        s.update(zip);
        if (!s.verify(sig)) throw new IOException("wrong signature");
        File tmp = new File(app.getFilesDir(), "www-new");
        delete(tmp);
        int version = 0;
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(zip))) {
            for (ZipEntry e; (e = z.getNextEntry()) != null; ) {
                if (e.isDirectory()) continue;
                File f = new File(tmp, e.getName());
                if (!inside(tmp, f)) throw new IOException("bad path");
                byte[] b = read(z, false);
                if (e.getName().equals("version")) version = Integer.parseInt(new String(b, "UTF-8").trim());
                f.getParentFile().mkdirs();
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(b); }
            }
        }
        // the signed number counts: an old update cannot come back
        if (version <= Math.max(built, prefs.getInt("version", 0)) || version == prefs.getInt("bad", 0)) { delete(tmp); return; }
        File to = folder(version);
        delete(to);
        if (!tmp.renameTo(to)) throw new IOException("cannot store");
        prefs.edit().putInt("version", version).putInt("starts", 0).commit();
        Log.i("Updates", "ready: " + version);
    }

    private File folder(int v) { return new File(app.getFilesDir(), "www-" + v); }

    private static boolean inside(File d, File f) throws IOException { return f.getCanonicalPath().startsWith(d.getCanonicalPath() + File.separator); }

    private static byte[] get(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000); c.setReadTimeout(20000);
        try {
            if (c.getResponseCode() != 200) throw new IOException("answer " + c.getResponseCode());
            return read(c.getInputStream());
        } finally { c.disconnect(); }
    }

    private static byte[] read(InputStream in) throws IOException { return read(in, true); }

    private static byte[] read(InputStream in, boolean close) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[65536];
        for (int n; (n = in.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > LIMIT) throw new IOException("too big"); }
        if (close) in.close();
        return o.toByteArray();
    }

    private static void delete(File f) {
        File[] l = f.listFiles();
        if (l != null) for (File x : l) delete(x);
        f.delete();
    }
}
