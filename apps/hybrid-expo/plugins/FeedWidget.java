package PACKAGE_NAME;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

// Android schedules updates at the configured interval and drops them when
// the instance is deleted. Persist the mode only. No quotes or API bodies.
public final class FeedWidget extends AppWidgetProvider {
  private static final String API = "PUBLIC_API";
  private static final String MODE = "xyz.myboon.FEED_MODE";
  private static final String[] MODES = {"Latest", "Calendar", "Activity"};
  private static final int[] TABS = {R.id.feed_latest, R.id.feed_calendar, R.id.feed_activity};
  private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

  // All instance changes and completion callbacks run on the receiver's main thread.
  // Share one in-flight read per mode. Never queue requests behind slow network calls.
  private static final Refresh[] active = new Refresh[MODES.length];
  private static final ThreadPoolExecutor workers = new ThreadPoolExecutor(
    0, MODES.length, 15, TimeUnit.SECONDS, new SynchronousQueue<>());

  private static SharedPreferences prefs(Context context) {
    return context.getSharedPreferences("feed_widget", Context.MODE_PRIVATE);
  }

  private static final class Refresh {
    final Set<Integer> ids = new HashSet<>();
    final Handler main = new Handler(Looper.getMainLooper());
    final int mode;
    final Context context;
    final Runnable done;
    final Runnable timeout;
    Future<?> request;

    Refresh(Context context, int mode, Runnable done) {
      this.context = context;
      this.mode = mode;
      this.timeout = () -> finish(retry(mode, "Timed out"));
      this.done = done;
    }

    void start() {
      main.postDelayed(timeout, 7500);
      try {
        request = workers.submit(() -> {
          Tile item = read(mode);
          main.post(() -> finish(item));
        });
      } catch (RejectedExecutionException busy) {
        finish(new Tile());
      }
    }

    void finish(Tile item) {
      if (active[mode] != this) return;
      active[mode] = null;
      main.removeCallbacks(timeout);
      if (request != null) request.cancel(true);
      try {
        for (int id : ids) {
          if (AppWidgetManager.getInstance(context).getAppWidgetInfo(id) != null)
            render(context, id, mode, item);
        }
      } finally { done.run(); }
    }
  }

  private static void detach(int id, int keepMode) {
    for (Refresh job : active) {
      if (job != null && job.mode != keepMode && job.ids.remove(id) && job.ids.isEmpty())
        job.finish(null);
    }
  }

  @Override public void onDeleted(Context context, int[] ids) {
    for (int id : ids) {
      detach(id, -1);
      prefs(context).edit().remove("mode" + id).apply();
    }
  }

