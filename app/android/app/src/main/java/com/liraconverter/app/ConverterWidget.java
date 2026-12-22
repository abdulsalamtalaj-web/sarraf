package com.liraconverter.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

/** Each home-screen instance has its own amount, currency, unit and price side. */
public class ConverterWidget extends AppWidgetProvider {
    static final String[] CODES = {"USD", "EUR", "TRY"};
    static final int FOREIGN = 0, NEW = 1, OLD = 2;
    private static final String CURRENCY = "com.liraconverter.app.CONVERTER_CURRENCY";
    private static final String MODE = "com.liraconverter.app.CONVERTER_MODE";
    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

    static SharedPreferences settings(Context c, int id) {
        return c.getSharedPreferences("converter_" + id, Context.MODE_PRIVATE);
    }

    static String code(SharedPreferences prefs) {
        return CODES[prefs.getInt("currency", 0)];
    }

    private static PendingIntent action(Context c, int id, String action) {
        Intent intent = new Intent(c, ConverterWidget.class).setAction(action)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        return PendingIntent.getBroadcast(c, id, intent, FLAGS);
    }

    static double price(SarrafData.Snapshot s, String code, boolean sell) {
        if (s == null) return Double.NaN;
        switch (code) {
            case "EUR": return sell ? s.eurSell : s.eurBuy;
            case "TRY": return sell ? s.trySell : s.tryBuy;
            default: return sell ? s.usdSell : s.usdBuy;
        }
    }

    static void render(Context c, AppWidgetManager manager, int[] ids, boolean refreshing) {
        SarrafData.Snapshot s = SarrafData.latest(c);
        for (int id : ids) {
            SharedPreferences prefs = settings(c, id);
            String code = code(prefs);
            boolean sell = prefs.getBoolean("sell", false);
            int unit = prefs.getInt("unit", FOREIGN);
            double amount = Double.parseDouble(prefs.getString("amount", "100"));
            double rate = price(s, code, sell);
            if (!(rate > 0) || Double.isInfinite(rate)) rate = Double.NaN;
            double lira = unit == FOREIGN ? amount * rate : unit == OLD ? amount / 100 : amount;
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_converter);
            v.setTextViewText(R.id.wc_time, refreshing ? "جاري التحديث…" : SarrafData.widgetTimeLabel(c, s, false));
            v.setTextViewText(R.id.wc_currency, code + "  ⇄");
            v.setContentDescription(R.id.wc_currency, "تبديل العملة، الحالية " + code);
            v.setTextViewText(R.id.wc_mode, sell ? "مبيع ⇄" : "شراء ⇄");
            String input = SarrafData.fmt(amount, 2) + (unit == FOREIGN ? "" : unit == OLD ? " قديمة" : " جديدة");
            v.setTextViewText(R.id.wc_amount, input + "  ✎");
            v.setContentDescription(R.id.wc_amount, "تعديل المبلغ " + input);
            v.setTextViewText(R.id.wc_label1, unit == FOREIGN ? "ليرة جديدة" : code);
            v.setTextViewText(R.id.wc_value1, SarrafData.fmt(unit == FOREIGN ? lira : lira / rate, 2));
            v.setTextViewText(R.id.wc_label2, unit == OLD ? "ليرة جديدة" : "ليرة قديمة");
            v.setTextViewText(R.id.wc_value2, SarrafData.fmt(unit == OLD ? lira : lira * 100, 2));
            v.setOnClickPendingIntent(R.id.wc_currency, action(c, id, CURRENCY));
            v.setOnClickPendingIntent(R.id.wc_mode, action(c, id, MODE));
            Intent edit = new Intent(c, ConverterAmountActivity.class)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
            v.setOnClickPendingIntent(R.id.wc_amount, PendingIntent.getActivity(c, id, edit, FLAGS));
            v.setOnClickPendingIntent(R.id.wc_refresh, RatesWidget.refreshIntent(c, ConverterWidget.class, 7105));
            v.setOnClickPendingIntent(R.id.wc_title, RatesWidget.openApp(c, 7005));
            manager.updateAppWidget(id, v);
        }
    }

    @Override public void onReceive(Context c, Intent intent) {
        super.onReceive(c, intent);
        String action = intent.getAction();
        if (RatesWidget.ACTION_REFRESH.equals(action)) {
            RatesWidget.handleRefreshClick(c);
            return;
        }
        int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return;
        SharedPreferences p = settings(c, id);
        if (CURRENCY.equals(action)) {
            p.edit().putInt("currency", (p.getInt("currency", 0) + 1) % CODES.length).apply();
        } else if (MODE.equals(action)) {
            p.edit().putBoolean("sell", !p.getBoolean("sell", false)).apply();
        } else return;
        render(c, AppWidgetManager.getInstance(c), new int[]{id}, false);
    }

    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        SarrafData.runner(c).edit().putString("widgetOn", "true").apply();
        render(c, m, ids, false);
        RatesSyncWorker.ensureScheduled(c);
        RatesSyncWorker.requestRefresh(c, false);
    }

    @Override public void onDeleted(Context c, int[] ids) {
        for (int id : ids) settings(c, id).edit().clear().apply();
    }

    @Override public void onDisabled(Context c) {
        if (!SarrafData.hasAnyWidget(c)) SarrafData.runner(c).edit().putString("widgetOn", "false").apply();
    }
}
