package com.vocalscope.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.OutputStream;

@CapacitorPlugin(name = "WavWriter")
public class WavWriterPlugin extends Plugin {
    private OutputStream output;
    private boolean choosing;

    @PluginMethod
    public synchronized void choose(PluginCall call) {
        if (choosing || output != null) {
            call.reject("请先完成当前导出");
            return;
        }
        String mime = call.getString("mimeType", "audio/wav");
        if (!"audio/wav".equals(mime) && !"text/csv".equals(mime)
                && !"application/octet-stream".equals(mime)) {
            call.reject("不支持的文件类型");
            return;
        }
        // 使用本机对 .wav 的映射，让系统给重名文件加序号时保留扩展名。
        if ("audio/wav".equals(mime)) {
            String nativeMime = MimeTypeMap.getSingleton().getMimeTypeFromExtension("wav");
            if (nativeMime != null && nativeMime.startsWith("audio/")) mime = nativeMime;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime)
            .putExtra(Intent.EXTRA_TITLE, call.getString("filename", "recording.wav"));
        choosing = true;
        try {
            startActivityForResult(call, intent, "chosen");
        } catch (RuntimeException e) {
            choosing = false;
            call.reject("无法打开文件选择器", e);
        }
    }

    @ActivityCallback
    private synchronized void chosen(PluginCall call, ActivityResult result) {
        choosing = false;
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.resolve(new JSObject().put("canceled", true));
            return;
        }
        try {
            ContentResolver resolver = getContext().getContentResolver();
            try {
                output = resolver.openOutputStream(uri, "wt");
            } catch (FileNotFoundException | UnsupportedOperationException | IllegalArgumentException e) {
                // 部分文档提供器只接受 w。仅在打开文件时重试，不能重复写入已有块。
                output = resolver.openOutputStream(uri, "w");
            }
            if (output == null) throw new IOException("No stream");
            call.resolve(new JSObject().put("canceled", false));
        } catch (IOException | RuntimeException e) {
            call.reject("无法打开目标文件", e);
        }
    }

    @PluginMethod
    public synchronized void append(PluginCall call) {
        try {
            if (output == null) throw new IOException("No stream");
            output.write(Base64.decode(call.getString("data"), Base64.NO_WRAP));
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("文件写入失败，请检查剩余空间", e);
        }
    }

    @PluginMethod
    public synchronized void close(PluginCall call) {
        try {
            if (output != null) output.close();
            call.resolve();
        } catch (IOException e) {
            call.reject("文件保存失败", e);
        } finally {
            output = null;
        }
    }

    @Override
    protected synchronized void handleOnDestroy() {
        choosing = false;
        try {
            if (output != null) output.close();
        } catch (IOException e) {
            android.util.Log.w("WavWriter", "Closing pending export", e);
        } finally {
            output = null;
        }
    }
}
