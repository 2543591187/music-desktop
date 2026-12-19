package com.yinji.musichub;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/**
 * LocalLib 插件（A4 本地库 SAF 导入，2026-12-19）。
 * pick() → 系统文件选择器（audio/*，多选）→ 拷入应用私有 Music 目录
 * （= Capacitor Filesystem DATA 目录）→ resolve {ok, cancelled, dir, err, added, failed, skipped, files}。
 * 数字/数组一律转字符串回传（JSObject 只用 LoginWebPlugin 已实证的 boolean/String 重载），适配层自行解析。
 */
@CapacitorPlugin(name = "LocalLib")
public class LocalLibPlugin extends Plugin {

    @PluginMethod
    public void pick(final PluginCall call) {
        SafPickActivity.launch(getActivity(), false, new SafPickActivity.OnResult() {
            @Override
            public void onResult(JSONObject result) {
                org.json.JSONArray files = result.optJSONArray("files");
                JSObject ret = new JSObject();
                ret.put("ok", result.optBoolean("ok"));
                ret.put("cancelled", result.optBoolean("cancelled"));
                ret.put("dir", result.optString("dir", ""));
                ret.put("err", result.optString("err", ""));
                ret.put("added", String.valueOf(result.optInt("added")));
                ret.put("failed", String.valueOf(result.optInt("failed")));
                ret.put("skipped", String.valueOf(result.optInt("skipped")));
                ret.put("files", files == null ? "[]" : files.toString());
                call.resolve(ret);
            }
        });
    }

    /** B2 登录态导入：SAF 选任意文件（*.json）→ 读 UTF-8 文本回传 {ok, cancelled, err, text}。 */
    @PluginMethod
    public void pickJson(final PluginCall call) {
        SafPickActivity.launch(getActivity(), true, new SafPickActivity.OnResult() {
            @Override
            public void onResult(JSONObject result) {
                JSObject ret = new JSObject();
                ret.put("ok", result.optBoolean("ok"));
                ret.put("cancelled", result.optBoolean("cancelled"));
                ret.put("err", result.optString("err", ""));
                ret.put("text", result.optString("text", ""));
                call.resolve(ret);
            }
        });
    }
}
