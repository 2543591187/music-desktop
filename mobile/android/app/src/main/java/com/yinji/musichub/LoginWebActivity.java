package com.yinji.musichub;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import org.json.JSONObject;

/**
 * 应用内登录窗（M3 登录方案 A）：WebView 打开网易云官方登录页
 * （桌面 UA + 宽视口适配，与桌面版扫码抽屉加载的是同一页面 music.163.com/#/login），
 * 每秒轮询全局 CookieManager，MUSIC_U 出现即判定登录成功，
 * 把 music.163.com 域全部 cookie 回传适配层（与桌面扫码登录拿到的等价）。
 *
 * 登录成功判定不依赖页面跳转（SPA  hash 路由），只看 cookie；
 * 用户中途返回键/点「取消」→ resolve {ok:false, cancelled:true}。
 */
public class LoginWebActivity extends Activity {

    public interface OnResult { void onResult(JSONObject result); }

    private static final String COOKIE_URL = "https://music.163.com/";
    private static final String COOKIE_KEY = "***";
    private static final String DESKTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static OnResult pending;

    private String mode = "netease";
    private WebView web;
    private ProgressBar progress;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean done = false;
    private boolean resolved = false;

    public static void launch(Activity a, String url, String mode, OnResult cb) {
        pending = cb;
        Intent i = new Intent(a, LoginWebActivity.class);
        i.putExtra("url", url);
        i.putExtra("mode", mode != null ? mode : "netease");
        a.startActivity(i);
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        final String url = getIntent().getStringExtra("url");
        String m0 = getIntent().getStringExtra("mode");
        mode = (m0 != null && !m0.isEmpty()) ? m0 : "netease";

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#101014"));

        // 顶栏：标题 + 取消
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        bar.setPadding(pad, pad, pad / 2, pad / 2);
        TextView title = new TextView(this);
        title.setText("qq".equals(mode) ? "登录QQ音乐" : "登录网易云音乐");
        title.setTextColor(Color.WHITE);
        title.setTextSize(17);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Button close = new Button(this);
        close.setText("✕ 取消");
        close.setTextColor(0xFFAAAAAA);
        close.setTextSize(14);
        close.setBackgroundColor(Color.TRANSPARENT);
        close.setOnClickListener(v -> finishWith(false, true, ""));
        bar.addView(close);
        root.addView(bar);

        progress = new ProgressBar(this);
        progress.setIndeterminate(true);
        root.addView(progress, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUserAgentString(DESKTOP_UA);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        // 双指缩放：桌面页缩排后字号小，允许放大输入手机号/验证码
        // （setSupportZoom/setBuiltInZoomControls 在 API33+ 已废弃但无害；旧版 WebView 仍依赖它们）
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, true);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String scheme = u.getScheme() == null ? "" : u.getScheme();
                // 所有 http/https 导航都留在 WebView：第三方登录（QQ/微信/微博）的授权链
                // 必须回到本 WebView，回调才能把 MUSIC_U 写进我们的 CookieManager。
                // （之前只放行 music.163.com，QQ 授权域被丢系统浏览器 → 回调回不来 → 卡死）
                if (scheme.startsWith("http")) {
                    return false;
                }
                // 非 http scheme（mqq:// intent:// 等拉起外部 App）：尽力拉起；
                // App 内授权回不来属预期，用户可返回用页内表单/手机号登录
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (progress != null) {
                    progress.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
                }
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        web.loadUrl(url != null ? url : "https://music.163.com/#/login");
        handler.postDelayed(poll, 1500);
    }

