package app.tucodesk;

import android.app.Activity;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Tuco Desk: acha o PC pela rede do tethering USB e mostra o painel em tela cheia, sempre ligado.
 * Ordem da busca: último endereço que funcionou -> anúncio UDP do PC -> varredura da rede local.
 */
public class MainActivity extends Activity {
    static final int HTTP_PORT = 8770;
    static final int DISCOVERY_PORT = 8771;

    WebView web;
    TextView status;
    SharedPreferences prefs;
    final Handler ui = new Handler(Looper.getMainLooper());
    volatile boolean searching = false;
    volatile String base = null;
    Brightness bright;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences("tuco", MODE_PRIVATE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.setVisibility(View.INVISIBLE);
        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.addJavascriptInterface(new Bridge(), "TucoApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                // só navega dentro do PC encontrado
                return base == null || !r.getUrl().toString().startsWith(base);
            }
            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) startSearch("Conexão perdida. Procurando o PC…");
            }
            @Override
            public void onPageFinished(WebView v, String url) {
                if (base != null && url.startsWith(base)) { web.setVisibility(View.VISIBLE); status.setVisibility(View.GONE); }
            }
        });
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));

        status = new TextView(this);
        status.setTextColor(0xFF777777);
        status.setTextSize(18);
        status.setGravity(Gravity.CENTER);
        status.setPadding(48, 48, 48, 48);
        root.addView(status, new FrameLayout.LayoutParams(-1, -1));

        setContentView(root);
        immersive();
        bright = new Brightness(this, auto -> ui.post(() -> {
            if (web != null) web.evaluateJavascript("window.onBrightnessMode && window.onBrightnessMode(" + auto + ")", null);
        }));
        startSearch("Procurando o PC…");
    }

    @Override
    protected void onResume() { super.onResume(); bright.start(); }

    @Override
    protected void onPause() { bright.stop(); super.onPause(); }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    void immersive() {
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    void setStatus(String s) {
        ui.post(() -> { status.setText(s); status.setVisibility(View.VISIBLE); });
    }

    synchronized void startSearch(String msg) {
        setStatus(msg);
        ui.post(() -> web.setVisibility(View.INVISIBLE));
        if (searching) return;
        searching = true;
        new Thread(() -> {
            String found = null;
            int round = 0;
            while (found == null) {
                found = search(round++);
                if (found == null) {
                    setStatus("Procurando o PC…\n\nConfira se o tethering USB está ligado e o Tuco Desk está aberto no PC.");
                    sleep(2000);
                }
            }
            final String url = found;
            prefs.edit().putString("last", url).apply();
            searching = false;
            ui.post(() -> open(url));
        }, "tuco-search").start();
    }

    void open(String url) {
        base = url;
        String token = prefs.getString("token", null);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        if (token != null) {
            cm.setCookie(url, "tuco=" + token + "; Path=/");
            cm.flush();
        }
        setStatus("Conectando…");
        web.loadUrl(url);
    }

    String search(int round) {
        String last = prefs.getString("last", null);
        if (last != null && hello(last, 1200)) return last;
        String viaUdp = udp(2500);
        if (viaUdp != null) return viaUdp;
        // a varredura é mais pesada: faz a cada 2 rodadas
        if (round % 2 == 0) return scan();
        return null;
    }

    // pergunta "tem Tuco aí?" por broadcast e espera o anúncio do PC
    String udp(int waitMs) {
        DatagramSocket s = null;
        try {
            s = new DatagramSocket(null);
            s.setReuseAddress(true);
            s.setBroadcast(true);
            s.bind(new java.net.InetSocketAddress(DISCOVERY_PORT));
            s.setSoTimeout(500);
            byte[] ask = "TUCO?".getBytes(StandardCharsets.UTF_8);
            for (InterfaceAddress ia : localAddrs()) {
                if (ia.getBroadcast() != null) {
                    try { s.send(new DatagramPacket(ask, ask.length, ia.getBroadcast(), DISCOVERY_PORT)); } catch (Exception ignored) { }
                }
            }
            long end = System.currentTimeMillis() + waitMs;
            byte[] buf = new byte[1024];
            while (System.currentTimeMillis() < end) {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try { s.receive(p); } catch (java.net.SocketTimeoutException t) { continue; }
                String msg = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                if (!msg.contains("\"tuco-desk\"")) continue;
                int port = HTTP_PORT;
                java.util.regex.Matcher m = java.util.regex.Pattern.compile("\"port\"\\s*:\\s*(\\d+)").matcher(msg);
                if (m.find()) port = Integer.parseInt(m.group(1));
                String url = "http://" + p.getAddress().getHostAddress() + ":" + port + "/";
                if (hello(url, 1500)) return url;
            }
        } catch (Exception ignored) {
        } finally {
            if (s != null) s.close();
        }
        return null;
    }

    // plano B: testa todos os endereços da rede local (o tethering é uma rede pequena, /24)
    String scan() {
        List<String> hosts = new ArrayList<>();
        for (InterfaceAddress ia : localAddrs()) {
            byte[] me = ia.getAddress().getAddress();
            if (ia.getNetworkPrefixLength() < 22) continue; // rede grande demais (ex.: dados móveis)
            for (int i = 1; i < 255; i++) {
                if (i == (me[3] & 255)) continue;
                hosts.add((me[0] & 255) + "." + (me[1] & 255) + "." + (me[2] & 255) + "." + i);
            }
        }
        if (hosts.isEmpty()) return null;
        setStatus("Procurando o PC na rede do cabo…");
        AtomicReference<String> hit = new AtomicReference<>();
        ExecutorService pool = Executors.newFixedThreadPool(32);
        for (String h : hosts) {
            pool.execute(() -> {
                if (hit.get() != null) return;
                String url = "http://" + h + ":" + HTTP_PORT + "/";
                if (hello(url, 400)) hit.compareAndSet(null, url);
            });
        }
        pool.shutdown();
        try { pool.awaitTermination(20, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        return hit.get();
    }

    static List<InterfaceAddress> localAddrs() {
        List<InterfaceAddress> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) out.add(ia);
                }
            }
        } catch (Exception ignored) { }
        return out;
    }

    static boolean hello(String base, int timeoutMs) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "api/hello").openConnection();
            c.setConnectTimeout(timeoutMs);
            c.setReadTimeout(timeoutMs);
            if (c.getResponseCode() != 200) return false;
            InputStream in = c.getInputStream();
            byte[] b = new byte[512];
            int n = in.read(b);
            return n > 0 && new String(b, 0, n, StandardCharsets.UTF_8).contains("\"tuco-desk\"");
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static void sleep(long ms) { try { Thread.sleep(ms); } catch (InterruptedException ignored) { } }

    @Override
    public void onBackPressed() { /* painel fixo: o botão voltar não fecha */ }

    /** Funções que a página do painel pode chamar. */
    class Bridge {
        @JavascriptInterface public boolean isApp() { return true; }
        @JavascriptInterface public void saveToken(String t) {
            if (t != null && t.matches("[a-f0-9]{64}")) prefs.edit().putString("token", t).apply();
        }
        @JavascriptInterface public void forgetToken() { prefs.edit().remove("token").apply(); }
        // a página pede quando a conexão com o PC cai por muito tempo (ex.: o IP do tethering mudou)
        @JavascriptInterface public void reconnect() { startSearch("Reconectando…"); }
        // modo descanso do AMOLED: 0.0 a 1.0 baixa o brilho; -1 volta ao normal (automático ou o do celular)
        @JavascriptInterface public void setBrightness(float v) { bright.setRest(v); }
        @JavascriptInterface public void setAutoBrightness(boolean on) { bright.setAuto(on); }
        @JavascriptInterface public boolean isAutoBrightness() { return bright.isAuto(); }
        @JavascriptInterface public boolean hasLightSensor() { return bright.hasSensor(); }
        @JavascriptInterface public String version() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "?"; }
        }
    }
}
