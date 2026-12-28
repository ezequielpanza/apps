package com.chezteam.devicelink;

/** Minimum warm HTTP/TLS bytes measured on loopback. See BEAT-MEASUREMENT.md. */
public final class BeatEstimate {
    public static final int BYTES_PER_BEAT = 336;
    private BeatEstimate() {}
    public static double kilobytesPerDay(long seconds) {
        if (seconds != 5 && seconds != 10 && seconds != 30 && seconds != 60)
            throw new IllegalArgumentException("Intervalo inválido");
        return (86400.0 / seconds) * BYTES_PER_BEAT / 1000.0;
    }
}
