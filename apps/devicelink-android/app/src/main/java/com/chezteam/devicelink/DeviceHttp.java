package com.chezteam.devicelink;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;

/** Transport shared by the Beat and explicitly requested responses. */
public final class DeviceHttp {
    public static final String BEAT_PATH = "/api/device/commands";
    private DeviceHttp() {}

    public static String execute(HttpURLConnection connection, String token, String body) throws IOException {
        connection.setRequestMethod(body == null ? "GET" : "POST");
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(25000);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Authorization", "Bearer " + token);
        // Android's default agent may include the OS build and device model.
        connection.setRequestProperty("User-Agent", "DeviceLink");
        connection.setRequestProperty("Accept", "application/json");
        if (body != null) {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setFixedLengthStreamingMode(bytes.length);
            try (java.io.OutputStream out = connection.getOutputStream()) { out.write(bytes); }
        }
        int status = connection.getResponseCode();
        if (status < 200 || status >= 300) throw new IOException("HTTP " + status);
        try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = in.read(buffer)) != -1) {
                if (out.size() + count > 1048576) throw new IOException("Respuesta demasiado grande");
                out.write(buffer, 0, count);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }
    public static long retrySeconds(int failures, long interval) {
        if (failures <= 0) return interval;
        return Math.max(interval, Math.min(60L, 5L << Math.min(failures, 4)));
    }
}