  @Override public void onReceive(Context context, Intent intent) {
    int[] ids;
    if (MODE.equals(intent.getAction())) {
      int id = intent.getIntExtra("id", -1), mode = intent.getIntExtra("mode", -1);
      if (mode < 0 || mode >= MODES.length || AppWidgetManager.getInstance(context).getAppWidgetInfo(id) == null) return;
      prefs(context).edit().putInt("mode" + id, mode).apply();
      ids = new int[]{id};
    } else if (AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(intent.getAction())) {
      ids = intent.getIntArrayExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS);
      if (ids == null) return;
    } else {
      super.onReceive(context, intent);
      return;
    }
    final PendingResult pending = goAsync();
    Set<Integer> started = new HashSet<>();
    for (int id : ids) {
      if (AppWidgetManager.getInstance(context).getAppWidgetInfo(id) == null) continue;
      int mode = prefs(context).getInt("mode" + id, 0);
      detach(id, mode);
      render(context, id, mode, new Tile("Refreshing…"));
      if (active[mode] == null) {
        active[mode] = new Refresh(context, mode, () -> {
          started.remove(mode);
          if (started.isEmpty()) pending.finish();
        });
        started.add(mode);
      }
      active[mode].ids.add(id);
    }
    if (started.isEmpty()) pending.finish();
    else for (int mode : new HashSet<>(started)) active[mode].start();
  }

  private static class Tile {
    String title = "Open MyBoon", stamp = "Unavailable", query = "";
    Tile() {}
    Tile(String status) { stamp = status; }
  }

  private static long instant(String stamp) throws java.text.ParseException {
    if (!stamp.matches("\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d(\\.\\d{1,6})?(Z|[+-]\\d\\d:\\d\\d)"))
      throw new java.text.ParseException("Invalid timestamp", 0);
    SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US);
    parser.setLenient(false);
    int dot = stamp.indexOf('.');
    int millis = dot < 0 ? 0 : Integer.parseInt((stamp.substring(dot + 1).split("[Z+-]")[0] + "000").substring(0, 3));
    return parser.parse(stamp.replaceFirst("\\.\\d+", "")).getTime() + millis;
  }

  // The API groups timed events by UTC date. Date-only releases retain
  // their stated day and expire at the end of that day in the device zone.
  private static Tile calendar(JSONObject page, long now) throws Exception {
    Tile item = new Tile();
    String status = page.optString("status");
    if (!status.equals("ready") && !status.equals("partial")) return item;
    JSONArray sources = page.getJSONArray("sources");
    Map<String, Long> observations = new HashMap<>();
    for (int i = 0; i < sources.length(); i++) {
      JSONObject source = sources.getJSONObject(i);
      if (!source.optString("status").matches("ready|partial")) continue;
      long observed = instant(source.getString("fetchedAt"));
      if (observed <= now && now - observed <= 3600000L)
        observations.put(source.getString("type"), observed);
    }
    if (observations.isEmpty()) {
      item.stamp = "Out of date";
      return item;
    }
    JSONArray events = page.getJSONArray("events");
    item.stamp = status.equals("ready") ? "No upcoming events" : "Limited coverage";
    SimpleDateFormat localDay = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US);
    localDay.setLenient(false);
    SimpleDateFormat clock = new SimpleDateFormat("MMM d HH:mm", Locale.getDefault());
    long next = Long.MAX_VALUE;
    for (int i = 0; i < events.length(); i++) {
      JSONObject row = events.optJSONObject(i);
      if (row == null) continue;
      String type = row.optString("type"), id = row.optString("id"), day = row.optString("date");
      String title = row.opt("title") instanceof String ? row.optString("title").trim() : "";
      Long observed = observations.get(type);
      if (observed == null || title.isEmpty() || title.length() > 512 || !id.matches("backpack:(economic|earnings):[a-f0-9]{24}")
          || !id.startsWith("backpack:" + type + ":") || !day.matches("\\d{4}-\\d\\d-\\d\\d")) continue;
      String precision = row.optString("timePrecision");
      long expires;
      boolean timed = precision.equals("time");
      try {
        if (timed) {
          String start = row.optString("startsAt");
          if (!start.startsWith(day + "T") || !start.matches("[0-9-]+T\\d\\d:\\d\\d:\\d\\d(\\.\\d{3})?Z")) continue;
          expires = instant(start);
        } else if (precision.equals("date") && row.isNull("startsAt")) {
          expires = localDay.parse(day + " 23:59:59").getTime() + 999;
        } else continue;
      } catch (java.text.ParseException invalid) { continue; }
      if (expires <= now || expires >= next) continue;
      next = expires;
      String when = timed ? clock.format(new Date(expires)) :
        new SimpleDateFormat("MMM d", Locale.getDefault()).format(new Date(expires)) + " · All day";
      item.title = title;
      item.stamp = when + "\nAs of " + clock.format(new Date(observed));
      item.query = "&eventId=" + Uri.encode(id) + "&day=" + day + "&expires=" + expires + "&observed=" + observed;
    }
    return item;
  }

  private static Tile retry(int mode, String reason) {
    return new Tile(reason + " · Tap " + MODES[mode] + " to retry");
  }

  private static Tile read(int mode) {
    Tile item = new Tile();
    HttpURLConnection connection = null;
    try {
      if (API.isEmpty()) return item;
      SimpleDateFormat date = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
      date.setTimeZone(TimeZone.getTimeZone("UTC"));
      long now = System.currentTimeMillis();
      // Include neighbouring UTC days so local midnight never cuts off an event.
      String path = mode == 0 ? "/latest-updates/timeline?limit=1" :
        mode == 1 ? "/calendar?from=" + date.format(new Date(now - 86400000L)) + "&to=" + date.format(new Date(now + 86400000L)) : "/market/activity/timeline";
      connection = (HttpURLConnection)new URL(API + path).openConnection();
      // Keep the overall broadcast deadline in Refresh even on slow mobile networks.
      connection.setConnectTimeout(2500);
      connection.setReadTimeout(5500);
      connection.setUseCaches(false);
      connection.setInstanceFollowRedirects(false);
      if (connection.getResponseCode() != 200) return retry(mode, "Unavailable");
      try (InputStream stream = connection.getInputStream()) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int count; (count = stream.read(buffer)) != -1;) {
          if (Thread.currentThread().isInterrupted() || bytes.size() + count > 512 * 1024) return item;
          bytes.write(buffer, 0, count);
        }
        return parse(mode, new JSONObject(bytes.toString("UTF-8")), System.currentTimeMillis());
      }
    } catch (java.net.SocketTimeoutException timeout) { return retry(mode, "Timed out"); }
    catch (java.io.IOException unavailable) { return retry(mode, "Network error"); }
    catch (Exception invalid) { return item; }
    finally { if (connection != null) connection.disconnect(); }
  }

  private static String activityLabel(String kind) {
    switch (kind) {
      case "trades": return "Trading activity";
      case "wallets": return "Public flows";
      case "liquidity": return "Liquidity update";
      case "discovery": return "Market discovery";
      case "sectors": return "Sector activity";
      case "macro": return "Market sentiment";
      default: return "";
    }
  }

  private static Tile parse(int mode, JSONObject page, long now) throws Exception {
    if (page.optBoolean("stale") || page.optString("status").equals("stale")) return new Tile("Out of date");
    if (mode == 1) return calendar(page, now);
    if (page.has("status") && !page.optString("status").matches("ready|partial")) return new Tile();
    boolean latest = mode == 0;
    JSONObject row = page.getJSONArray(latest ? "updates" : "items").optJSONObject(0);
    if (row == null || !(row.opt("id") instanceof String) || row.optBoolean("withdrawn") ||
        (row.has("status") && !row.optString("status").equals("ready"))) return new Tile();
    String id = row.getString("id");
    String title;
    if (latest) {
      id = id.toLowerCase(Locale.US);
      if (!id.matches("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}") || !(row.opt("headline") instanceof String))
        return new Tile();
      title = row.getString("headline").trim();
    } else {
      if (!id.matches("[a-zA-Z0-9_-]{1,180}")) return new Tile();
      title = activityLabel(row.optString("kind"));
    }
    if (title.isEmpty() || title.length() > 512) return new Tile();
    long observed = instant(row.getString(latest ? "publishedAt" : "observedAt"));
    if (observed > now || now - observed > (latest ? 86400000L : 3600000L)) return new Tile("Out of date");
    Tile item = new Tile();
    item.title = title;
    item.stamp = new SimpleDateFormat("MMM d · HH:mm", Locale.getDefault()).format(new Date(observed));
    item.query = (latest ? "&updateId=" : "&activityEventId=") + id + "&observed=" + observed;
    return item;
  }

  private static void render(Context context, int id, int mode, Tile item) {
    RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.feed_widget);
    for (int i = 0; i < MODES.length; i++) {
      Intent select = new Intent(context, FeedWidget.class).setAction(MODE).putExtra("id", id).putExtra("mode", i);
      view.setOnClickPendingIntent(TABS[i], PendingIntent.getBroadcast(context, id * 3 + i, select, FLAGS));
      view.setTextColor(TABS[i], i == mode ? 0xFFFFCF77 : 0xFFC6D5DB);
    }
    view.setTextViewText(R.id.feed_line, item.title);
    view.setTextViewText(R.id.feed_stamp, item.stamp);
    Uri uri = Uri.parse("myboon:///feed?widget=1&tab=" + MODES[mode] + item.query);
    Intent open = new Intent(Intent.ACTION_VIEW, uri, context, MainActivity.class)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    view.setOnClickPendingIntent(R.id.feed_target, PendingIntent.getActivity(context, id, open, FLAGS));
    AppWidgetManager.getInstance(context).updateAppWidget(id, view);
  }
}
