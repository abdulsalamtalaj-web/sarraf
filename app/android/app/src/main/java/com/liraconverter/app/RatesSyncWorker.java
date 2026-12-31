package com.liraconverter.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * مهمة خلفية أصلية عبر WorkManager تعمل كل 15 دقيقة تلقائياً (وعند ضغط ↻ على أي ويدجت):
 * 1) تجلب أحدث الأسعار (من الخادم المركزي أو مباشرة من تلغرام) وتحدّث جميع الويدجتات فوراً.
 * 2) تفحص version.json كل 6 ساعات وترسل إشعاراً تلقائياً لكل المستخدمين عند صدور تحديث جديد!
 */
public class RatesSyncWorker extends Worker {
    private static final String TAG = "SarrafSync";
    public static final String WORK_NAME = "sarraf_rates_bg_sync";
    public static final String WORK_NOW = "sarraf_rates_now";
    private static final String VERSION_URL = "https://abdulsalamtalaj-web.github.io/sarraf/version.json";
    private static final String UPDATE_CHANNEL = "updates";
    private static final int UPDATE_NOTIFY_ID = 980;
    private static final long UPDATE_CHECK_INTERVAL_MS = 6L * 3600_000L;

    public RatesSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    public static void ensureScheduled(Context c) {
        try {
            Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
            PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(RatesSyncWorker.class, 15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
                .build();
            WorkManager.getInstance(c.getApplicationContext())
                .enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, req);
        } catch (Exception e) {
            Log.w(TAG, "schedule failed", e);
        }
    }

    /** تشغيل فوري عند ضغط زر ↻ على أي ويدجت */
    public static void requestRefresh(Context c, boolean manual) {
        try {
            Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
            Data data = new Data.Builder().putBoolean("manual", manual).build();
            OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(RatesSyncWorker.class)
                .setConstraints(constraints)
                .setInputData(data)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
                .build();
            WorkManager.getInstance(c.getApplicationContext())
                .enqueueUniqueWork(WORK_NOW, manual ? ExistingWorkPolicy.REPLACE : ExistingWorkPolicy.KEEP, req);
        } catch (Exception e) {
            Log.w(TAG, "immediate refresh failed", e);
        }
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        try {
            boolean manual = getInputData().getBoolean("manual", false);
            JSONObject cur = SarrafData.runnerJson(c, "lastRates");
            long curFetched = cur != null && SarrafData.isSaneRates(cur) ? SarrafData.parseIso(cur.optString("fetched", null)) : 0;
            // في الفحص الدوري (غير اليدوي): إذا تم جلب نشرة صالحة قبل أقل من 10 دقائق لا نكرر الضغط على المصادر
            boolean needFetch = (manual || SarrafData.hasAnyWidget(c))
                && RatePolicy.needsFetch(System.currentTimeMillis(), curFetched, manual);
            boolean ok = !needFetch;
            if (needFetch) {
                JSONObject settings = SarrafData.runnerJson(c, "settings");
                String apiUrl = settings == null ? "" : settings.optString("apiUrl", "").trim();
                if (apiUrl.startsWith("https://")) {
                    try { ok = fetchFromWorker(c, apiUrl, manual); } catch (Exception e) { Log.w(TAG, "worker fetch err", e); }
                }
                if (!ok) {
                    try { ok = fetchDirectFallback(c, settings, manual); } catch (Exception e) { Log.w(TAG, "direct fallback err", e); }
                }
            }
            if (isStopped()) return Result.failure();
            if (needFetch) {
                long now = System.currentTimeMillis();
                SarrafData.prefs(c).edit().putLong("failedAt", ok ? 0 : now)
                    .putLong("widgetCheckAt", now).apply();
            }
            RatesWidget.updateAll(c);
            // فحص التحديثات الجديدة وإرسال إشعار لكل المستخدمين عند صدور إصدار أحدث
            if (!manual && !c.getPackageName().endsWith(".preview")) checkNewVersionAndNotify(c);
            return ok ? Result.success() : retryOrFinish();
        } catch (Exception e) {
            Log.w(TAG, "bg sync failed", e);
            try { RatesWidget.updateAll(c); } catch (Exception ignored) { }
            return retryOrFinish();
        }
    }

    private Result retryOrFinish() {
        // Two extra attempts; periodic work remains scheduled after failure.
        return getRunAttemptCount() < 2 ? Result.retry() : Result.failure();
    }

