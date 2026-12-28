package com.chezteam.devicelink;

/** Monotonic time, in milliseconds. Failed attempts never move the loss time. */
public final class RemoteConnectionWindow {
    private boolean connected;
    private long lostAt = -1;
    private long timeoutMs = 30_000;
    public void timeout(long ms) { timeoutMs = ms; }
    public boolean connected() { return connected; }
    public void lost(long now) {
        if (!connected) return;
        connected = false;
        lostAt = now;
    }
    public long deadline() { return lostAt < 0 ? -1 : lostAt + timeoutMs; }
    public boolean expire(long now) {
        long end = deadline();
        if (end < 0 || now < end) return false;
        lostAt = -1;
        return true;
    }
    /** Returns true if the previous outage had already expired before authentication. */
    public boolean authenticate(long now) {
        boolean expired = expire(now);
        connected = true;
        lostAt = -1;
        return expired;
    }
    public boolean allowed(long now) { return connected || (deadline() >= 0 && now < deadline()); }
    public static boolean pongExpired(long now, long lastPong, long pingSeconds) {
        return now - lastPong > pingSeconds * 2500;
    }
    public void reset() { connected = false; lostAt = -1; }
}
