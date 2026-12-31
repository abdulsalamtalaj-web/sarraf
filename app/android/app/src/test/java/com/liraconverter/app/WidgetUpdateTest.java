package com.liraconverter.app;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.view.View;
import android.widget.ImageView;
import android.widget.TextView;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowAppWidgetManager;

import java.time.Instant;

import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
public class WidgetUpdateTest {
    @Test @Config(sdk = 23, qualifiers = "ar-rSY-mdpi")
    public void legacyWidgetHosts() throws Exception { verify(false); }

    @Test @Config(sdk = 31, qualifiers = "en-rUS-xhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    public void android12() throws Exception { verify(true); }

    @Test @Config(sdk = 34, qualifiers = "ar-rSY-night-xxhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    public void android14Night() throws Exception { verify(true); }

    @Test @Config(sdk = 35, qualifiers = "ar-rSY-mdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    public void android15() throws Exception { verify(true); }

    private static String text(ShadowAppWidgetManager host, int id, int field) {
        return ((TextView) host.getViewFor(id).findViewById(field)).getText().toString();
    }

    private JSONObject quote(long when, double buy) throws Exception {
        String time = Instant.ofEpochMilli(when).toString();
        return new JSONObject().put("parser_v", 3).put("post_time", time).put("fetched", time)
            .put("usd_syp", new JSONObject().put("buy", buy).put("sell", buy + 1));
    }

    private void verify(boolean measure) throws Exception {
        Context context = RuntimeEnvironment.getApplication();
        ShadowAppWidgetManager host = Shadows.shadowOf(AppWidgetManager.getInstance(context));
        long now = System.currentTimeMillis() - 5000;
        assertTrue(SarrafData.saveLatest(context, quote(now - 3600000, 147)));
        int[] ids = {
            host.createWidget(RatesWidgetSmall.class, R.layout.widget_small),
            host.createWidget(RatesWidget.class, R.layout.widget_rates),
            host.createWidget(RatesWidgetFull.class, R.layout.widget_full),
            host.createWidget(RatesWidgetBar.class, R.layout.widget_bar),
            host.createWidget(ConverterWidget.class, R.layout.widget_converter)
        };
        assertTrue(SarrafData.hasAnyWidget(context));
        assertTrue(SarrafData.saveLatest(context, quote(now, 148.5)));
        assertFalse(SarrafData.saveLatest(context, quote(now - 60000, 146)));
        assertFalse(SarrafData.saveLatest(context, quote(now, 145).put("stale_fallback", true)));
        RatesWidget.showRefreshingAll(context);
        RatesWidget.updateAll(context);
        int[] prices = { R.id.ws_buy, R.id.w_usd_b, R.id.wf_usd_b, R.id.wb_usd_pair, R.id.wc_value1 };
        int[] times = { R.id.ws_time, R.id.w_time, R.id.wf_time, R.id.wb_time, R.id.wc_time };
        int[] heights = { 60, 125, 195, 60, 125 };
        float density = context.getResources().getDisplayMetrics().density;
        for (int i = 0; i < ids.length; ++i) {
            View view = host.getViewFor(ids[i]);
            TextView price = view.findViewById(prices[i]);
            TextView label = view.findViewById(times[i]);
            assertTrue(price.getText().toString().contains(i == 4 ? "14,850" : "148.5"));
            assertEquals("صرّاف", label.getText().toString());
            assertFalse(label.getText().toString().contains(SarrafData.timeOf(now)));
            if (!measure) continue;
            int w = Math.round((i == 0 ? 140 : 295) * density), h = Math.round(heights[i] * density);
            view.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                         View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
            view.layout(0, 0, w, h);
            assertTrue("widget " + i, price.getHeight() >= 10 * density);
            assertTrue("width " + i, price.getPaint().measureText(price.getText().toString()) <= price.getWidth() + 1);
        }
        int id = ids[4];
        assertEquals("1,485,000", text(host, id, R.id.wc_value2));
        assertEquals("12.5", ConverterAmountActivity.normalize("١٢٫٥٠"));
        assertNull(ConverterAmountActivity.normalize("-4"));
        ConverterWidget.settings(context, id).edit().putInt("unit", ConverterWidget.OLD)
            .putString("amount", "1495000").putBoolean("sell", true).apply();
        RatesWidget.updateAll(context);
        assertEquals("100", text(host, id, R.id.wc_value1));
        assertEquals("14,950", text(host, id, R.id.wc_value2));
        ConverterWidget.settings(context, id).edit().putInt("unit", ConverterWidget.NEW)
            .putString("amount", "14950").apply();
        RatesWidget.updateAll(context);
        assertEquals("100", text(host, id, R.id.wc_value1));
        assertEquals("1,495,000", text(host, id, R.id.wc_value2));
        ImageView trace = host.getViewFor(ids[1]).findViewById(R.id.w_usd_trace);
        assertNotNull(trace.getDrawable());
        SarrafData.prefs(context).edit().putLong("failedAt", now + 1000).apply();
        RatesWidget.updateAll(context);
        TextView label = host.getViewFor(ids[1]).findViewById(R.id.w_time);
        assertTrue(label.getText().toString().contains("تعذّر"));
    }
}
