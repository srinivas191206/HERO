package com.ap.police.mesh;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.TimeUnit;

/**
 * WorkManager-backed reliable retry worker for pending HERO SOS queue items.
 * Survives app closure, process death, and Android Doze, and triggers immediately when network returns.
 */
public class HeroRelayWorker extends Worker {
    public static final String UNIQUE_WORK_NAME = "hero_sos_auto_relay_work";

    public HeroRelayWorker(@NonNull Context context, @NonNull WorkerParameters workerParams) {
        super(context, workerParams);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        if (!ctx.getSharedPreferences(HeroSmsRelayService.PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(HeroSmsRelayService.KEY_ENABLED, true)) {
            return Result.success();
        }

        int remaining = HeroSmsRelayService.drainQueueSynchronously(ctx);
        return remaining > 0 ? Result.retry() : Result.success();
    }

    public static void enqueue(Context context) {
        try {
            Constraints constraints = new Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build();

            OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(HeroRelayWorker.class)
                    .setConstraints(constraints)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                    .build();

            WorkManager.getInstance(context.getApplicationContext())
                    .enqueueUniqueWork(UNIQUE_WORK_NAME, ExistingWorkPolicy.REPLACE, req);
        } catch (Exception ignored) {
        }
    }

    public static void cancel(Context context) {
        try {
            WorkManager.getInstance(context.getApplicationContext()).cancelUniqueWork(UNIQUE_WORK_NAME);
        } catch (Exception ignored) {
        }
    }
}
