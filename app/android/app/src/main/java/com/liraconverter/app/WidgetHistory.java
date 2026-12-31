package com.liraconverter.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Up to 24 hourly observations on this device. Never draw a simulated trend. */
final class WidgetHistory {
    private static final String KEY = "widgetTrace";
    private static final long HOUR = 3600000L;
    private final JSONArray samples;

    private WidgetHistory(JSONArray samples) { this.samples = samples; }

    static synchronized WidgetHistory read(Context c, SarrafData.Snapshot s) {
        JSONArray next = new JSONArray();
        if (s == null || s.at <= 0) return new WidgetHistory(next);
        long hour = (s.postAt>0?s.postAt:s.at) / HOUR;
        try {
            JSONArray old = new JSONArray(SarrafData.prefs(c).getString(KEY, "[]"));
            for (int i = 0; i < old.length(); i++) {
                JSONObject p = old.getJSONObject(i);
                long t = p.getLong("hour");
                if (t < hour && t > hour - 24) next.put(p);
            }
            JSONObject point = new JSONObject().put("hour", hour).put("usd", s.usdBuy);
            if (!Double.isNaN(s.eurBuy)) point.put("eur", s.eurBuy);
            if (!Double.isNaN(s.tryBuy)) point.put("try", s.tryBuy);
            next.put(point);
            SarrafData.prefs(c).edit().putString(KEY, next.toString()).apply();
        } catch (JSONException invalid) {
            SarrafData.prefs(c).edit().remove(KEY).apply();
        }
        return new WidgetHistory(next);
    }

    String change() {
        int count=samples.length();
        if(count<2)return "";
        double start=samples.optJSONObject(0).optDouble("usd");
        double end=samples.optJSONObject(count-1).optDouble("usd");
        return start>0&&end>0?String.format(java.util.Locale.US,"%+.1f%%",100*(end/start-1)):"";
    }

    void bind(Context c, RemoteViews views, int id, String key) {
        int count = samples.length();
        views.setImageViewBitmap(id, null);
        if (count < 2) return;
        double min = Double.MAX_VALUE, max = 0;
        for (int i = 0; i < count; i++) {
            double price = samples.optJSONObject(i).optDouble(key);
            if (!(price > 0)) return;
            min = Math.min(price, min);
            max = Math.max(price, max);
        }
        JSONObject first = samples.optJSONObject(0), last = samples.optJSONObject(count - 1);
        long start = first.optLong("hour"), duration = last.optLong("hour") - start;
        if (duration <= 0) return;
        int direction = Double.compare(last.optDouble(key), first.optDouble(key));
        Paint pen = new Paint(Paint.ANTI_ALIAS_FLAG);
        pen.setColor(c.getColor(direction > 0 ? R.color.widget_up
            : direction < 0 ? R.color.widget_down : R.color.widget_muted));
        pen.setStyle(Paint.Style.STROKE);
        pen.setStrokeWidth(4);
        pen.setStrokeJoin(Paint.Join.ROUND);
        Path line = new Path();
        for (int i = 0; i < count; i++) {
            JSONObject p = samples.optJSONObject(i);
            float x = 2 + 156f * (p.optLong("hour") - start) / duration;
            float y = max == min ? 24 : (float)(43 - 38 * (p.optDouble(key) - min) / (max - min));
            if (i == 0) line.moveTo(x, y); else line.lineTo(x, y);
        }
        Bitmap image = Bitmap.createBitmap(160, 48, Bitmap.Config.ARGB_8888);
        new Canvas(image).drawPath(line, pen);
        views.setImageViewBitmap(id, image);
    }
}
