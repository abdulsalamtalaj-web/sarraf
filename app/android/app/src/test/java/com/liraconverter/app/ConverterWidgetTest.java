package com.liraconverter.app;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.os.Looper;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.Spinner;
import android.widget.TextView;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAppWidgetManager;
import java.time.Instant;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, qualifiers = "ar-rSY-night-mdpi")
public class ConverterWidgetTest {
    @Test public void independentWidgetsCanEditAmountAndChangeCurrencyOffline() throws Exception {
        Context c = RuntimeEnvironment.getApplication();
        ShadowAppWidgetManager host = Shadows.shadowOf(AppWidgetManager.getInstance(c));
        int first = host.createWidget(ConverterWidget.class, R.layout.widget_converter);
        int second = host.createWidget(ConverterWidget.class, R.layout.widget_converter);
        assertTrue(SarrafData.hasAnyWidget(c));
        assertEquals("—", result(host, first));
        String time = Instant.now().minusSeconds(120).toString();
        JSONObject data = new JSONObject("{usd_syp:{buy:148.5,sell:149.5},eur_syp:{buy:161.5,sell:163.9},try_syp:{buy:2.91,sell:2.95}}")
            .put("parser_v", 2).put("post_time", time).put("fetched", time);
        assertTrue(SarrafData.saveLatest(c, data));
        RatesWidget.updateAll(c);
        assertEquals("14,850", result(host, first));
        host.getViewFor(first).findViewById(R.id.wc_currency).performClick();
        Shadows.shadowOf(Looper.getMainLooper()).idle();
        assertEquals("16,150", result(host, first));
        host.getViewFor(first).findViewById(R.id.wc_mode).performClick();
        Shadows.shadowOf(Looper.getMainLooper()).idle();
        assertEquals("16,390", result(host, first));
        host.getViewFor(first).findViewById(R.id.wc_amount).performClick();
        Intent edit = Shadows.shadowOf(RuntimeEnvironment.getApplication()).getNextStartedActivity();
        assertEquals(first, edit.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1));
        ConverterAmountActivity dialog = Robolectric.buildActivity(ConverterAmountActivity.class, edit).setup().get();
        EditText input = dialog.findViewById(R.id.wc_amount);
        input.setText("327.8");
        ((Spinner)dialog.findViewById(R.id.wc_currency)).setSelection(ConverterWidget.NEW);
        ViewGroup panel = (ViewGroup)input.getParent();
        ((Button)panel.getChildAt(panel.getChildCount()-1)).performClick();
        assertTrue(dialog.isFinishing());
        assertEquals("2", result(host, first));
        assertEquals("14,850", result(host, second));
        new ConverterWidget().onDeleted(c, new int[]{first});
        assertTrue(ConverterWidget.settings(c, first).getAll().isEmpty());
    }

    private static String result(ShadowAppWidgetManager host, int id) {
        return ((TextView)host.getViewFor(id).findViewById(R.id.wc_value1)).getText().toString();
    }
}
