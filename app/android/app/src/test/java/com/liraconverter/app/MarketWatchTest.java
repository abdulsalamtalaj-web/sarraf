package com.liraconverter.app;
import android.content.Context;
import android.content.Intent;
import android.app.Service;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35)
public class MarketWatchTest {
    @Test public void timestampPrecision() {
        long expected=java.time.Instant.parse("2026-12-29T23:03:00.127Z").toEpochMilli();
        assertEquals(expected,SarrafData.parseIso("2026-12-30T02:03:00.12790+03:00"));
        assertEquals(expected,SarrafData.parseIso("2026-12-29T23:03:00.127Z"));
        assertEquals(0L,SarrafData.parseIso("2026-12-34T23:03:00.127Z"));
    }
    @Test public void stopAndTimeout() {
        Context c=RuntimeEnvironment.getApplication();
        for(boolean timeout:new boolean[]{false,true}){
            org.robolectric.android.controller.ServiceController<MarketWatch> controller=Robolectric.buildService(MarketWatch.class).create();
            MarketWatch watch=controller.get();
            assertFalse(MarketWatch.active());
            assertEquals(Service.START_NOT_STICKY,watch.onStartCommand(new Intent(c,MarketWatch.class),0,1));
            assertTrue(MarketWatch.active());
            if(timeout)watch.onTimeout(1,1);
            else watch.onStartCommand(new Intent(c,MarketWatch.class).setAction("stop"),0,2);
            controller.destroy();
            assertFalse(MarketWatch.active());
        }
    }

    @Test public void historyTracksQuoteTimeAndConfidence() throws Exception {
        Context c=RuntimeEnvironment.getApplication();
        long now=System.currentTimeMillis()-5000;
        SarrafData.Snapshot s=new SarrafData.Snapshot();
        s.postAt=now-3600000;
        s.at=now;s.usdBuy=100;
        assertEquals("",WidgetHistory.read(c,s).change());
        s.at+=3700000;
        assertEquals("",WidgetHistory.read(c,s).change());
        s.postAt=now;s.usdBuy=102;
        assertEquals("+2.0%",WidgetHistory.read(c,s).change());
        JSONObject quote=new JSONObject().put("post_time",java.time.Instant.ofEpochMilli(now).toString()).put("quotes",new JSONObject().put("usd_syp",new JSONObject().put("status","verified")));
        SarrafData.runner(c).edit().putString("lastRates",quote.toString()).commit();
        assertEquals("توافق",SarrafData.widgetTimeLabel(c,s,false));
        quote.put("disagree",new JSONObject());
        SarrafData.runner(c).edit().putString("lastRates",quote.toString()).commit();
        assertEquals("اختلاف أسعار",SarrafData.widgetTimeLabel(c,s,false));
        s.postAt=now-6*3600000L;
        assertEquals("محفوظ",SarrafData.widgetTimeLabel(c,s,false));
        assertEquals("محفوظ",SarrafData.widgetTimeLabel(c,s,true));
    }
}
