package com.yinji.musichub;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/**
 * LoginWeb 插件（M3 登录方案 A：应用内登录窗）。
 * - webLogin({url}) → 打开 LoginWebActivity（官方登录页 + cookie 轮询捕获），
 *   登录完成或取消后 resolve {ok, cancelled, cookies}
 * - clearCookies()  → 清空全局 CookieManager（authLogout 对应）
 *
 * 桌面版登录是扫码（QR 需要第二台设备）；同一台手机上无法扫自己的屏，
 * 故安卓侧用应用内 WebView 登录窗，捕获的 cookie 与扫码登录完全等价。
 */
@CapacitorPlugin(name = "LoginWeb")
public class LoginWebPlugin extends Plugin {

    @PluginMethod
    public void webLogin(final PluginCall call) {
        String url = call.getString("url", "https://music.163.com/#/login");
        LoginWebActivity.launch(getActivity(), url, new LoginWebActivity.OnResult() {
            @Override
            public void onResult(JSONObject result) {
                JSObject ret = new JSObject();
                ret.put("ok", result.optBoolean("ok"));
                ret.put("cancelled", result.optBoolean("cancelled"));
                ret.put("cookies", result.optString("cookies", ""));
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void clearCookies(PluginCall call) {
        android.webkit.CookieManager cm = android.webkit.CookieManager.getInstance();
        cm.removeAllCookies(null);
        cm.flush();
        call.resolve();
    }
}