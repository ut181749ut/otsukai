package io.github.ut181749ut.otsukai;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Data;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.File;
import java.nio.file.Files;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** 共有された写真をサーバーの「気になったものリスト」に送り、結果待ちを始める */
public class UploadWorker extends Worker {
    public UploadWorker(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    @NonNull
    @Override
    public Result doWork() {
        File f = new File(getInputData().getString("file"));
        try {
            JSONObject j = new JSONObject(new String(Files.readAllBytes(f.toPath()), "UTF-8"));
            j.put("device", OtsukaiApi.deviceId(getApplicationContext()));
            JSONObject r = new JSONObject(OtsukaiApi.post("/api/inbox/add", j.toString()));
            if (!r.optBoolean("ok")) {
                f.delete();
                FoundNotifier.notifyText(getApplicationContext(), "送れませんでした", r.optString("message", "時間をおいてもう一度共有してください"));
                return Result.failure();
            }
            f.delete();
            PollWorker.schedule(getApplicationContext(), r.getString("id"), 0, 20);
            return Result.success();
        } catch (Exception e) {
            if (getRunAttemptCount() >= 4) { f.delete(); return Result.failure(); }
            return Result.retry();
        }
    }
}
