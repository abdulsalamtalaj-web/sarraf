package com.liraconverter.app;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    static void colorBars(android.app.Activity activity, boolean night) {
        android.view.Window window = activity.getWindow();
        int color = Color.parseColor(night ? "#052A1C" : "#B9CFDF");
        window.getDecorView().setBackgroundColor(color);
        window.setStatusBarColor(color);
        window.setNavigationBarColor(android.os.Build.VERSION.SDK_INT >= 26 ? color : Color.parseColor("#052A1C"));
        androidx.core.view.WindowInsetsControllerCompat ctl = WindowCompat.getInsetsController(window, window.getDecorView());
        ctl.setAppearanceLightStatusBars(!night);
        ctl.setAppearanceLightNavigationBars(!night);
    }

    private void handleUpdateIntent(android.content.Intent intent) {
        if (intent != null && intent.getBooleanExtra("openUpdate", false)) {
            SarrafData.prefs(this).edit().putBoolean("pendingOpenUpdate", true).apply();
        }
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        handleUpdateIntent(intent);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SarrafNativePlugin.class);
        registerPlugin(WalletAuthPlugin.class);
        handleUpdateIntent(getIntent());
        // التحديث الهوائي: إذا آخر حزمة واجهة ما اشتغلت، منرجع للي قبلها قبل ما Capacitor يحمّلها
        Ota.guard(this);
        super.onCreate(savedInstanceState);

        // أندرويد 15 (targetSdk 35) يفرض العرض من حافة لحافة: المحتوى بيصير تحت شريط الحالة وشريط التنقل.
        // نضيف هوامش بقدر الأشرطة (والكيبورد) حتى ما يتغطى شي، ونلوّن الخلفية بلون التطبيق.
        colorBars(this, (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
            == android.content.res.Configuration.UI_MODE_NIGHT_YES);
        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });

        // بالخلفية (بدون إبطاء الفتح): جدولة المنبّه والمزامنة الدورية (كل 15 دقيقة) وتحديث الويدجت
        final android.content.Context appCtx = getApplicationContext();
        new Thread(() -> {
            MorningAlarm.schedule(appCtx);
            RatesSyncWorker.ensureScheduled(appCtx);
            RatesWidget.updateAll(appCtx);
        }).start();
    }
}
