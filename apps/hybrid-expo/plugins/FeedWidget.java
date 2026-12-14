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
import java.util.Locale;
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

  private static SharedPreferences prefs(Context context) {
    return context.getSharedPreferences("feed_widget", Context.MODE_PRIVATE);
  }

  @Override public void onDeleted(Context context, int[] ids) {
    for (int id: ids) prefs(context).edit().remove("mode" + id).apply();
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
    new Thread(() -> {
      try {
        Tile[] tiles = new Tile[MODES.length];
        for (int id: ids) {
          int mode = prefs(context).getInt("mode" + id, 0);
          if (tiles[mode] == null) tiles[mode] = read(mode);
          if (prefs(context).getInt("mode" + id, 0) == mode && AppWidgetManager.getInstance(context).getAppWidgetInfo(id) != null)
            render(context, id, mode, tiles[mode]);
        }
      } finally { pending.finish(); }
    }).start();
  }

  private static class Tile {
    String title = "Open MyBoon", stamp = "Unavailable", query = "";
  }

  private static long instant(String stamp) throws Exception {
    SimpleDateFormat parser = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US);
    parser.setLenient(false);
    return parser.parse(stamp.replaceFirst("\\.\\d+", "")).getTime();
  }

  private static Tile read(int mode) {
    Tile item = new Tile();
    HttpURLConnection connection = null;
    try {
      if (API.isEmpty()) return item;
      SimpleDateFormat date = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
      date.setTimeZone(TimeZone.getTimeZone("UTC"));
      long now = System.currentTimeMillis();
      String day = date.format(new Date(now));
      String path = mode == 0 ? "/latest-updates/timeline?limit=1" :
        mode == 1 ? "/calendar?from=" + day + "&to=" + day : "/market/token-heatmap?interval=24h";
      connection = (HttpURLConnection)new URL(API + path).openConnection();
      connection.setConnectTimeout(1000);
      connection.setReadTimeout(1500);
      connection.setUseCaches(false);
      connection.setInstanceFollowRedirects(false);
      if (connection.getResponseCode() != 200) throw new Exception();
      JSONObject page;
      try (InputStream stream = connection.getInputStream(); Scanner scanner = new Scanner(stream, "UTF-8")) {
        page = new JSONObject(scanner.useDelimiter("\\A").next());
      }
      if (page.optBoolean("stale") || page.optString("status").equals("stale")) {
        item.stamp = "Out of date";
        return item;
      }
      JSONArray rows = page.getJSONArray(mode == 0 ? "updates" : mode == 1 ? "events" : "tokens");
      if (rows.length() == 0) return item;
      JSONObject row = rows.getJSONObject(0);
      String title, stamp, query;
      if (mode == 0) {
        String id = row.getString("id");
        if (!id.matches("[a-fA-F0-9-]{36}")) return item;
        title = row.getString("headline");
        stamp = row.getString("publishedAt");
        query = "&updateId=" + id;
      } else if (mode == 1) {
        String id = row.getString("id");
        if (!id.matches("backpack:(economic|earnings):[a-f0-9]{24}")) return item;
        title = row.getString("title");
        stamp = page.getString("generatedAt");
        query = "&eventId=" + Uri.encode(id) + "&day=" + day;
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
    } catch (Exception ignored) { item.stamp = "Offline"; }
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
    view.setTextViewText(R.id.feed_line, item.title);
    view.setTextViewText(R.id.feed_stamp, item.stamp);
    Uri uri = Uri.parse("myboon:///feed?widget=1&tab=" + MODES[mode] + item.query);
    Intent open = new Intent(Intent.ACTION_VIEW, uri, context, MainActivity.class)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    view.setOnClickPendingIntent(R.id.feed_target, PendingIntent.getActivity(context, id, open, FLAGS));
    AppWidgetManager.getInstance(context).updateAppWidget(id, view);
  }
}
