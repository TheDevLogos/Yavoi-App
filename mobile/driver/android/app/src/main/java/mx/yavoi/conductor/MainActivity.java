package mx.yavoi.conductor;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        // Capacitor consumes the initial plugin list while BridgeActivity starts.
        // Register local plugins before that bridge is created.
        registerPlugin(YavoiNavigationPlugin.class);
        registerPlugin(YavoiDevicePermissionsPlugin.class);
        registerPlugin(YavoiGoogleAuthPlugin.class);
        registerPlugin(YavoiReminderPlugin.class);
        super.onCreate(savedInstanceState);
        handleStripeReturn(getIntent());
    }
    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleStripeReturn(intent);
    }

    private void handleStripeReturn(android.content.Intent intent) {
        android.net.Uri uri = intent == null ? null : intent.getData();
        if (uri == null || !"mx.yavoi.conductor".equals(uri.getScheme()) ||
            !"stripe-return".equals(uri.getHost()) || !"/complete".equals(uri.getPath()) ||
            uri.getUserInfo() != null || uri.getPort() != -1 || bridge == null) return;
        android.net.Uri.Builder target = android.net.Uri.parse(bridge.getLocalUrl()).buildUpon()
            .path("/portal.html").clearQuery().fragment("profile");
        target.appendQueryParameter("stripe_connect_return", "1");
        String destination = target.build().toString();
        bridge.getWebView().post(() -> bridge.getWebView().loadUrl(destination));
        intent.setData(null);
    }
}
