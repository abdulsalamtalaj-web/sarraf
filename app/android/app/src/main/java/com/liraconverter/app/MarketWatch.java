package com.liraconverter.app;

import android.app.*;
import android.content.*;
import android.os.*;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import android.content.pm.ServiceInfo;
import java.util.concurrent.*;
import org.json.JSONObject;

/** Explicit one-hour session. The normal WorkManager job remains separate. */
public final class MarketWatch extends Service {
    private static final String CHANNEL="sarraf_watch";
    private static final int ID=4191;
    private static volatile long until;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService timer=Executors.newSingleThreadScheduledExecutor();
    public static boolean active(){return until>SystemClock.elapsedRealtime();}
    @Override public IBinder onBind(Intent i){return null;}
    @Override public int onStartCommand(Intent i,int flags,int id){
        if(i==null||"stop".equals(i.getAction())){stopSelf();return START_NOT_STICKY;}
        if(active())return START_NOT_STICKY;
        NotificationManager n=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        if(Build.VERSION.SDK_INT>=26)n.createNotificationChannel(new NotificationChannel(CHANNEL,"متابعة السوق",NotificationManager.IMPORTANCE_LOW));
        int f=PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE;
        Notification note=new NotificationCompat.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_stat_sarraf)
            .setContentTitle("صرّاف • متابعة السوق")
            .setContentText("فحص كل دقيقة لمدة ساعة، حسب توفر الاتصال")
            .setOngoing(true).setContentIntent(PendingIntent.getActivity(this,ID,new Intent(this,MainActivity.class),f))
            .addAction(0,"إيقاف",PendingIntent.getService(this,ID,new Intent(this,MarketWatch.class).setAction("stop"),f)).build();
        try {
            ServiceCompat.startForeground(this,ID,note,Build.VERSION.SDK_INT>=29?ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC:0);
        }catch(RuntimeException unavailable){stopSelf();return START_NOT_STICKY;}
        until=SystemClock.elapsedRealtime()+3600000;
        handler.postDelayed(()->stopSelf(),3600000);
        timer.scheduleWithFixedDelay(this::tick,10,60,TimeUnit.SECONDS);
        return START_NOT_STICKY;
    }
    private void tick(){
        if(!active()||!SarrafData.isNetworkAvailable(this))return;
        try{
            JSONObject last=SarrafData.runnerJson(this,"lastRates");
            long age=last==null?Long.MAX_VALUE:System.currentTimeMillis()-SarrafData.parseIso(last.optString("fetched"));
            if(age>=0&&age<40000)return;
            RatesSyncWorker.runMarketTask(getApplicationContext(),"watchTick");
            if(active())RatesWidget.updateAll(this);
        }catch(Exception ignored){ /* Next tick retries, never synthesize a price. */ }
    }
    @Override public void onTimeout(int startId,int fgsType){stopSelf();}
    @Override public void onDestroy(){
        until=0;handler.removeCallbacksAndMessages(null);timer.shutdownNow();
        stopForeground(true);super.onDestroy();
    }
}
