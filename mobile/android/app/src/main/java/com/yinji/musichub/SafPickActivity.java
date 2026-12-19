package com.yinji.musichub;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * 本地库 SAF 导入（A4 2026-12-19）：系统文件选择器（audio/*，多选）
 * → 把选中文件拷入 getFilesDir()/Music/（= Capacitor Filesystem DATA 目录），
 * MediaMetadataRetriever 提取时长/标题/专辑一并回传。
 *
 * 为什么拷到应用私有目录：真机实测（2026-12-19 小米12/HyperOS）file:// 媒体
 * 被系统 "URL safety check" 拦截、localhost http 被明文策略拦截，唯一可行播放
 * 通路是 readFile(DATA)→Blob→objectURL（已实测 dur=6.0s OK），而该通路要求
 * 文件位于 Filesystem 插件 DATA 目录内。
 * 同名文件跳过（幂等导入，用户重复选择同一文件不会产生副本）。
 */
public class SafPickActivity extends Activity {

    public interface OnResult { void onResult(JSONObject result); }

    private static final int REQ_PICK = 0x4C42;
    private static OnResult pending;
    private boolean resolved = false;
    private boolean jsonMode = false;   // B2：true = 选任意文件读 UTF-8 文本（登录态导入），false = 选音频拷入库

    public static void launch(Activity a, boolean jsonMode, OnResult cb) {
        pending = cb;
        Intent i = new Intent(a, SafPickActivity.class);
        i.putExtra("jsonMode", jsonMode);
        a.startActivity(i);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        jsonMode = getIntent() != null && getIntent().getBooleanExtra("jsonMode", false);
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        if (jsonMode) {
            i.setType("*/*");   // .json 的 MIME 因设备/文件管理器而异，全量显示让用户挑
        } else {
            i.setType("audio/*");
            i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                    "audio/mpeg", "audio/flac", "audio/mp4", "audio/x-m4a", "audio/aac",
                    "audio/ogg", "audio/opus", "audio/wav", "audio/x-wav", "audio/x-ms-wma"});
        }
        try {
            startActivityForResult(i, REQ_PICK);
        } catch (Exception e) {
            finishWith(result(false, true, null, 0, 0, 0, "无文件选择器可用: " + e.getMessage()));
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_PICK || resultCode != RESULT_OK || data == null) {
            finishWith(result(false, true, null, 0, 0, 0, null));
            return;
        }
        if (jsonMode) {
            // B2：读第一个选中的文件为 UTF-8 文本回传（登录态 JSON）
            Uri one = (data.getClipData() != null) ? data.getClipData().getItemAt(0).getUri() : data.getData();
            if (one == null) { finishWith(result(false, true, null, 0, 0, 0, null)); return; }
            try (InputStream in = getContentResolver().openInputStream(one);
                 java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                finishWith(jsonTextResult(bos.toString("UTF-8")));
            } catch (Exception e) {
                finishWith(result(false, false, null, 0, 0, 0, "读取文件失败: " + e.getMessage()));
            }
            return;
        }
        List<Uri> uris = new ArrayList<>();
        if (data.getClipData() != null) {
            ClipData clip = data.getClipData();
            for (int k = 0; k < clip.getItemCount(); k++) uris.add(clip.getItemAt(k).getUri());
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        if (uris.isEmpty()) { finishWith(result(false, true, null, 0, 0, 0, null)); return; }

        File dir = new File(getFilesDir(), "Music");
        if (!dir.exists() && !dir.mkdirs()) {
            finishWith(result(false, false, null, 0, 0, 0, "无法创建音乐目录"));
            return;
        }

        JSONArray files = new JSONArray();
        int added = 0, failed = 0, skipped = 0;
        for (Uri uri : uris) {
            try {
                String name = sanitize(displayName(uri));
                File target = new File(dir, name);
                if (target.exists()) { skipped++; continue; }   // 幂等：同名跳过
                long len = 0;
                try (InputStream in = getContentResolver().openInputStream(uri);
                     OutputStream out = new FileOutputStream(target)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); len += n; }
                }
                JSONObject f = new JSONObject();
                f.put("name", name);
                f.put("size", len);
                f.put("duration", durationOf(uri));
                f.put("title", tagOf(uri, MediaMetadataRetriever.METADATA_KEY_TITLE));
                f.put("album", tagOf(uri, MediaMetadataRetriever.METADATA_KEY_ALBUM));
                files.put(f);
                added++;
            } catch (Exception e) {
                failed++;
            }
        }
        finishWith(result(true, false, files, added, failed, skipped, null));
    }

    private String displayName(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && !n.trim().isEmpty()) return n.trim();
            }
        } catch (Exception ignored) {}
        return "audio_" + System.currentTimeMillis() + ".mp3";
    }

    // 与桌面 sanitizeFileName（main.js 804-806）同白名单：非法字符 → _
    private static String sanitize(String name) {
        String s = String.valueOf(name == null ? "" : name)
                .replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (s.length() > 120) {
            int dot = s.lastIndexOf('.');
            String ext = (dot >= 0 && s.length() - dot <= 6) ? s.substring(dot) : "";
            s = s.substring(0, 120 - ext.length()) + ext;
        }
        return s.isEmpty() ? "audio_" + System.currentTimeMillis() + ".mp3" : s;
    }

    private long durationOf(Uri uri) {
        MediaMetadataRetriever m = new MediaMetadataRetriever();
        try {
            m.setDataSource(this, uri);
            String d = m.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            return d == null ? 0 : Long.parseLong(d);
        } catch (Exception e) {
            return 0;
        } finally {
            try { m.release(); } catch (Exception ignored) {}
        }
    }

    // compileSdk 37：METADATA_KEY_* 为 int 键，extractMetadata(int)→String（CI 编译错误实证）
    private String tagOf(Uri uri, int key) {
        MediaMetadataRetriever m = new MediaMetadataRetriever();
        try {
            m.setDataSource(this, uri);
            String v = m.extractMetadata(key);
            return v == null ? "" : v;
        } catch (Exception e) {
            return "";
        } finally {
            try { m.release(); } catch (Exception ignored) {}
        }
    }

    private JSONObject jsonTextResult(String text) {
        JSONObject r = new JSONObject();
        try {
            r.put("ok", true);
            r.put("cancelled", false);
            r.put("text", text == null ? "" : text);
        } catch (Exception ignored) {}
        return r;
    }

    private JSONObject result(boolean ok, boolean cancelled, JSONArray files, int added, int failed, int skipped, String err) {
        JSONObject r = new JSONObject();
        try {
            r.put("ok", ok);
            r.put("cancelled", cancelled);
            if (files != null) {
                r.put("dir", "应用内置音乐库");
                r.put("files", files);
                r.put("added", added);
                r.put("failed", failed);
                r.put("skipped", skipped);
            }
            if (err != null) r.put("err", err);
        } catch (Exception ignored) {}
        return r;
    }

    private void finishWith(JSONObject result) {
        if (resolved) return;
        resolved = true;
        OnResult cb = pending;
        pending = null;
        if (cb != null) cb.onResult(result);
        finish();
    }

    @Override
    protected void onDestroy() {
        if (!resolved) finishWith(result(false, true, null, 0, 0, 0, null));
        super.onDestroy();
    }
}
