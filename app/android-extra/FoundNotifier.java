package io.github.ut181749ut.otsukai;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import java.io.InputStream;
import java.net.URL;
import java.text.NumberFormat;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** 「見つかりました」の通知。［買う］でお店の画面、［ほかの候補］でおつかいAIのリストを開く */
final class FoundNotifier {
    private static final String CH = "found";

    private static NotificationManager nm(Context c) {
        NotificationManager m = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && m.getNotificationChannel(CH) == null) {
            NotificationChannel ch = new NotificationChannel(CH, "見つかった商品", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("共有した写真の商品が見つかったときのお知らせ");
            m.createNotificationChannel(ch);
        }
        return m;
    }

    private static PendingIntent openApp(Context c, int req) {
        Intent i = new Intent(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(c, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static Notification.Builder base(Context c) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CH) : new Notification.Builder(c);
        int icon = c.getApplicationInfo().icon;
        return b.setSmallIcon(icon).setAutoCancel(true).setContentIntent(openApp(c, 1));
    }

    static void notifyFound(Context c, String id, JSONObject e) {
        JSONArray items = e.optJSONArray("items");
        JSONObject top = items != null && items.length() > 0 ? items.optJSONObject(0) : null;
        if (top == null) { notifyText(c, "見つかりませんでした", e.optString("summary", "")); return; }
        String name = e.optString("identified", top.optString("name"));
        String price = "¥" + NumberFormat.getNumberInstance(Locale.JAPAN).format(top.optLong("price"));
        String ship = top.isNull("postage_included") ? "" : top.optBoolean("postage_included") ? "(送料無料)" : "(送料別)";
        String title = ("exact".equals(top.optString("match")) ? "同じ商品がありました：" : "見つかりました：") + name;
        String text = top.optString("store") + " " + price + ship;

        Intent buy = new Intent(Intent.ACTION_VIEW, Uri.parse(top.optString("url")));
        buy.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent buyPi = PendingIntent.getActivity(c, id.hashCode(), buy, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Notification.Builder b = base(c)
                .setContentTitle(title)
                .setContentText(text)
                .addAction(new Notification.Action.Builder(null, "買う", buyPi).build())
                .addAction(new Notification.Action.Builder(null, "ほかの候補", openApp(c, 2)).build());
        Bitmap pic = load(top.optString("image"));
        if (pic != null) b.setLargeIcon(pic).setStyle(new Notification.BigPictureStyle().bigPicture(pic).setSummaryText(text));
        try { nm(c).notify(id.hashCode(), b.build()); } catch (SecurityException ignored) { }
    }

    static void notifyText(Context c, String title, String text) {
        try { nm(c).notify((int) (System.currentTimeMillis() % 100000), base(c).setContentTitle(title).setContentText(text).build()); }
        catch (SecurityException ignored) { }
    }

    private static Bitmap load(String url) {
        if (url == null || !url.startsWith("https://")) return null;
        try (InputStream in = new URL(url).openStream()) { return BitmapFactory.decodeStream(in); }
        catch (Exception e) { return null; }
    }

    private FoundNotifier() {}
}
