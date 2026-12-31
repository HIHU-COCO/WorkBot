package com.hihucoco.workbot.mobile;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.util.Set;
import java.util.HashSet;
import java.util.Arrays;

/** Dedicated client for the WorkBot mobile site. No JS-to-native bridge or device permissions. */
public final class MainActivity extends Activity {
    private static final String ROOT = BuildConfig.PORTAL;
    private static final String HOME = ROOT + "/mobile/";
    private static final Set<String> ENDPOINTS = new HashSet<>(Arrays.asList(
        HOME, HOME + "mobile.js", HOME + "mobile.css", HOME + "icon.png", HOME + "manifest.webmanifest",
        ROOT + "/api/state", ROOT + "/api/login", ROOT + "/api/logout", ROOT + "/api/mobile/phone"
    ));
    private WebView browser;
    private Button retry;

    @SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        FrameLayout frame = new FrameLayout(this);
        if (Build.VERSION.SDK_INT >= 35) {
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        browser = new WebView(this);
        frame.addView(browser, new FrameLayout.LayoutParams(-1, -1));
        retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setTextColor(Color.rgb(37, 99, 235));
        retry.setOnClickListener(v -> open());
        frame.addView(retry, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        setContentView(frame);
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " WorkBotMobile/1");
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, false);
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.getUrl().toString().equals(HOME);
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (ENDPOINTS.contains(request.getUrl().toString())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) failed();
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) failed();
            }
        });
        open();
    }

    private void open() { retry.setVisibility(View.GONE); browser.setVisibility(View.VISIBLE); browser.loadUrl(HOME); }
    private void failed() { browser.setVisibility(View.GONE); retry.setVisibility(View.VISIBLE); }
    @Override protected void onPause() { browser.onPause(); CookieManager.getInstance().flush(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); browser.onResume(); }
    @Override protected void onDestroy() { browser.destroy(); super.onDestroy(); }
}
