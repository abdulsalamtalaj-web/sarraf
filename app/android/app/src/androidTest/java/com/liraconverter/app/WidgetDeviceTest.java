package com.liraconverter.app;

import android.content.Context;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class WidgetDeviceTest {
    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();

    @Test public void layoutsCanReceivePricesOnThisHost() {
        int[] layouts = { R.layout.widget_small, R.layout.widget_rates, R.layout.widget_full, R.layout.widget_bar, R.layout.widget_converter };
        int[] prices = { R.id.ws_buy, R.id.w_usd_b, R.id.wf_usd_b, R.id.wb_usd_pair, R.id.wc_value1 };
        int[] buttons = { R.id.ws_refresh, R.id.w_refresh, R.id.wf_refresh, R.id.wb_refresh, R.id.wc_refresh };
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            for (int i = 0; i < layouts.length; i++) {
                RemoteViews remote = new RemoteViews(context.getPackageName(), layouts[i]);
                remote.setTextViewText(prices[i], "148.5");
                View view = remote.apply(context, new FrameLayout(context));
                assertEquals("148.5", ((TextView)view.findViewById(prices[i])).getText().toString());
                assertNotNull(view.findViewById(buttons[i]));
            }
        });
    }

    @Test public void periodicRefreshRemainsUnique() throws Exception {
        RatesSyncWorker.ensureScheduled(context);
        RatesSyncWorker.ensureScheduled(context);
        int active = 0;
        for (WorkInfo info : WorkManager.getInstance(context)
                .getWorkInfosForUniqueWork(RatesSyncWorker.WORK_NAME).get(15, TimeUnit.SECONDS)) {
            if (!info.getState().isFinished()) active++;
        }
        assertEquals(1, active);
    }
}
