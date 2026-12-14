package com.boatstation.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;

public final class StationSnapshotStore extends SQLiteOpenHelper {
    private static final String DB_NAME = "boat_station_snapshots.db";
    // Add nullable identity columns without replacing existing snapshot rows.
    private static final int DB_VERSION = 3;
    private static final long RETENTION_MS = 7L * 24L * 60L * 60L * 1000L;
    private static final int MAX_SNAPSHOT_CHARS = 256 * 1024;
    private static volatile StationSnapshotStore instance;
    private final Context context;

    public static StationSnapshotStore get(Context context) {
        if (instance == null) synchronized (StationSnapshotStore.class) {
            if (instance == null) instance = new StationSnapshotStore(context.getApplicationContext());
        }
        return instance;
    }

    private StationSnapshotStore(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
        this.context = context.getApplicationContext();
    }

    @Override public void onCreate(SQLiteDatabase db) {
        ensureSnapshotSchema(db);
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        // Additive/idempotent only: do not drop, rename, or import any legacy
        // Boat Station database as part of opening this new snapshot store.
        db.beginTransaction();
        try {
            ensureSnapshotSchema(db);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    private static void ensureSnapshotSchema(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS snapshots (time_ms INTEGER PRIMARY KEY, boat_id TEXT, station_id TEXT, payload TEXT NOT NULL)");
        if (!hasColumn(db, "snapshots", "boat_id")) db.execSQL("ALTER TABLE snapshots ADD COLUMN boat_id TEXT");
        if (!hasColumn(db, "snapshots", "station_id")) db.execSQL("ALTER TABLE snapshots ADD COLUMN station_id TEXT");
        db.execSQL("CREATE INDEX IF NOT EXISTS snapshots_by_time ON snapshots(time_ms)");
        db.execSQL("CREATE INDEX IF NOT EXISTS snapshots_by_boat_station_time ON snapshots(boat_id, station_id, time_ms)");
    }

    private static boolean hasColumn(SQLiteDatabase db, String table, String column) {
        try (Cursor cursor = db.rawQuery("PRAGMA table_info(" + table + ")", null)) {
            while (cursor.moveToNext()) if (column.equalsIgnoreCase(cursor.getString(1))) return true;
        }
        return false;
    }

    public synchronized boolean add(String raw) {
        if (raw == null || raw.length() == 0 || raw.length() > MAX_SNAPSHOT_CHARS) return false;
        try {
            JSONObject snapshot = new JSONObject(raw);
            long time = snapshot.optLong("time", 0L);
            if (time <= 0L) return false;
            SQLiteDatabase db = getWritableDatabase();
            ContentValues values = new ContentValues();
            values.put("time_ms", time);
            putIdentity(values, "boat_id", snapshot.optString("boatId", ""));
            putIdentity(values, "station_id", snapshot.optString("stationId", ""));
            values.put("payload", snapshot.toString());
            if (db.insertWithOnConflict("snapshots", null, values, SQLiteDatabase.CONFLICT_REPLACE) < 0L) return false;
            db.delete("snapshots", "time_ms < ?", new String[]{String.valueOf(System.currentTimeMillis() - RETENTION_MS)});
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static void putIdentity(ContentValues values, String key, String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty() || "null".equalsIgnoreCase(value)) values.putNull(key);
        else if (value.length() <= 160 && value.indexOf(0) < 0) values.put(key, value);
        else values.putNull(key);
    }

    /** Imports battery-history samples as explicitly partial snapshots. The legacy source is
     * read-only; conflicts with a full 5-second snapshot are merged without replacing it. */
    public synchronized String importLegacyBatteryHistory(String raw) {
        return importBatteryHistoryRows(raw, "localStorage:bs.batteries.history.v1");
    }

    /** Read a bounded page from the 1.2.233 local chart-history database without modifying it. */
    public synchronized String importExistingBatteryChartHistoryPage(long afterTime, int requestedLimit, String boatId, String stationId) {
        JSONObject result = new JSONObject();
        File sourceFile = context.getDatabasePath("boat_station_battery_chart_history.db");
        if (!sourceFile.isFile()) {
            try { result.put("done", true); result.put("unavailable", true); result.put("next", afterTime); }
            catch (JSONException ignored) {}
            return result.toString();
        }
        int limit = Math.max(1, Math.min(100, requestedLimit));
        long cutoff = System.currentTimeMillis() - RETENTION_MS;
        JSONArray rows = new JSONArray();
        SQLiteDatabase source = null;
        long next = afterTime;
        try {
            source = SQLiteDatabase.openDatabase(sourceFile.getAbsolutePath(), null, SQLiteDatabase.OPEN_READONLY);
            try (Cursor cursor = source.rawQuery("SELECT time_ms, row_json, origin FROM chart_rows WHERE time_ms >= ? AND time_ms > ? AND time_ms <= ? ORDER BY time_ms ASC LIMIT ?",
                    new String[]{String.valueOf(cutoff), String.valueOf(afterTime), String.valueOf(System.currentTimeMillis() + 60_000L), String.valueOf(limit)})) {
                while (cursor.moveToNext()) {
                    long time = cursor.getLong(0);
                    JSONObject row = new JSONObject(cursor.getString(1));
                    row.put("time", time);
                    row.put("legacyOrigin", cursor.getString(2));
                    putIdentityJson(row, "boatId", boatId);
                    putIdentityJson(row, "stationId", stationId);
                    rows.put(row);
                    next = time;
                }
            }
        } catch (Exception error) {
            try { result.put("error", String.valueOf(error.getMessage())); result.put("done", true); }
            catch (JSONException ignored) {}
            return result.toString();
        } finally {
            if (source != null) source.close();
        }
        String imported = importBatteryHistoryRows(rows.toString(), "sqlite:boat_station_battery_chart_history.db/chart_rows");
        try {
            JSONObject status = new JSONObject(imported);
            for (java.util.Iterator<String> keys = status.keys(); keys.hasNext();) {
                String key = keys.next(); result.put(key, status.get(key));
            }
            result.put("next", next);
            result.put("done", rows.length() < limit);
        } catch (JSONException ignored) {}
        return result.toString();
    }

    private String importBatteryHistoryRows(String raw, String sourceName) {
        final long cutoff = System.currentTimeMillis() - RETENTION_MS;
        JSONObject result = new JSONObject();
        int imported = 0, merged = 0, skipped = 0;
        if (raw == null || raw.length() > MAX_SNAPSHOT_CHARS) {
            try { result.put("imported", 0); result.put("merged", 0); result.put("skipped", 0); result.put("error", "batch_too_large"); }
            catch (JSONException ignored) {}
            return result.toString();
        }
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            JSONArray rows = new JSONArray(raw);
            if (rows.length() > 200) throw new JSONException("batch_too_large");
            for (int i = 0; i < rows.length(); i++) {
                JSONObject source = rows.optJSONObject(i);
                if (source == null) { skipped++; continue; }
                long time = source.optLong("time", 0L);
                if (time < cutoff || time <= 0L || time > System.currentTimeMillis() + 60_000L) { skipped++; continue; }

                JSONObject batteryHistory = new JSONObject(source.toString());
                batteryHistory.put("source", sourceName);
                batteryHistory.put("partial", true);
                JSONObject payload = new JSONObject()
                        .put("time", time)
                        .put("source", "legacy_battery_history_import")
                        .put("completeness", "partial")
                        .put("batteryHistory", batteryHistory);
                putIdentityJson(payload, "boatId", source.optString("boatId", ""));
                putIdentityJson(payload, "stationId", source.optString("stationId", ""));

                boolean didMerge = false, existed = false;
                try (Cursor cursor = db.rawQuery("SELECT payload FROM snapshots WHERE time_ms = ?", new String[]{String.valueOf(time)})) {
                    if (cursor.moveToFirst()) {
                        existed = true;
                        JSONObject existing = new JSONObject(cursor.getString(0));
                        // Idempotence: retain an already-imported battery row and preserve
                        // any full snapshot fields stored at the same timestamp.
                        if (!existing.has("batteryHistory")) {
                            existing.put("batteryHistory", batteryHistory);
                            existing.put("batteryHistorySource", sourceName);
                            ContentValues values = new ContentValues();
                            putIdentity(values, "boat_id", existing.optString("boatId", ""));
                            putIdentity(values, "station_id", existing.optString("stationId", ""));
                            values.put("payload", existing.toString());
                            db.update("snapshots", values, "time_ms = ?", new String[]{String.valueOf(time)});
                            didMerge = true;
                        }
                    } else {
                        ContentValues values = new ContentValues();
                        values.put("time_ms", time);
                        putIdentity(values, "boat_id", payload.optString("boatId", ""));
                        putIdentity(values, "station_id", payload.optString("stationId", ""));
                        values.put("payload", payload.toString());
                        if (db.insertWithOnConflict("snapshots", null, values, SQLiteDatabase.CONFLICT_IGNORE) >= 0L) imported++;
                        else skipped++;
                    }
                }
                if (didMerge) merged++;
                else if (existed) skipped++;
            }
            db.delete("snapshots", "time_ms < ?", new String[]{String.valueOf(cutoff)});
            db.setTransactionSuccessful();
        } catch (Exception error) {
            imported = 0; merged = 0; skipped = 0;
            try { result.put("error", String.valueOf(error.getMessage())); } catch (JSONException ignored) {}
        } finally {
            db.endTransaction();
        }
        try { result.put("imported", imported); result.put("merged", merged); result.put("skipped", skipped); result.put("cutoff", cutoff); }
        catch (JSONException ignored) {}
        return result.toString();
    }

    private static void putIdentityJson(JSONObject target, String key, String raw) throws JSONException {
        String value = raw == null ? "" : raw.trim();
        if (!value.isEmpty() && !"null".equalsIgnoreCase(value) && value.length() <= 160 && value.indexOf(0) < 0) target.put(key, value);
    }

    public synchronized String summary(int requestedHours) {
        int hours = Math.max(1, Math.min(168, requestedHours));
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor cursor = db.rawQuery("SELECT COUNT(*), COALESCE(MIN(time_ms),0), COALESCE(MAX(time_ms),0), COALESCE(SUM(LENGTH(payload)),0) FROM snapshots WHERE time_ms >= ?",
                new String[]{String.valueOf(System.currentTimeMillis() - hours * 60L * 60L * 1000L)})) {
            if (!cursor.moveToFirst()) return "{\"count\":0,\"oldest\":0,\"newest\":0,\"bytes\":0}";
            JSONObject result = new JSONObject();
            result.put("count", cursor.getLong(0));
            result.put("oldest", cursor.getLong(1));
            result.put("newest", cursor.getLong(2));
            result.put("bytes", cursor.getLong(3));
            return result.toString();
        } catch (JSONException ignored) {
            return "{\"count\":0,\"oldest\":0,\"newest\":0,\"bytes\":0}";
        }
    }

    public synchronized String page(long afterTime, int requestedLimit) {
        int limit = Math.max(1, Math.min(500, requestedLimit));
        long cutoff = System.currentTimeMillis() - RETENTION_MS;
        JSONArray snapshots = new JSONArray();
        long next = afterTime;
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor cursor = db.rawQuery("SELECT time_ms, payload FROM snapshots WHERE time_ms >= ? AND time_ms > ? ORDER BY time_ms ASC LIMIT ?",
                new String[]{String.valueOf(cutoff), String.valueOf(afterTime), String.valueOf(limit)})) {
            while (cursor.moveToNext()) {
                long time = cursor.getLong(0);
                snapshots.put(new JSONObject(cursor.getString(1)));
                next = time;
            }
        } catch (Exception ignored) {
            return "{\"snapshots\":[],\"next\":0}";
        }
        JSONObject result = new JSONObject();
        try {
            result.put("snapshots", snapshots);
            result.put("next", next);
            result.put("done", snapshots.length() < limit);
        } catch (JSONException ignored) {}
        return result.toString();
    }
}
