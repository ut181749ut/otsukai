package io.github.ut181749ut.otsukai;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.widget.Toast;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import org.json.JSONObject;

/**
 * 「共有 → おつかいAI」を受け取る見えない画面。
 * 写真を小さくして送る準備をしたら、すぐ閉じて元のアプリ(ショート動画など)に戻る。
 * 送信と結果待ちは裏(WorkManager)で行い、見つかったら［買う］付きの通知を出す。
 */
public class QuickShareActivity extends Activity {
    private static final int REQ_NOTIFY = 7;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        // 初回だけ通知の許可を聞く(Android 13 以降)。答えを待ってから続ける
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !getPreferences(MODE_PRIVATE).getBoolean("asked_notify", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("asked_notify", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
            return;
        }
        handle();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        handle();
    }

    private void handle() {
        Intent it = getIntent();
        final Uri uri = it.getParcelableExtra(Intent.EXTRA_STREAM);
        final String text = it.getStringExtra(Intent.EXTRA_TEXT);
        if (uri == null && (text == null || text.trim().isEmpty())) { finish(); return; }
        Toast.makeText(this, "おつかいAIが探しておきます", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            try {
                JSONObject j = new JSONObject();
                if (uri != null) {
                    Bitmap bmp = decode(uri, 1280);
                    if (bmp != null) {
                        j.put("image", jpegBase64(bmp, 1280, 82));
                        j.put("thumb", "data:image/jpeg;base64," + jpegBase64(bmp, 240, 60));
                    }
                }
                if (text != null) j.put("text", text.length() > 300 ? text.substring(0, 300) : text);
                File f = new File(getCacheDir(), "share-" + System.currentTimeMillis() + ".json");
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(j.toString().getBytes("UTF-8")); }
                OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(UploadWorker.class)
                        .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                        .setInputData(new Data.Builder().putString("file", f.getAbsolutePath()).build())
                        .build();
                WorkManager.getInstance(getApplicationContext()).enqueue(req);
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(this, "受け取れませんでした", Toast.LENGTH_SHORT).show());
            }
            runOnUiThread(this::finish);
        }).start();
    }

    // 大きな写真でもメモリを使いすぎないように、縮めながら読む
    private Bitmap decode(Uri uri, int max) throws Exception {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        try (InputStream in = getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(in, null, o); }
        int sample = 1;
        while (Math.max(o.outWidth, o.outHeight) / (sample * 2) >= max) sample *= 2;
        BitmapFactory.Options o2 = new BitmapFactory.Options();
        o2.inSampleSize = sample;
        try (InputStream in = getContentResolver().openInputStream(uri)) { return BitmapFactory.decodeStream(in, null, o2); }
    }

    private static String jpegBase64(Bitmap src, int max, int quality) {
        float s = Math.min(1f, (float) max / Math.max(src.getWidth(), src.getHeight()));
        Bitmap b = s < 1f ? Bitmap.createScaledBitmap(src, Math.round(src.getWidth() * s), Math.round(src.getHeight() * s), true) : src;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.JPEG, quality, out);
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }
}
