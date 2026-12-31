package mx.yavoi.pasajero;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        // Capacitor consumes the initial plugin list while BridgeActivity starts.
        // Register local plugins before that bridge is created.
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
        if (uri == null || !"mx.yavoi.pasajero".equals(uri.getScheme()) ||
            !"stripe-return".equals(uri.getHost()) || !"/complete".equals(uri.getPath()) ||
            uri.getUserInfo() != null || uri.getPort() != -1 || bridge == null) return;
        android.net.Uri.Builder target = android.net.Uri.parse(bridge.getLocalUrl()).buildUpon()
            .path("/portal.html").clearQuery().fragment("profile");
        String status = uri.getQueryParameter("electronic_setup");
        String session = uri.getQueryParameter("setup_session_id");
        if ("cancelled".equals(status)) target.appendQueryParameter("electronic_setup", "cancelled");
        else if ("success".equals(status) && session != null && session.matches("cs_(test|live)_[A-Za-z0-9]+")) {
            target.appendQueryParameter("electronic_setup", "success");
            target.appendQueryParameter("setup_session_id", session);
        } else return;
        String destination = target.build().toString();
        bridge.getWebView().post(() -> bridge.getWebView().loadUrl(destination));
        intent.setData(null);
    }
}
