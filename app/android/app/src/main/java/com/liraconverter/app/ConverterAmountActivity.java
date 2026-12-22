package com.liraconverter.app;

import android.appwidget.AppWidgetManager;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import java.math.BigDecimal;

/** RemoteViews cannot host a keyboard. Edit the amount in a compact local dialog. */
public class ConverterAmountActivity extends AppCompatActivity {
    static String normalize(String raw) {
        String value = raw.trim().replace('٫', '.').replace(',', '.');
        if (!value.matches("[\\p{Nd}]{1,10}(?:\\.[\\p{Nd}]{1,2})?")) return null;
        return new BigDecimal(value).stripTrailingZeros().toPlainString();
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) { finish(); return; }
        SharedPreferences p = ConverterWidget.settings(this, id);
        LinearLayout panel = new LinearLayout(this);
        panel.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        panel.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        panel.setPadding(pad, pad, pad, pad);
        TextView title = new TextView(this);
        title.setText("مبلغ التحويل");
        title.setTextSize(19);
        panel.addView(title);
        EditText input = new EditText(this);
        input.setId(R.id.wc_amount);
        input.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        input.setText(p.getString("amount", "100"));
        input.setSelectAllOnFocus(true);
        input.setTextDirection(View.TEXT_DIRECTION_LTR);
        panel.addView(input);
        Spinner unit = new Spinner(this);
        unit.setId(R.id.wc_currency);
        String[] choices = {ConverterWidget.code(p), "ليرة سورية جديدة", "ليرة سورية قديمة"};
        unit.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, choices));
        unit.setSelection(p.getInt("unit", 0));
        panel.addView(unit, LinearLayout.LayoutParams.MATCH_PARENT, pad * 3);
        Button save = new Button(this);
        save.setText("تطبيق");
        save.setOnClickListener(v -> {
            String amount = normalize(input.getText().toString());
            if (amount == null) { input.setError("أدخل مبلغاً حتى 10 أرقام ومنزلتين عشريتين"); return; }
            p.edit().putString("amount", amount).putInt("unit", unit.getSelectedItemPosition()).apply();
            ConverterWidget.render(this, AppWidgetManager.getInstance(this), new int[]{id}, false);
            finish();
        });
        panel.addView(save);
        setContentView(panel);
        input.requestFocus();
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
    }
}
