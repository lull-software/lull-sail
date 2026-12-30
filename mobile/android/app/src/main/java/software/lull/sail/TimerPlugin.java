package software.lull.sail;

import android.Manifest;
import android.app.NotificationManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONArray;
import org.json.JSONException;

/** Rings when a timer is up, also when the app is closed by then. */
@CapacitorPlugin(name = "SailTimers", permissions = @Permission(alias = "notify", strings = Manifest.permission.POST_NOTIFICATIONS))
public class TimerPlugin extends Plugin {

    private NotificationManager notifications() {
        return getContext().getSystemService(NotificationManager.class);
    }

    @PluginMethod
    public void allowed(PluginCall call) {
        PermissionState asked = getPermissionState("notify");
        boolean off = asked == PermissionState.GRANTED && !notifications().areNotificationsEnabled();
        call.resolve(new JSObject().put("state", (off ? PermissionState.DENIED : asked).toString()));
    }

    @PluginMethod
    public void ask(PluginCall call) {
        if (getPermissionState("notify") == PermissionState.GRANTED) allowed(call);
        else requestPermissionForAlias("notify", call, "asked");
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        allowed(call);
    }

    /** All the timers that run, in place of the ones before. */
    @PluginMethod
    public void plan(PluginCall call) {
        try {
            TimerReceiver.plan(getContext(), call.getArray("timers"));
            call.resolve();
        } catch (JSONException e) {
            call.reject(e.getMessage(), "failed");
        }
    }

    /** Ends the ring of these timers. */
    @PluginMethod
    public void hush(PluginCall call) throws JSONException {
        JSONArray ids = call.getArray("ids");
        for (int i = 0; i < ids.length(); i++) notifications().cancel(ids.getInt(i));
        call.resolve();
    }
}
