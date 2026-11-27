package com.mkpeditor.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Thin native shell: hosts the HTML/JS editor in a WebView (served from bundled assets,
 * fully offline) and provides file open / save through Android's Storage Access Framework.
 */
public class MainActivity extends Activity {
    private static final int REQ_OPEN = 1, REQ_SAVE = 2;
    private WebView web;
    private final ByteArrayOutputStream stash = new ByteArrayOutputStream();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");
        web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html");
    }

    private void js(final String code) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (web != null) web.evaluateJavascript(code, null);
            }
        });
    }

    private String displayName(Uri uri) {
        String name = null;
        try (Cursor c = getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (i >= 0) name = c.getString(i);
            }
        } catch (Exception ignored) { }
        if (name == null) {
            String p = uri.getLastPathSegment();
            name = p == null ? "file" : p.substring(p.lastIndexOf('/') + 1);
        }
        return name;
    }

    public class Bridge {
        @JavascriptInterface
        public void openFiles() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                            | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                    startActivityForResult(i, REQ_OPEN);
                }
            });
        }

        @JavascriptInterface
        public void stashReset() {
            synchronized (stash) { stash.reset(); }
        }

        @JavascriptInterface
        public void stashChunk(String b64) {
            byte[] b = Base64.decode(b64, Base64.DEFAULT);
            synchronized (stash) { stash.write(b, 0, b.length); }
        }

        /** Writes the stashed bytes over an existing document. Returns "OK" or "ERR:...". */
        @JavascriptInterface
        public String writeStash(String uri) {
            try {
                return writeStashTo(Uri.parse(uri));
            } catch (Exception e) {
                return "ERR: " + e.getMessage();
            }
        }

        @JavascriptInterface
        public void saveAs(final String name) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("application/octet-stream");
                    i.putExtra(Intent.EXTRA_TITLE, name);
                    startActivityForResult(i, REQ_SAVE);
                }
            });
        }
    }

    private String writeStashTo(Uri uri) throws Exception {
        byte[] data;
        synchronized (stash) { data = stash.toByteArray(); }
        OutputStream os = null;
        try {
            try {
                os = getContentResolver().openOutputStream(uri, "wt");
            } catch (Exception first) {
                os = getContentResolver().openOutputStream(uri, "w");
            }
            if (os == null) return "ERR: cannot open file for writing";
            os.write(data);
            os.flush();
            return "OK";
        } finally {
            if (os != null) try { os.close(); } catch (Exception ignored) { }
        }
    }

    @Override
    protected void onActivityResult(int req, int res, final Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_OPEN) {
            if (res != RESULT_OK || data == null) { js("NativeIO.cancelled()"); return; }
            final List<Uri> uris = new ArrayList<>();
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
            for (Uri u : uris) {
                try {
                    getContentResolver().takePersistableUriPermission(u,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } catch (Exception ignored) { }
            }
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        for (Uri u : uris) {
                            js("NativeIO.fileBegin(" + JSONObject.quote(displayName(u)) + "," + JSONObject.quote(u.toString()) + ")");
                            try (InputStream in = getContentResolver().openInputStream(u)) {
                                if (in == null) throw new Exception("cannot read " + u);
                                byte[] buf = new byte[255000];
                                int n;
                                while (true) {
                                    n = 0;
                                    int r;
                                    while (n < buf.length && (r = in.read(buf, n, buf.length - n)) > 0) n += r;
                                    if (n <= 0) break;
                                    js("NativeIO.fileChunk('" + Base64.encodeToString(buf, 0, n, Base64.NO_WRAP) + "')");
                                    if (n < buf.length) break;
                                }
                            }
                            js("NativeIO.fileEnd()");
                        }
                        js("NativeIO.allDone()");
                    } catch (Exception e) {
                        js("NativeIO.error(" + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
                    }
                }
            }).start();
        } else if (req == REQ_SAVE) {
            if (res != RESULT_OK || data == null || data.getData() == null) {
                js("NativeIO.saveAsDone(false,'Cancelled','')");
                return;
            }
            final Uri uri = data.getData();
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        String r = writeStashTo(uri);
                        if ("OK".equals(r)) js("NativeIO.saveAsDone(true,''," + JSONObject.quote(uri.toString()) + ")");
                        else js("NativeIO.saveAsDone(false," + JSONObject.quote(r) + ",'')");
                    } catch (Exception e) {
                        js("NativeIO.saveAsDone(false," + JSONObject.quote(String.valueOf(e.getMessage())) + ",'')");
                    }
                }
            }).start();
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("(window.__back&&window.__back())", value -> {
            if (!"true".equals(value)) finish();
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        // let the editor flush its autosave draft
        js("window.dispatchEvent(new Event('beforeunload'))");
    }
}
