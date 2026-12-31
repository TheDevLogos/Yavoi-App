package mx.yavoi.conductor;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
// Compatibility receiver: legacy alarms no longer display local tips.
// The server owns the two daily informational notifications through FCM.
public class YavoiReminderReceiver extends BroadcastReceiver {
    public static final String CHANNEL_ID = "yavoi_tips";
    @Override public void onReceive(Context context, Intent ignored) { }
}
