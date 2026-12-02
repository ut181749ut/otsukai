package io.github.ut181749ut.otsukai;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;

/** おつかいAIのサーバーとのやりとりと、端末IDの管理(アプリの画面側と同じ保存場所を使う) */
final class OtsukaiApi {
    static final String BASE = "__OTSUKAI_API__";
    // @capacitor/preferences と同じ保存場所・キー。画面側(JS)からも同じ端末IDが読める
    private static final String PREFS = "CapacitorStorage";
    private static final String KEY = "otsukai.device";

    static synchronized String deviceId(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String id = p.getString(KEY, null);
        if (id == null || id.length() < 16) {
            byte[] b = new byte[18];
            new SecureRandom().nextBytes(b);
            StringBuilder sb = new StringBuilder("d");
            for (byte x : b) sb.append(String.format("%02x", x));
            id = sb.toString();
            p.edit().putString(KEY, id).apply();
        }
        return id;
    }

    static String post(String path, String json) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + path).openConnection();
        c.setRequestMethod("POST");
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setDoOutput(true);
        c.setRequestProperty("content-type", "application/json");
        try (OutputStream o = c.getOutputStream()) { o.write(json.getBytes(StandardCharsets.UTF_8)); }
        return read(c);
    }

    static String get(String path) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + path).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        return read(c);
    }

    private static String read(HttpURLConnection c) throws Exception {
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while (in != null && (n = in.read(buf)) > 0) out.write(buf, 0, n);
        String s = out.toString("UTF-8");
        if (code >= 500) throw new Exception("HTTP " + code);
        return s;
    }

    private OtsukaiApi() {}
}
