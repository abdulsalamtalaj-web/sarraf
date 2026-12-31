package com.liraconverter.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/** ويدجت 4×2 احترافية: جدول السوق مع حركة الشراء مع زر تحديث فوري */
public class RatesWidget extends AppWidgetProvider {

    public static final String ACTION_REFRESH = "com.liraconverter.app.WIDGET_REFRESH";

    /** تحديث كل الويدجتات معاً */
    public static void updateAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] big = m.getAppWidgetIds(new ComponentName(c, RatesWidget.class));
        if (big != null && big.length > 0) render(c, m, big, false);
        int[] small = m.getAppWidgetIds(new ComponentName(c, RatesWidgetSmall.class));
        if (small != null && small.length > 0) RatesWidgetSmall.render(c, m, small, false);
        int[] bar = m.getAppWidgetIds(new ComponentName(c, RatesWidgetBar.class));
        if (bar != null && bar.length > 0) RatesWidgetBar.render(c, m, bar, false);
        int[] full = m.getAppWidgetIds(new ComponentName(c, RatesWidgetFull.class));
        if (full != null && full.length > 0) RatesWidgetFull.render(c, m, full, false);
        int[] converter = m.getAppWidgetIds(new ComponentName(c, ConverterWidget.class));
        if (converter != null && converter.length > 0) ConverterWidget.render(c, m, converter, false);
    }

    /** إظهار حالة "جاري التحديث…" على جميع الويدجتات فوراً عند ضغط ↻ */
    public static void showRefreshingAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] big = m.getAppWidgetIds(new ComponentName(c, RatesWidget.class));
        if (big != null && big.length > 0) render(c, m, big, true);
        int[] small = m.getAppWidgetIds(new ComponentName(c, RatesWidgetSmall.class));
        if (small != null && small.length > 0) RatesWidgetSmall.render(c, m, small, true);
        int[] bar = m.getAppWidgetIds(new ComponentName(c, RatesWidgetBar.class));
        if (bar != null && bar.length > 0) RatesWidgetBar.render(c, m, bar, true);
        int[] full = m.getAppWidgetIds(new ComponentName(c, RatesWidgetFull.class));
        if (full != null && full.length > 0) RatesWidgetFull.render(c, m, full, true);
        int[] converter = m.getAppWidgetIds(new ComponentName(c, ConverterWidget.class));
        if (converter != null && converter.length > 0) ConverterWidget.render(c, m, converter, true);
    }

    static PendingIntent openApp(Context c, int req) {
        Intent open = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (open == null) return null;
        return PendingIntent.getActivity(c, req, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static PendingIntent refreshIntent(Context c, Class<?> provider, int req) {
        Intent i = new Intent(c, provider).setAction(ACTION_REFRESH);
        return PendingIntent.getBroadcast(c, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void handleRefreshClick(Context c) {
        if (!SarrafData.isNetworkAvailable(c)) {
            RatesSyncWorker.requestRefresh(c, true); // WorkManager waits for a connection.
            updateAll(c); // بلا نت: لا نترك الويدجت عالقة على "جاري التحديث…"
            return;
        }
        showRefreshingAll(c);
        RatesSyncWorker.requestRefresh(c, true);
    }

    static void render(Context c, AppWidgetManager m, int[] ids, boolean refreshing) {
        SarrafData.runner(c).edit().putString("widgetOn", "true").apply();
        SarrafData.Snapshot s = SarrafData.latest(c);
        WidgetHistory history = WidgetHistory.read(c, s);
        String arrow = s == null ? "" : s.usdDir > 0 ? "▲" : s.usdDir < 0 ? "▼" : "";
        String delta=history.change();
        if(!delta.isEmpty())arrow=delta;
        int arrowColor = c.getColor((!delta.isEmpty()?delta.startsWith("-"):s != null && s.usdDir < 0) ? R.color.widget_down : R.color.widget_up);

        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_rates);
            history.bind(c, v, R.id.w_usd_trace, "usd");
            history.bind(c, v, R.id.w_eur_trace, "eur");
            history.bind(c, v, R.id.w_try_trace, "try");
            v.setTextViewText(R.id.w_time, refreshing ? "جاري التحديث…" : SarrafData.widgetTimeLabel(c, s, false));
            v.setTextViewText(R.id.w_usd_arrow, arrow);
            v.setContentDescription(R.id.w_usd_arrow,"تغيّر الشراء منذ أول قراءة متاحة خلال 24 ساعة "+delta);
            v.setTextColor(R.id.w_usd_arrow, arrowColor);

            v.setTextViewText(R.id.w_usd_b, s == null ? "—" : SarrafData.fmt(s.usdBuy, 2));
            v.setTextViewText(R.id.w_usd_s, s == null ? "—" : SarrafData.fmt(s.usdSell, 2));
            v.setTextViewText(R.id.w_try_b, s == null ? "—" : SarrafData.fmt(s.tryBuy, 2));
            v.setTextViewText(R.id.w_try_s, s == null ? "—" : SarrafData.fmt(s.trySell, 2));
            v.setTextViewText(R.id.w_eur_b, s == null ? "—" : SarrafData.fmt(s.eurBuy, 2));
            v.setTextViewText(R.id.w_eur_s, s == null ? "—" : SarrafData.fmt(s.eurSell, 2));

            v.setTextViewText(R.id.w_gold_usd, s == null ? "—" : SarrafData.fmtUsd(s.g21Usd, 1));
            v.setTextViewText(R.id.w_gold_syp, (s == null || Double.isNaN(s.g21Syp)) ? "بالدولار" : (SarrafData.fmt(s.g21Syp, 0) + " ل.س"));
            v.setTextViewText(R.id.w_gold_tag, s == null ? "" : (s.goldLocal ? "محلي" : "تقديري"));

            PendingIntent pi = openApp(c, 7001);
            if (pi != null) v.setOnClickPendingIntent(R.id.w_root, pi);
            v.setOnClickPendingIntent(R.id.w_refresh, refreshIntent(c, RatesWidget.class, 7101));
            m.updateAppWidget(id, v);
        }
    }

    @Override
    public void onReceive(Context c, Intent intent) {
        super.onReceive(c, intent);
        if (ACTION_REFRESH.equals(intent == null ? null : intent.getAction())) {
            handleRefreshClick(c);
        }
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        render(c, m, ids, false);
        RatesSyncWorker.ensureScheduled(c);
        RatesSyncWorker.requestRefresh(c, false);
    }

    @Override
    public void onEnabled(Context c) {
        SarrafData.runner(c).edit().putString("widgetOn", "true").apply();
        RatesSyncWorker.ensureScheduled(c);
    }

    @Override
    public void onDisabled(Context c) {
        if (!SarrafData.hasAnyWidget(c)) SarrafData.runner(c).edit().putString("widgetOn", "false").apply();
    }
}
