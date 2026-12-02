package io.github.ut181749ut.otsukai;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** サーバーが探し終わるのを待ち、終わったら通知を出す(15秒ごと、最大で約4分) */
public class PollWorker extends Worker {
    private static final int MAX_TRIES = 16;

    public PollWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    static void schedule(Context c, String id, int tries, long delaySec) {
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(PollWorker.class)
                .setInitialDelay(delaySec, TimeUnit.SECONDS)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setInputData(new Data.Builder().putString("id", id).putInt("tries", tries).build())
                .build();
        WorkManager.getInstance(c).enqueue(req);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        String id = getInputData().getString("id");
        int tries = getInputData().getInt("tries", 0);
        try {
            String dev = OtsukaiApi.deviceId(c);
            JSONObject r = new JSONObject(OtsukaiApi.get("/api/inbox/item?device=" + dev + "&id=" + id));
            JSONObject e = r.optJSONObject("entry");
            String status = e == null ? "gone" : e.optString("status");
            if ("pending".equals(status)) {
                if (tries + 1 < MAX_TRIES) schedule(c, id, tries + 1, 15);
                return Result.success();
            }
            if ("found".equals(status)) FoundNotifier.notifyFound(c, id, e);
            else if ("not_found".equals(status)) FoundNotifier.notifyText(c, "見つかりませんでした", e.optString("summary", "おつかいAIを開くと、送った写真を確かめられます"));
            else if ("error".equals(status)) FoundNotifier.notifyText(c, "うまく探せませんでした", "おつかいAIを開いて、もう一度試してください");
            return Result.success();
        } catch (Exception ex) {
            if (tries + 1 < MAX_TRIES) schedule(c, id, tries + 1, 20);
            return Result.success();
        }
    }
}
