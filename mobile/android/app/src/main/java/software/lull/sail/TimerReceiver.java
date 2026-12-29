package software.lull.sail;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The alarm of each timer that runs, and what happens when it goes off. Android forgets alarms when
 * the phone restarts, so they are saved too.
 */
public class TimerReceiver extends BroadcastReceiver {

    private static final String SAVED = "timers";
    /** The phone was off when it ended. After this long, nobody waits for the ring any more. */
    private static final long TOO_LATE_MS = 10 * 60_000;

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
                plan(context, saved(context));
                return;
            }
            int id = intent.getIntExtra("id", 0);
            JSONArray others = new JSONArray();
            JSONArray all = saved(context);
            for (int i = 0; i < all.length(); i++)
                if (all.getJSONObject(i).getInt("id") != id) others.put(all.get(i));
            save(context, others);
            ring(context, id, intent.getStringExtra("title"));
        } catch (JSONException e) {
            // Only this class writes what is saved.
            throw new IllegalStateException(e);
        }
    }

    static void plan(Context context, JSONArray timers) throws JSONException {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        JSONArray before = saved(context);
        long now = System.currentTimeMillis();
        // One that is due rings any moment, so it is left alone.
        for (int i = 0; i < before.length(); i++)
            if (before.getJSONObject(i).getLong("at") > now) alarms.cancel(goesOff(context, before.getJSONObject(i)));
        save(context, timers);
        boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms();
        for (int i = 0; i < timers.length(); i++) {
            JSONObject timer = timers.getJSONObject(i);
            long at = timer.getLong("at");
            if (at < now - TOO_LATE_MS) continue;
            PendingIntent goesOff = goesOff(context, timer);
            if (exact) alarms.setAlarmClock(new AlarmManager.AlarmClockInfo(at, opensApp(context)), goesOff);
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, goesOff);
        }
    }

    private static void ring(Context context, int id, String title) {
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel("timers", "Timers", NotificationManager.IMPORTANCE_HIGH);
        AudioAttributes alarm = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(Uri.parse("android.resource://" + context.getPackageName() + "/raw/ring"), alarm);
        channel.enableVibration(true);
        notifications.createNotificationChannel(channel);
        Notification timeIsUp = new Notification.Builder(context, "timers")
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText("Time is up.")
            // Without this, Android keeps an alarm sound quiet on a silent phone.
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(opensApp(context))
            .setAutoCancel(true)
            .build();
        notifications.notify(id, timeIsUp);
    }

    private static PendingIntent goesOff(Context context, JSONObject timer) throws JSONException {
        int id = timer.getInt("id");
        Intent intent = new Intent(context, TimerReceiver.class).putExtra("id", id).putExtra("title", timer.getString("title"));
        return PendingIntent.getBroadcast(
            context,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static PendingIntent opensApp(Context context) {
        Intent app = new Intent(context, MainActivity.class);
        return PendingIntent.getActivity(context, 0, app, PendingIntent.FLAG_IMMUTABLE);
    }

    private static JSONArray saved(Context context) throws JSONException {
        return new JSONArray(context.getSharedPreferences(SAVED, Context.MODE_PRIVATE).getString(SAVED, "[]"));
    }

    private static void save(Context context, JSONArray timers) {
        context.getSharedPreferences(SAVED, Context.MODE_PRIVATE).edit().putString(SAVED, timers.toString()).apply();
    }
}
