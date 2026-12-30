package mx.yavoi.conductor;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
@CapacitorPlugin(name="YavoiReminder")
public class YavoiReminderPlugin extends Plugin {
    private void cancelLegacyAlarm() {
        AlarmManager alarms = (AlarmManager) getContext().getSystemService(AlarmManager.class);
        PendingIntent pending = PendingIntent.getBroadcast(getContext(), 8004,
            new Intent(getContext(), YavoiReminderReceiver.class),
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (pending != null) { alarms.cancel(pending); pending.cancel(); }
    }
    @Override public void load() { cancelLegacyAlarm(); }
    @PluginMethod public void schedule(PluginCall call) { cancelLegacyAlarm(); call.resolve(); }
    @PluginMethod public void cancel(PluginCall call) { cancelLegacyAlarm(); call.resolve(); }
}
