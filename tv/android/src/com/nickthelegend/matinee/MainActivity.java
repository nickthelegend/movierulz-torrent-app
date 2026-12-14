package com.nickthelegend.matinee;

import android.app.Activity;
import android.app.AlertDialog;
import android.widget.EditText;
import android.text.InputType;
import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.net.URLEncoder;

/**
 * Matinee: a full-screen WebView around the bundled page in assets/www/, plus the torrent engine.
 * Remote keys a WebView doesn't deliver usefully (Back, Menu, Info, media keys) go to window.__matineeNativeKey(name);
 * arrows, OK/Enter and digits reach the page as normal keydowns.
 */
public class MainActivity extends Activity {

    static final String TAG = "Matinee";
    static final String START_URL = "file:///android_asset/www/index.html";
    static final int BG = 0xFF1A0F12;

    private WebView webView;
    private Bitmap blankPoster;
    private TorrentEngine engine;
    private final DirectTorrentSearch torrentSearch = new DirectTorrentSearch();
    private MovierulzClient movieSite;
    private static StreamServer stream; // one local port for the app's lifetime, even if the activity is recreated

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        movieSite = new MovierulzClient(this);
        getWindow().getDecorView().setBackgroundColor(BG);
        goImmersive();
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
            StreamServer.DEBUG = true;
            ArchiveFetch.DEBUG = true;
        }

        engine = TorrentEngine.get(this);
        try {
            engine.start();
            if (stream == null) stream = new StreamServer(engine);
        } catch (Throwable t) { // e.g. no native library for this CPU: the page still works, playing over HTTP
            Log.e(TAG, "torrent engine unavailable", t);
            engine = null;
        }

        webView = buildWebView();
        setContentView(webView);
        webView.requestFocus();
        webView.loadUrl(START_URL);
    }

    private WebView buildWebView() {
        WebView wv = new WebView(this);
        wv.setBackgroundColor(BG);
        wv.setVerticalScrollBarEnabled(false);
        wv.setHorizontalScrollBarEnabled(false);
        wv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        wv.setFocusable(true);
        wv.setFocusableInTouchMode(true);

        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true); // file:// page reading archive.org and the local stream server
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        wv.addJavascriptInterface(new Bridge(), "MatineeNative");

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Log.e(TAG, "WebView renderer gone (crashed=" + detail.didCrash() + "); restarting");
                if (view == webView) {
                    ((ViewGroup) view.getParent()).removeView(view);
                    view.destroy();
                    webView = null;
                    recreate();
                }
                return true;
            }
        });

        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
                EditText input = new EditText(MainActivity.this);
                input.setSingleLine(true);
                input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
                input.setText(defaultValue);
                input.setSelectAllOnFocus(true);
                new AlertDialog.Builder(MainActivity.this).setTitle(message).setView(input)
                        .setPositiveButton("Save", (d, w) -> result.confirm(input.getText().toString()))
                        .setNegativeButton("Cancel", (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel()).show();
                input.requestFocus();
                return true;
            }
            @Override
            public Bitmap getDefaultVideoPoster() {
                if (blankPoster == null) blankPoster = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
                return blankPoster;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                String line = m.message() + "  [" + m.sourceId() + ":" + m.lineNumber() + "]";
                switch (m.messageLevel()) {
                    case ERROR: Log.e(TAG, line); break;
                    case WARNING: Log.w(TAG, line); break;
                    default: Log.i(TAG, line);
                }
                return true;
            }
        });
        return wv;
    }

    // ---- Remote keys ------------------------------------------------------------------------------------------

    private static String nativeKeyName(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_BACK: return "back";
            case KeyEvent.KEYCODE_MENU: return "menu";
            case KeyEvent.KEYCODE_INFO: return "info";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: return "playpause";
            case KeyEvent.KEYCODE_MEDIA_PLAY: return "play";
            case KeyEvent.KEYCODE_MEDIA_PAUSE: return "pause";
            case KeyEvent.KEYCODE_MEDIA_STOP: return "pause";
            case KeyEvent.KEYCODE_MEDIA_REWIND: return "rew";
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: return "ff";
            case KeyEvent.KEYCODE_MEDIA_NEXT: return "next";
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS: return "prev";
            case KeyEvent.KEYCODE_SEARCH: return "search";
            default: return null;
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        final String name = nativeKeyName(event.getKeyCode());
        if (name == null || webView == null) return super.dispatchKeyEvent(event);
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            final boolean isBack = event.getKeyCode() == KeyEvent.KEYCODE_BACK;
            webView.evaluateJavascript(
                    "window.__matineeNativeKey ? window.__matineeNativeKey('" + name + "') : 'missing'",
                    result -> { if (isBack && "\"missing\"".equals(result)) finish(); });
        }
        return true;
    }

    // ---- JS bridge: window.MatineeNative ----------------------------------------------------------------------

    final class Bridge {
        @JavascriptInterface public void exit() { runOnUiThread(MainActivity.this::finish); }

        @JavascriptInterface
        public void keepScreenOn(final boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    if (webView != null) webView.setKeepScreenOn(false); // the WebView's own hold outlives the video
                }
            });
        }

        @JavascriptInterface
        public String version() {
            try {
                PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                return pi.versionName;
            } catch (Exception e) {
                return "1.0.0";
            }
        }

        @JavascriptInterface
        public String platform() {
            UiModeManager ui = (UiModeManager) getSystemService(Context.UI_MODE_SERVICE);
            boolean tv = ui != null && ui.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
            return tv ? "android-tv" : "android";
        }

        /** True when torrents work on this device (the native library loaded). */
        @JavascriptInterface public boolean torrents() { return engine != null && stream != null; }

        @JavascriptInterface public String startTorrentSearch(String query) { return torrentSearch.start(query); }
        @JavascriptInterface public String pollTorrentSearch(String id) { return torrentSearch.poll(id); }
        @JavascriptInterface public void cancelTorrentSearch(String id) { torrentSearch.cancel(id); }
        @JavascriptInterface public String movieOrigin() { return movieSite.origin(); }
        @JavascriptInterface public void clearMovieCache() { movieSite.clearCache(); }
        @JavascriptInterface public String startMoviePage(String path) { return movieSite.start(path); }
        @JavascriptInterface public String pollMoviePage(String id) { return movieSite.poll(id); }
        @JavascriptInterface public void cancelMoviePage(String id) { movieSite.cancel(id); }

        @JavascriptInterface public boolean prepareTorrent(String id, String magnet, String info) {
            return engine != null && engine.prepare(id, magnet, info);
        }

        @JavascriptInterface public String torrentFiles(String id) { return engine != null ? engine.torrentFiles(id) : "{}"; }

        @JavascriptInterface
        public String open(String id, String file, String info) {
            if (engine == null || stream == null) return "";
            return engine.open(id, file, info) ? url(id, file) : ""; // "" = not a video: the page won't stream it
        }

        @JavascriptInterface
        public boolean keep(String id, String file, String info) { return engine != null && engine.keep(id, file, info); }

        @JavascriptInterface public void pause(String id) { if (engine != null) engine.pause(id); }

        @JavascriptInterface public void resume(String id) { if (engine != null) engine.resume(id); }

        @JavascriptInterface public void remove(String id) { if (engine != null) engine.remove(id); }

        @JavascriptInterface public void drop(String id, String file) { if (engine != null) engine.drop(id, file); }

        @JavascriptInterface public String status() { return engine != null ? engine.status() : "[]"; }

        @JavascriptInterface public String storage() { return engine != null ? engine.storage() : "{}"; }

        @JavascriptInterface
        public String url(String id, String file) {
            if (stream == null) return "";
            try {
                return "http://127.0.0.1:" + stream.port() + "/s/" + URLEncoder.encode(id, "UTF-8").replace("+", "%20")
                        + "/" + URLEncoder.encode(file, "UTF-8").replace("+", "%20");
            } catch (Exception e) {
                return "";
            }
        }
    }

    // ---- Full screen ------------------------------------------------------------------------------------------

    @SuppressWarnings("deprecation")
    private void goImmersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            goImmersive();
            if (webView != null) webView.requestFocus();
        }
    }

    // ---- Lifecycle --------------------------------------------------------------------------------------------

    @Override
    protected void onStart() {
        super.onStart();
        if (engine != null) engine.resumeAll();
    }

    @Override
    protected void onStop() {
        if (engine != null) engine.pauseAll(); // no downloading behind the viewer's back
        super.onStop();
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.evaluateJavascript("window.__matineeLifecycle && window.__matineeLifecycle('pause')", null);
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
            webView.evaluateJavascript("window.__matineeLifecycle && window.__matineeLifecycle('resume')", null);
        }
    }

    @Override
    protected void onDestroy() {
        torrentSearch.close();
        if (movieSite != null) movieSite.close();
        if (webView != null) {
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null) parent.removeView(webView);
            webView.stopLoading();
            webView.destroy();
            webView = null;
        }
        if (isFinishing() && engine != null) engine.stop();
        super.onDestroy();
    }
}
