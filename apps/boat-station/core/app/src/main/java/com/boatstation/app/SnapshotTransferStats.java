package com.boatstation.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONException;
import org.json.JSONObject;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.temporal.TemporalAdjusters;
import java.util.Map;

final class SnapshotTransferStats {
    private static final String PREFS = "boat_station_snapshot_transfer_stats";
    private static final DateTimeFormatter DATE = DateTimeFormatter.ISO_LOCAL_DATE;

    private SnapshotTransferStats() {}

    static synchronized void record(Context context, long bytes) {
        if (context == null || bytes <= 0L) return;
        LocalDate today = LocalDate.now();
        LocalDate weekStart = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        String dayKey = "day." + today.format(DATE);
        String weekKey = "week." + weekStart.format(DATE);
        editor.putLong(dayKey, prefs.getLong(dayKey, 0L) + bytes);
        editor.putLong(weekKey, prefs.getLong(weekKey, 0L) + bytes);
        editor.putLong("lastAt", System.currentTimeMillis());
        for (Map.Entry<String, ?> entry : prefs.getAll().entrySet()) {
            String key = entry.getKey();
            try {
                if (key.startsWith("day.") && LocalDate.parse(key.substring(4), DATE).isBefore(today.minusDays(14))) editor.remove(key);
                else if (key.startsWith("week.") && LocalDate.parse(key.substring(5), DATE).isBefore(weekStart.minusWeeks(6))) editor.remove(key);
            } catch (Exception ignored) {}
        }
        editor.apply();
    }

    static String summary(Context context) {
        LocalDate today = LocalDate.now();
        LocalDate weekStart = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONObject result = new JSONObject();
        try {
            result.put("lastAt", prefs.getLong("lastAt", 0L));
            result.put("dayBytes", prefs.getLong("day." + today.format(DATE), 0L));
            result.put("weekBytes", prefs.getLong("week." + weekStart.format(DATE), 0L));
        } catch (JSONException ignored) {}
        return result.toString();
    }
}