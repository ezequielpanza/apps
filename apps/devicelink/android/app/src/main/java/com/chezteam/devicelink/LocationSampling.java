package com.chezteam.devicelink;

/** Single GPS subscription, shared by all explicitly active demands. */
public final class LocationSampling {
    public interface Driver {
        void start(long intervalMs);
        void stop();
    }
    private final Driver driver;
    private long interval;
    public LocationSampling(Driver driver) { this.driver = driver; }
    public long interval() { return interval; }
    public static int normalSeconds(long seconds) {
        return seconds == 5 || seconds == 10 || seconds == 30 || seconds == 60 || seconds == 120 ? (int)seconds : 30;
    }
    public static long plan(boolean permitted, boolean visible, boolean visibleGps,
                            boolean monitoring, boolean geofence, boolean speedAlarm,
                            boolean liveGps, boolean liveSpeed, long liveMs,
                            boolean pointRequest, long normalMs) {
        if (!permitted) return 0;
        long result = Long.MAX_VALUE;
        if ((visible && visibleGps) || monitoring || geofence) result = normalMs;
        if (liveGps) result = Math.min(result, Math.max(1000, liveMs));
        if (speedAlarm || liveSpeed || pointRequest) result = Math.min(result, 1000);
        return result == Long.MAX_VALUE ? 0 : result;
    }
    /** A failed start leaves no recorded subscription. Caller handles the exception. */
    public void reconcile(long desired) {
        if (desired == interval) return;
        if (interval != 0) {
            try { driver.stop(); } finally { interval = 0; }
        }
        if (desired > 0) {
            try { driver.start(desired); interval = desired; }
            catch (RuntimeException e) {
                try { driver.stop(); } catch (RuntimeException ignored) {}
                throw e;
            }
        }
    }
    public static boolean freshForRequest(long measuredNs, long requestedNs, long nowNs) {
        return measuredNs >= requestedNs && measuredNs <= nowNs && nowNs - measuredNs <= 5_000_000_000L;
    }
}
