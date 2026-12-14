package PACKAGE_NAME;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.RemoteViews;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Scanner;
import java.util.TimeZone;

// Android schedules updates at the configured interval and drops them when
// the instance is deleted. Persist the mode only. No quotes or API bodies.
public final class FeedWidget extends AppWidgetProvider {
  private static final String API = "PUBLIC_API";
  private static final String MODE = "xyz.myboon.FEED_MODE";
  private static final String[] MODES = {"Latest", "Calendar", "Activity"};
  private static final int[] TABS = {R.id.feed_latest, R.id.feed_calendar, R.id.feed_activity};
  private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

  // Only the newest refresh for a live instance may publish a result.
  private static final Map<Integer, Object> refreshes = new HashMap<>();

  private static SharedPreferences prefs(Context context) {
    return context.getSharedPreferences("feed_widget", Context.MODE_PRIVATE);
  }

  @Override public void onDeleted(Context context, int[] ids) {
    synchronized (refreshes) {
      for (int id: ids) {
        refreshes.remove(id);
        prefs(context).edit().remove("mode" + id).apply();
      }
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
    final Object refresh = new Object();
    synchronized (refreshes) {
      for (int id: ids) refreshes.put(id, refresh);
    }
    final PendingResult pending = goAsync();
    new Thread(() -> {
      try {
        Tile[] tiles = new Tile[MODES.length];
        for (int id: ids) {
          synchronized (refreshes) {
            if (refreshes.get(id) != refresh) continue;
          }
          int mode = prefs(context).getInt("mode" + id, 0);
          if (tiles[mode] == null) tiles[mode] = read(mode);
          synchronized (refreshes) {
            if (refreshes.get(id) != refresh) continue;
            refreshes.remove(id);
            if (prefs(context).getInt("mode" + id, 0) == mode && AppWidgetManager.getInstance(context).getAppWidgetInfo(id) != null)
              render(context, id, mode, tiles[mode]);
          }
        }
      } finally { pending.finish(); }
    }).start();
  }

  private static class Tile {
    String title = "Open MyBoon", stamp = "Unavailable", query = "";
  }

  private static long instant(String stamp) throws java.text.ParseException {
    SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US);
    parser.setLenient(false);
    return parser.parse(stamp.replaceFirst("\\.\\d+", "")).getTime();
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
      if (observed == null || title.isEmpty() || !id.matches("backpack:(economic|earnings):[a-f0-9]{24}")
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
      item.stamp = when + " · As of " + clock.format(new Date(observed));
      item.query = "&eventId=" + Uri.encode(id) + "&day=" + day + "&expires=" + expires + "&observed=" + observed;
    }
    return item;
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
        mode == 1 ? "/calendar?from=" + date.format(new Date(now - 86400000L)) + "&to=" + date.format(new Date(now + 86400000L)) : "/market/token-heatmap?interval=24h";
      connection = (HttpURLConnection)new URL(API + path).openConnection();
      connection.setConnectTimeout(1000);
      connection.setReadTimeout(1500);
      connection.setUseCaches(false);
      connection.setInstanceFollowRedirects(false);
      if (connection.getResponseCode() != 200) return item;
      JSONObject page;
      try (InputStream stream = connection.getInputStream(); Scanner scanner = new Scanner(stream, "UTF-8")) {
        page = new JSONObject(scanner.useDelimiter("\\A").next());
      }
      if (page.optBoolean("stale") || page.optString("status").equals("stale")) {
        item.stamp = "Out of date";
        return item;
      }
      now = System.currentTimeMillis();
      if (mode == 1) return calendar(page, now);
      JSONArray rows = page.getJSONArray(mode == 0 ? "updates" : "tokens");
      if (rows.length() == 0) return item;
      JSONObject row = rows.getJSONObject(0);
      String title, stamp, query;
      if (mode == 0) {
        String id = row.getString("id");
        if (!id.matches("[a-fA-F0-9-]{36}")) return item;
        title = row.getString("headline");
        stamp = row.getString("publishedAt");
        query = "&updateId=" + id;
      } else {
        String mint = row.getString("address");
        if (!mint.matches("[1-9A-HJ-NP-Za-km-z]{32,44}")) return item;
        title = "Explore public token activity";
        stamp = page.getString("fetchedAt");
        query = "&mint=" + mint;
      }
      long observed = instant(stamp);
      if (observed > now || observed < now - (mode == 0 ? 86400000L : 3600000L)) {
        item.stamp = "Out of date";
        return item;
      }
      if (title.trim().isEmpty()) return item;
      item.title = title;
      item.stamp = new SimpleDateFormat("MMM d · HH:mm", Locale.getDefault()).format(new Date(observed));
      item.query = query + "&observed=" + observed;
    } catch (java.io.IOException offline) { item.stamp = "Offline"; }
    catch (Exception invalid) { item.stamp = "Unavailable"; }
    finally { if (connection != null) connection.disconnect(); }
    return item;
  }

  private static void render(Context context, int id, int mode, Tile item) {
    RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.feed_widget);
    for (int i = 0; i < MODES.length; i++) {
      Intent select = new Intent(context, FeedWidget.class).setAction(MODE).putExtra("id", id).putExtra("mode", i);
      view.setOnClickPendingIntent(TABS[i], PendingIntent.getBroadcast(context, id * 3 + i, select, FLAGS));
      view.setTextColor(TABS[i], i == mode ? 0xFFFFCF77 : 0xFFC6D5DB);
    }
    view.setInt(R.id.feed_line, "setMaxLines", mode == 1 ? 1 : 2);
    view.setTextViewText(R.id.feed_line, item.title);
    view.setTextViewText(R.id.feed_stamp, item.stamp);
    Uri uri = Uri.parse("myboon:///feed?widget=1&tab=" + MODES[mode] + item.query);
    Intent open = new Intent(Intent.ACTION_VIEW, uri, context, MainActivity.class)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    view.setOnClickPendingIntent(R.id.feed_target, PendingIntent.getActivity(context, id, open, FLAGS));
    AppWidgetManager.getInstance(context).updateAppWidget(id, view);
  }
}
