package com.boatstation.app;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public final class BatteryChartHistoryStoreTest {
    @Test public void fifoSurvivesStoreRestartAndOnlyConfirmedRowsArePruned() throws Exception {
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        String name="chart-history-queue-isolated-test.db";context.deleteDatabase(name);
        long now=System.currentTimeMillis(),old=now-10L*24*60*60*1000;
        BatteryChartHistoryStore store=new BatteryChartHistoryStore(context,name);
        JSONObject first=new JSONObject().put("time",old).put("voltage",13.1).put("arbitraryNewField",7);
        JSONObject second=new JSONObject().put("time",now).put("soc",74).put("batteries",new JSONArray().put(new JSONObject().put("id","A").put("current",4)));
        assertTrue(store.appendObserved(first.toString()));assertTrue(store.appendObserved(second.toString()));
        assertEquals(2,store.queueStatus().getInt("pending"));
        store.close();

        store=new BatteryChartHistoryStore(context,name);
        JSONArray afterRestart=store.pendingRows(50);assertEquals(2,afterRestart.length());
        assertEquals(old,afterRestart.getJSONObject(0).getLong("time"));
        assertEquals(13.1,afterRestart.getJSONObject(0).getDouble("voltage"),0.0001);
        assertEquals(2,store.markConfirmedThrough(now));
        assertEquals(0,store.queueStatus().getInt("pending"));
        assertEquals(now,store.queueStatus().getLong("lastConfirmed"));
        // A newly queued old row remains pending regardless of age.
        JSONObject pendingOld=new JSONObject().put("time",old-1).put("current",-2);
        assertTrue(store.appendObserved(pendingOld.toString()));
        assertEquals(1,store.queueStatus().getInt("pending"));
        assertEquals(1,store.pendingRows(50).length());
        store.close();context.deleteDatabase(name);
    }
}