    private String httpGet(String urlStr) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(urlStr).openConnection();
        try {
            con.setUseCaches(false);
            con.setConnectTimeout(4500);
            con.setReadTimeout(6000);
            con.setRequestProperty("Cache-Control", "no-cache");
            con.setRequestProperty("User-Agent", "Mozilla/5.0 (compatible; Sarraf/3.5)");
            int code = con.getResponseCode();
            if (code != 200) throw new Exception("HTTP " + code);
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(con.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    if (isStopped() || Thread.currentThread().isInterrupted() || sb.length() + line.length() > 2_000_000)
                        throw new java.io.IOException("Cancelled or oversized response");
                    sb.append(line).append('\n');
                }
            }
            return sb.toString();
        } finally {
            con.disconnect();
        }
    }

    private boolean saveFreshRates(Context c, JSONObject fresh) {
        try {
            if (fresh.optInt("parser_v") != SarrafData.PARSER_VERSION) return false;
            if (isStopped() || fresh.optBoolean("stale_fallback") || !SarrafData.isSaneRates(fresh)) return false;
            JSONObject prev = SarrafData.runnerJson(c, "lastRates");
            if (prev != null && !SarrafData.isSaneRates(prev)) {
                prev = null; // تجاهل وتطهير أي كاش قديم مسموم
            }
            long newPost = SarrafData.parseIso(fresh.optString("post_time", null));
            long prevPost = prev == null ? 0 : SarrafData.parseIso(prev.optString("post_time", null));
            if (!RatePolicy.acceptPost(prevPost, newPost, System.currentTimeMillis())) return false;
            if (prev != null) {
                // توقيت الذهب مستقل عن وقت نشرة العملات.
                JSONObject oldGold = prev.optJSONObject("gold");
                JSONObject newGold = fresh.optJSONObject("gold");
                if (oldGold != null && newGold != null && SarrafData.parseIso(oldGold.optString("post_time"))
                        > SarrafData.parseIso(newGold.optString("post_time"))) fresh.put("gold", oldGold);
                if (fresh.isNull("gold") && prev.has("gold")) {
                    JSONObject prevGold = prev.optJSONObject("gold");
                    if (prevGold != null && !"gold-api".equals(prevGold.optString("source"))) {
                        fresh.put("gold", prevGold);
                    }
                }
                // إعادة حساب عملات الحوالات من per_usd × سعر الدولار الجديد (لا ننسخ أرقاماً قديمة متعارضة أبداً!)
                if (fresh.isNull("remit") && prev.has("remit")) {
                    JSONObject prevRemit = prev.optJSONObject("remit");
                    JSONObject curUsd = fresh.optJSONObject("usd_syp");
                    if (prevRemit != null && curUsd != null) {
                        double ub = curUsd.optDouble("buy", Double.NaN), us = curUsd.optDouble("sell", Double.NaN);
                        JSONObject calcRemit = new JSONObject();
                        String[] rKeys = { "sar_syp", "aed_syp", "kwd_syp", "jod_syp" };
                        for (String rk : rKeys) {
                            JSONObject item = prevRemit.optJSONObject(rk);
                            if (item == null) continue;
                            double perUsd = item.optDouble("per_usd", Double.NaN);
                            if (!Double.isNaN(perUsd) && perUsd > 0 && !Double.isNaN(ub) && !Double.isNaN(us)) {
                                JSONObject ni = new JSONObject();
                                ni.put("buy", Math.round((ub / perUsd) * 10000.0) / 10000.0);
                                ni.put("sell", Math.round((us / perUsd) * 10000.0) / 10000.0);
                                ni.put("per_usd", perUsd);
                                calcRemit.put(rk, ni);
                            }
                        }
                        if (calcRemit.length() > 0) fresh.put("remit", calcRemit);
                    }
                }
                if (prev.has("usd_syp")) {
                    JSONObject prevUsd = prev.optJSONObject("usd_syp");
                    JSONObject curUsd = fresh.optJSONObject("usd_syp");
                    if (prevUsd != null && curUsd != null
                        && (prevUsd.optDouble("buy") != curUsd.optDouble("buy") || prevUsd.optDouble("sell") != curUsd.optDouble("sell"))) {
                        SarrafData.prefs(c).edit().putString("prevBgUsd", prevUsd.toString()).apply();
                    }
                }
            }
            return SarrafData.saveLatest(c, fresh);
        } catch (Exception e) {
            Log.w(TAG, "saveFreshRates failed", e);
            return false;
        }
    }

    private boolean fetchFromWorker(Context c, String apiUrl, boolean manual) throws Exception {
        String sep = apiUrl.contains("?") ? "&" : "?";
        String tok = manual ? ("_t=" + System.currentTimeMillis()) : ("_b=" + (System.currentTimeMillis() / 30_000L));
        JSONObject fresh = new JSONObject(httpGet(apiUrl + sep + "bg=1&" + tok));
        if (!fresh.has("usd_syp")) return false;
        return saveFreshRates(c, fresh);
    }

    /** جلب احتياطي مباشر من قنوات تلغرام (العملات + الذهب من النشرة نفسها، بلا البورصة العالمية) */
    // Same JS, channel list and validation as foreground and notifications.
    // Run on WorkManager's worker thread. No duplicate native market parser.
    private boolean fetchDirectFallback(Context c, JSONObject settings, boolean manual) throws Exception {
        JSONObject result=runMarketTask(c,"widgetFetch");
        return result != null && result.has("usd_syp") && saveFreshRates(c,result);
    }
    static synchronized JSONObject runMarketTask(Context c,String event) throws Exception {
        io.ionic.backgroundrunner.plugin.BackgroundRunner engine =
            new io.ionic.backgroundrunner.plugin.BackgroundRunner(c);
        io.ionic.backgroundrunner.plugin.RunnerConfig config = new io.ionic.backgroundrunner.plugin.RunnerConfig(
            SarrafData.RUNNER_PREFS, "runners/daily.js", false, false, event, 0);
        engine.start();
        try {
            JSONObject result = kotlinx.coroutines.BuildersKt.<JSONObject>runBlocking(
                kotlin.coroutines.EmptyCoroutineContext.INSTANCE,
                (scope, continuation) -> engine.execute(c, config, new JSONObject(), null, continuation));
            return result;
        } finally {
            engine.shutdown();
        }
    }

    private void checkNewVersionAndNotify(Context c) {
        try {
            long lastCheck = SarrafData.prefs(c).getLong("lastUpdCheckAt", 0);
            // تشتيت عشوائي (0-30 دقيقة لكل جهاز) + نافذة CDN 15 دقيقة حتى يتحمّل GitHub Pages عشرات الآلاف من المستخدمين
            long jitter = SarrafData.prefs(c).getLong("updJitterMs", -1);
            if (jitter < 0) {
                jitter = (long) (Math.random() * 30L * 60_000L);
                SarrafData.prefs(c).edit().putLong("updJitterMs", jitter).apply();
            }
            if (System.currentTimeMillis() - lastCheck < UPDATE_CHECK_INTERVAL_MS + jitter) return;
            SarrafData.prefs(c).edit().putLong("lastUpdCheckAt", System.currentTimeMillis()).apply();

            long bucket = System.currentTimeMillis() / (15L * 60_000L);
            JSONObject v = new JSONObject(httpGet(VERSION_URL + "?t=" + bucket));
            long remoteVc = v.optLong("versionCode", 0);
            long myVc = PackageInfoCompat.getLongVersionCode(c.getPackageManager().getPackageInfo(c.getPackageName(), 0));
            if (remoteVc <= myVc) return;

            long lastNotifiedVc = SarrafData.prefs(c).getLong("lastNotifiedVc", 0);
            if (lastNotifiedVc == remoteVc) return;

            String verName = v.optString("versionName", "");
            String notes = v.optString("notes", "تحسينات وإصلاحات جديدة لتطبيق صرّاف.").trim();
            if (notes.length() > 160) notes = notes.substring(0, 160) + "…";

            if (Build.VERSION.SDK_INT >= 26) {
                NotificationManager nm = c.getSystemService(NotificationManager.class);
                if (nm != null && nm.getNotificationChannel(UPDATE_CHANNEL) == null) {
                    NotificationChannel ch = new NotificationChannel(UPDATE_CHANNEL, "تحديثات صرّاف", NotificationManager.IMPORTANCE_HIGH);
                    ch.setDescription("تنبيه عند صدور إصدار جديد من تطبيق صرّاف");
                    nm.createNotificationChannel(ch);
                }
            }

            Intent open = new Intent(c, MainActivity.class);
            open.putExtra("openUpdate", true);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(c, UPDATE_NOTIFY_ID, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            NotificationCompat.Builder b = new NotificationCompat.Builder(c, UPDATE_CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_sarraf)
                .setColor(0xFFF5C542)
                .setContentTitle("✨ إصدار جديد من صرّاف " + verName)
                .setContentText("عرض تفاصيل الإصدار الجديد")
                .setStyle(new NotificationCompat.BigTextStyle().bigText(notes + "\n\nاضغط لعرض تفاصيل الإصدار ورابط التنزيل."))
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(pi);

            try {
                NotificationManagerCompat.from(c).notify(UPDATE_NOTIFY_ID, b.build());
                SarrafData.prefs(c).edit().putLong("lastNotifiedVc", remoteVc).apply();
            } catch (SecurityException ignored) { }
        } catch (Exception e) {
            Log.w(TAG, "update check failed", e);
        }
    }
}
