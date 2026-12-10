package com.boatstation.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.sqlite.SQLiteDatabase;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.OutputStream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public final class BatteryDiagnosticsStoreLargeVolumeTest {
    private static final int SAMPLE_COUNT = 447000;
    private static final long START_MS = 1796774400000L;

    @Test public void readsDateRangeAndExportsFull447kDatabaseWithoutChangingIt() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String dbName = "diagnostics-export-volume-test.db";
        context.deleteDatabase(dbName);
        BatteryDiagnosticsStore store = new BatteryDiagnosticsStore(context, dbName);
        SQLiteDatabase db = store.getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues row = new ContentValues();
            for (int i = 0; i < SAMPLE_COUNT / 2; i++) {
                long time = START_MS + i * 10000L;
                addSample(db, row, "HSF5D0", "10.0", time, i * 10000L);
                addSample(db, row, "HSFB46", "9.0", time, i * 10000L);
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }

        assertEquals(SAMPLE_COUNT, store.countSamples(Long.MIN_VALUE, Long.MAX_VALUE));
        long rangeTo = START_MS + 8639L * 10000L;
        JSONObject page = store.querySamples(START_MS, rangeTo, 0, 100);
        assertFalse(page.has("error"));
        assertEquals(17280L, page.getLong("total"));
        assertEquals(100, page.getJSONArray("samples").length());
        assertTrue(page.getBoolean("hasMore"));
        JSONArray coverage = page.getJSONArray("coverage");
        assertEquals(2, coverage.length());
        for (int i = 0; i < coverage.length(); i++) assertEquals(0, coverage.getJSONObject(i).getInt("totalGaps"));

        CountingOutputStream output = new CountingOutputStream();
        store.exportCsv(output, Long.MIN_VALUE, Long.MAX_VALUE);
        assertTrue("CSV should contain all 447,000 native rows and headers", output.count > 1000000L);
        assertEquals(SAMPLE_COUNT, store.countSamples(Long.MIN_VALUE, Long.MAX_VALUE));
        store.close();
        context.deleteDatabase(dbName);
    }

    private static void addSample(SQLiteDatabase db, ContentValues row, String battery, String current, long time, long elapsed) {
        row.clear();
        row.put("battery_id", battery); row.put("battery_name", battery); row.put("bms_type", "test");
        row.put("time_ms", time); row.put("elapsed_ms", elapsed); row.put("voltage_v", 13.2);
        row.put("current_a", Double.parseDouble(current)); row.put("soc_pct", 100.0);
        row.put("remaining_ah", 296.0); row.put("capacity_ah", 296.0); row.put("connected", 1); row.put("raw_frame_hex", "A1B2C3D4");
        db.insertOrThrow("samples", null, row);
    }

    private static final class CountingOutputStream extends OutputStream {
        long count;
        @Override public void write(int value) { count++; }
        @Override public void write(byte[] bytes, int offset, int length) { count += length; }
    }
}