    // cookie 轮询：MUSIC_U 出现（且值非空）→ 稍等其余 cookie 落盘 → 成功回传
    private final Runnable poll = new Runnable() {
        @Override
        public void run() {
            if (done || web == null) return;
            if ("qq".equals(mode)) {
                // QQ 音乐：4 域合并 cookie + pt_ 前缀映射（对齐桌面 readQQCookies），
                // uin && (p_skey || qqmusic_key) 即已登录
                java.util.Map<String, String> ck = readQQCookieMap();
                boolean ok = !isBlank(ck.get("uin"))
                        && (!isBlank(ck.get("p_skey")) || !isBlank(ck.get("qqmusic_key")));
                if (ok) {
                    done = true;
                    handler.postDelayed(() -> finishWith(true, false, mapToCookieString(readQQCookieMap())), 900);
                    return;
                }
                handler.postDelayed(this, 1000);
                return;
            }
            // 公共 SDK 只有单参 getCookie(url)（双参是 @hide）；从全量 cookie 串解析 MUSIC_U 段
            String all0 = CookieManager.getInstance().getCookie(COOKIE_URL);
            boolean hasMu = false;
            if (all0 != null) {
                int i = all0.indexOf(COOKIE_KEY + "=");
                if (i >= 0) {
                    String rest = all0.substring(i + COOKIE_KEY.length() + 1);
                    int semi = rest.indexOf(';');
                    String val = (semi >= 0 ? rest.substring(0, semi) : rest).trim();
                    hasMu = val.length() > 8;
                }
            }
            if (hasMu) {
                done = true;
                handler.postDelayed(() -> {
                    String all = CookieManager.getInstance().getCookie(COOKIE_URL);
                    finishWith(true, false, all == null ? "" : all);
                }, 900);
                return;
            }
            handler.postDelayed(this, 1000);
        }
    };

    private static final String[] QQ_COOKIE_URLS = {"https://y.qq.com", "https://xui.ptlogin2.qq.com", "https://ptlogin2.qq.com", "https://qq.com"};

    private static boolean isBlank(String s) { return s == null || s.trim().isEmpty(); }

    // 4 域合并 cookie（后域覆盖前域，与桌面 readQQCookies 一致）+ pt_ 前缀映射成 uin/p_skey
    private java.util.Map<String, String> readQQCookieMap() {
        java.util.LinkedHashMap<String, String> map = new java.util.LinkedHashMap<>();
        CookieManager cm = CookieManager.getInstance();
        for (String u : QQ_COOKIE_URLS) {
            String all;
            try { all = cm.getCookie(u); } catch (Exception e) { continue; }
            if (all == null) continue;
            for (String part : all.split(";")) {
                int eq = part.indexOf('=');
                if (eq > 0) {
                    String k = part.substring(0, eq).trim();
                    String v = part.substring(eq + 1).trim();
                    if (!k.isEmpty()) map.put(k, v);
                }
            }
        }
        if (!map.containsKey("uin") && map.containsKey("pt_uin")) map.put("uin", map.get("pt_uin"));
        if (!map.containsKey("p_skey") && map.containsKey("pt_p_skey")) map.put("p_skey", map.get("pt_p_skey"));
        return map;
    }

    private String mapToCookieString(java.util.Map<String, String> map) {
        StringBuilder sb = new StringBuilder();
        for (java.util.Map.Entry<String, String> e : map.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append("=").append(e.getValue());
        }
        return sb.toString();
    }

    private void finishWith(boolean ok, boolean cancelled, String cookies) {
        if (resolved) return;
        resolved = true;
        done = true;
        handler.removeCallbacksAndMessages(null);
        JSONObject result = new JSONObject();
        try {
            result.put("ok", ok);
            result.put("cancelled", cancelled);
            result.put("cookies", cookies);
        } catch (Exception ignored) {}
        OnResult cb = pending;
        pending = null;
        if (cb != null) cb.onResult(result);
        finish();
    }

    @Override
    public void onBackPressed() {
        // 授权链多步跳转：返回键优先回退网页历史，退到底再取消关窗
        if (web != null && web.canGoBack()) { web.goBack(); return; }
        finishWith(false, true, "");
    }

    @Override
    protected void onDestroy() {
        if (!resolved) finishWith(false, true, "");
        if (web != null) { web.destroy(); }
        super.onDestroy();
    }
}