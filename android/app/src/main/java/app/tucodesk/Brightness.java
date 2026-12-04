package app.tucodesk;

import android.app.Activity;
import android.database.ContentObserver;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.WindowManager;

/**
 * Brilho do painel.
 * - AUTO: lê o sensor de luz e ajusta o brilho da janela (mais claro no claro, mais escuro no escuro).
 * - MANUAL: assim que você mexe no brilho do próprio celular (barra de notificações), o app para de controlar
 *   e o brilho do sistema vale. Volta para o automático pelo botão no painel ou quando o app reabre.
 * - DESCANSO: o modo descanso do AMOLED pode baixar o brilho por cima de qualquer modo.
 */
class Brightness implements SensorEventListener {
    interface Listener { void onModeChanged(boolean auto); }

    private final Activity act;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final SensorManager sm;
    private final Sensor light;
    private final Listener listener;
    private boolean auto = true;
    private float rest = -1f;          // brilho do descanso (-1 = desligado)
    private float lux = -1f;           // média suavizada
    private float applied = -2f;       // último valor posto na janela
    private long ignoreObserverUntil = 0;
    private boolean started = false;

    private final ContentObserver observer = new ContentObserver(ui) {
        @Override public void onChange(boolean selfChange) {
            // o app nunca muda a configuração do sistema; se ela mudou, foi você no celular
            if (System.currentTimeMillis() < ignoreObserverUntil) return;
            if (auto) { auto = false; apply(); if (listener != null) listener.onModeChanged(false); }
        }
    };

    Brightness(Activity act, Listener l) {
        this.act = act;
        this.listener = l;
        sm = (SensorManager) act.getSystemService(Activity.SENSOR_SERVICE);
        light = sm != null ? sm.getDefaultSensor(Sensor.TYPE_LIGHT) : null;
    }

    boolean hasSensor() { return light != null; }
    boolean isAuto() { return auto && light != null; }

    void start() {
        if (started) return;
        started = true;
        // começar a vigiar o brilho do sistema só depois de um instante (evita disparo ao abrir)
        ignoreObserverUntil = System.currentTimeMillis() + 1500;
        act.getContentResolver().registerContentObserver(Settings.System.getUriFor(Settings.System.SCREEN_BRIGHTNESS), false, observer);
        act.getContentResolver().registerContentObserver(Settings.System.getUriFor(Settings.System.SCREEN_BRIGHTNESS_MODE), false, observer);
        if (light != null) sm.registerListener(this, light, SensorManager.SENSOR_DELAY_NORMAL);
        apply();
    }

    void stop() {
        if (!started) return;
        started = false;
        act.getContentResolver().unregisterContentObserver(observer);
        if (light != null) sm.unregisterListener(this);
    }

    void setAuto(boolean on) {
        auto = on;
        ignoreObserverUntil = System.currentTimeMillis() + 800;
        apply();
        if (listener != null) listener.onModeChanged(isAuto());
    }

    void setRest(float v) { rest = v; apply(); }

    @Override public void onSensorChanged(SensorEvent e) {
        float v = Math.max(0f, e.values[0]);
        // suaviza para não ficar piscando com sombras rápidas; sobe mais rápido do que desce
        if (lux < 0) lux = v;
        else lux += (v - lux) * (v > lux ? 0.35f : 0.12f);
        if (auto && rest < 0) apply();
    }

    @Override public void onAccuracyChanged(Sensor s, int a) { }

    // lux -> brilho: escuro ~6%, sala ~35-55%, perto da janela ~80%, sol 100%
    static float curve(float lux) {
        double x = Math.log10(Math.max(0, lux) + 1) / Math.log10(2001); // 0..1 até ~2000 lux
        double b = 0.06 + 0.94 * Math.pow(Math.min(1, x), 1.15);
        return (float) Math.max(0.04, Math.min(1, b));
    }

    private void apply() {
        float target;
        if (rest >= 0) target = Math.max(0.01f, rest);
        else if (auto && light != null && lux >= 0) target = curve(lux);
        else target = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE; // o brilho do celular manda
        // histerese: pequenas variações não mexem na tela
        if (target >= 0 && applied >= 0 && Math.abs(target - applied) < 0.03f) return;
        if (target == applied) return;
        applied = target;
        ui.post(() -> {
            WindowManager.LayoutParams lp = act.getWindow().getAttributes();
            lp.screenBrightness = target;
            act.getWindow().setAttributes(lp);
        });
    }
}
