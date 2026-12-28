package com.chezteam.devicelink;
import java.util.ArrayList;
import java.util.List;

public class LocationSamplingTest {
    private static void eq(long expected, long actual) {
        if (expected != actual) throw new AssertionError(expected + " != " + actual);
    }
    private static long plan(boolean permission, boolean visible, boolean view, boolean monitor,
                             boolean fence, boolean alarm, boolean gps, boolean speed,
                             long live, boolean point, long normal) {
        return LocationSampling.plan(permission, visible, view, monitor, fence, alarm, gps, speed, live, point, normal);
    }
    public static void main(String[] args) {
        List<String> calls = new ArrayList<>();
        LocationSampling s = new LocationSampling(new LocationSampling.Driver() {
            public void start(long ms) { calls.add("start:" + ms); }
            public void stop() { calls.add("stop"); }
        });
        s.reconcile(plan(true,false,true,false,false,false,false,false,10000,false,30000));
        eq(0, calls.size()); // background idle
        for (int seconds : new int[]{5,10,30,60,120}) {
            eq(seconds, LocationSampling.normalSeconds(seconds));
            s.reconcile(plan(true,true,true,false,false,false,false,false,10000,false,seconds*1000));
            eq(seconds*1000, s.interval());
            int n = calls.size();
            s.reconcile(s.interval()); eq(n, calls.size()); // no duplicate registrations
        }
        eq(30, LocationSampling.normalSeconds(999));
        s.reconcile(plan(true,true,true,true,true,true,true,true,10000,true,30000));
        eq(1000,s.interval());
        s.reconcile(plan(true,false,true,false,false,false,false,false,10000,true,30000));
        eq(1000,s.interval()); // pending request survives background
        s.reconcile(plan(true,false,true,false,true,false,false,false,10000,false,120000));
        eq(120000,s.interval()); // only explicit geofence remains
        s.reconcile(plan(true,false,true,false,false,true,false,false,10000,false,120000));
        eq(1000,s.interval()); // speed alarm
        s.reconcile(plan(false,true,true,true,true,true,true,true,1000,true,30000));
        eq(0,s.interval()); // permission revoked
        for (int i=0;i<100;i++) {
            s.reconcile(plan(true,true,true,false,false,false,false,false,10000,false,30000));
            s.reconcile(plan(true,false,true,false,false,false,false,false,10000,false,30000));
        }
        eq(0,s.interval());
        if (!LocationSampling.freshForRequest(100,100,101) ||
            LocationSampling.freshForRequest(99,100,101) ||
            LocationSampling.freshForRequest(102,100,101) ||
            LocationSampling.freshForRequest(100,100,5_000_000_101L)) throw new AssertionError("freshness");
        LocationSampling broken = new LocationSampling(new LocationSampling.Driver() {
            public void start(long ms) { throw new SecurityException(); }
            public void stop() {}
        });
        try { broken.reconcile(1000); throw new AssertionError("expected failure"); }
        catch (SecurityException expected) { eq(0,broken.interval()); }
        System.out.println("Location sampling: PASS; " + calls.size() + " start/stop operations, 100 focus cycles");
    }
}
