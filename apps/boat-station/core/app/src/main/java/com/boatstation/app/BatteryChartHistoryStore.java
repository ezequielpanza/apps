package com.boatstation.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONObject;

/** Durable queue and local cache for the chart's bank-level samples. */
public final class BatteryChartHistoryStore extends SQLiteOpenHelper {
    private static final String DB_NAME = "boat_station_battery_chart_history.db";
    private static final int DB_VERSION = 1;
    private static final long CONFIRMED_RETENTION_MS = 7L * 24 * 60 * 60 * 1000;
    private static volatile BatteryChartHistoryStore instance;

    public static BatteryChartHistoryStore get(Context context) {
        if (instance == null) synchronized (BatteryChartHistoryStore.class) {
            if (instance == null) instance = new BatteryChartHistoryStore(context.getApplicationContext());
        }
        return instance;
    }

    private BatteryChartHistoryStore(Context context) { this(context, DB_NAME); }
    BatteryChartHistoryStore(Context context, String databaseName) { super(context.getApplicationContext(), databaseName, null, DB_VERSION); }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE chart_rows (time_ms INTEGER PRIMARY KEY, row_json TEXT NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'bms')");
        db.execSQL("CREATE INDEX chart_rows_pending_fifo ON chart_rows(confirmed,time_ms)");
        db.execSQL("CREATE TABLE chart_meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) { }

    /** Insert exactly the supplied row. A repeated timestamp is a no-op, never an overwrite. */
    public synchronized boolean appendObserved(String json) {
        try {
            JSONObject row = new JSONObject(json);
            long time = row.optLong("time", 0L);
            if (time <= 0) return false;
            SQLiteDatabase db = getWritableDatabase();
            ContentValues values = new ContentValues();
            values.put("time_ms", time);
            values.put("row_json", row.toString());
            values.put("confirmed", 0);
            values.put("origin", "bms");
            db.insertWithOnConflict("chart_rows", null, values, SQLiteDatabase.CONFLICT_IGNORE);
            return true;
        } catch (Exception ignored) { return false; }
    }

    /** One-time lossless copy of legacy graph rows. Existing rows and their JSON are retained. */
    public synchronized int importLegacy(String json) {
        try {
            JSONArray rows = new JSONArray(json);
            SQLiteDatabase db = getWritableDatabase();
            int inserted = 0;
            db.beginTransaction();
            try {
                for (int i = 0; i < rows.length(); i++) {
                    JSONObject row = rows.optJSONObject(i);
                    if (row == null || row.optLong("time", 0L) <= 0) continue;
                    ContentValues values = new ContentValues();
                    values.put("time_ms", row.optLong("time"));
                    values.put("row_json", row.toString());
                    values.put("confirmed", 0);
                    values.put("origin", "legacy");
                    if (db.insertWithOnConflict("chart_rows", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1) inserted++;
                }
                db.setTransactionSuccessful();
            } finally { db.endTransaction(); }
            return inserted;
        } catch (Exception ignored) { return -1; }
    }

    public synchronized JSONArray pendingRows(int limit) {
        JSONArray rows = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT row_json FROM chart_rows WHERE confirmed=0 ORDER BY time_ms ASC LIMIT ?", new String[]{String.valueOf(Math.max(1, Math.min(100, limit)))})) {
            while (c.moveToNext()) rows.put(new JSONObject(c.getString(0)));
        } catch (Exception ignored) { }
        return rows;
    }

    public synchronized int markConfirmedThrough(long timeMs) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues values = new ContentValues(); values.put("confirmed", 1);
        int count = db.update("chart_rows", values, "confirmed=0 AND time_ms<=?", new String[]{String.valueOf(timeMs)});
        ContentValues meta = new ContentValues(); meta.put("key", "last_confirmed"); meta.put("value", timeMs); db.insertWithOnConflict("chart_meta", null, meta, SQLiteDatabase.CONFLICT_REPLACE);
        db.delete("chart_rows", "confirmed=1 AND time_ms<?", new String[]{String.valueOf(System.currentTimeMillis() - CONFIRMED_RETENTION_MS)});
        return count;
    }

    public synchronized JSONObject queueStatus() {
        JSONObject result = new JSONObject();
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor c = db.rawQuery("SELECT COUNT(*),MIN(time_ms) FROM chart_rows WHERE confirmed=0", null)) {
            if (c.moveToFirst()) { result.put("pending", c.getInt(0)); if (!c.isNull(1)) result.put("oldestPending", c.getLong(1)); }
        } catch (Exception ignored) { }
        try (Cursor c = db.rawQuery("SELECT value FROM chart_meta WHERE key='last_confirmed'", null)) {
            if (c.moveToFirst()) result.put("lastConfirmed", c.getLong(0));
        } catch (Exception ignored) { }
        try(Cursor c=db.rawQuery("SELECT MIN(time_ms),MAX(time_ms),COUNT(*) FROM chart_rows",null)){if(c.moveToFirst()){if(!c.isNull(0))result.put("firstTime",c.getLong(0));if(!c.isNull(1))result.put("lastTime",c.getLong(1));result.put("total",c.getInt(2));}}catch(Exception ignored){}
        return result;
    }

    public synchronized JSONArray rows(long from, long to, int limit) {
        JSONArray rows = new JSONArray();
        try {
            SQLiteDatabase db=getReadableDatabase();int safeLimit=Math.max(1,Math.min(5000,limit)),total=0;
            try(Cursor count=db.rawQuery("SELECT COUNT(*) FROM chart_rows WHERE time_ms>=? AND time_ms<=?",new String[]{String.valueOf(from),String.valueOf(to)})){if(count.moveToFirst())total=count.getInt(0);}
            int stride=Math.max(1,(int)Math.ceil(total/(double)safeLimit)),index=0;
            try(Cursor c=db.rawQuery("SELECT row_json FROM chart_rows WHERE time_ms>=? AND time_ms<=? ORDER BY time_ms ASC",new String[]{String.valueOf(from),String.valueOf(to)})){
                while(c.moveToNext()){if(index%stride==0||index==total-1)rows.put(new JSONObject(c.getString(0)));index++;}
            }
        } catch (Exception ignored) { }
        return rows;
    }
}
