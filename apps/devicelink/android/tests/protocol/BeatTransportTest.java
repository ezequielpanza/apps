package com.chezteam.devicelink;

import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/** Loopback test of the same HTTP transport used by the app. No production access. */
public class BeatTransportTest {
    static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    public static void main(String[] args) throws Exception {
        AtomicInteger requests = new AtomicInteger(), invalid = new AtomicInteger();
        AtomicLong uploaded = new AtomicLong(), downloaded = new AtomicLong();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            requests.incrementAndGet();
            if (!"Bearer test-token".equals(exchange.getRequestHeaders().getFirst("Authorization"))) invalid.incrementAndGet();
            if (!"DeviceLink".equals(exchange.getRequestHeaders().getFirst("User-Agent"))) invalid.incrementAndGet();
            byte[] input = exchange.getRequestBody().readAllBytes();
            uploaded.addAndGet(input.length);
            String path = exchange.getRequestURI().getPath();
            String response;
            if (path.equals(DeviceHttp.BEAT_PATH) && exchange.getRequestMethod().equals("GET") && input.length == 0) {
                response = requests.get() == 7
                    ? "{\"commands\":[{\"id\":\"test-1\",\"type\":\"get_speed\",\"payload\":{}}]}"
                    : "{\"commands\":[]}";
            } else if (path.equals("/api/device/result") && exchange.getRequestMethod().equals("POST")) {
                response = "{\"accepted\":true}";
            } else { invalid.incrementAndGet(); response = "{}"; }
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            downloaded.addAndGet(bytes.length);
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        try {
            for (int i = 0; i < 6; i++) {
                HttpURLConnection c = (HttpURLConnection) new URL(base + DeviceHttp.BEAT_PATH).openConnection();
                try { check(DeviceHttp.execute(c, "test-token", null).equals("{\"commands\":[]}")); }
                finally { c.disconnect(); }
            }
            check(requests.get() == 6 && uploaded.get() == 0 && downloaded.get() == 90);
            System.out.println("Idle: 6 requests, 0 request-body bytes, 90 response-body bytes");
            long before = downloaded.get();
            HttpURLConnection beat = (HttpURLConnection) new URL(base + DeviceHttp.BEAT_PATH).openConnection();
            try { check(DeviceHttp.execute(beat, "test-token", null).contains("get_speed")); }
            finally { beat.disconnect(); }
            HttpURLConnection result = (HttpURLConnection) new URL(base + "/api/device/result").openConnection();
            String payload = "{\"commandId\":\"test-1\",\"response\":{\"speedKmh\":12}}";
            try { check(DeviceHttp.execute(result, "test-token", payload).contains("accepted")); }
            finally { result.disconnect(); }
            check(requests.get() == 8 && invalid.get() == 0);
            check(uploaded.get() == payload.getBytes(StandardCharsets.UTF_8).length);
            System.out.println("Requested sample: 2 requests, " + uploaded.get() + " request-body bytes, " + (downloaded.get()-before) + " response-body bytes");
            check(DeviceHttp.retrySeconds(0,10)==10 && DeviceHttp.retrySeconds(1,10)==10
                && DeviceHttp.retrySeconds(2,10)==20 && DeviceHttp.retrySeconds(8,10)==60
                && DeviceHttp.retrySeconds(8,60)==60);
            System.out.println("Transport, authentication and backoff: PASS");
        } finally { server.stop(0); }
    }
}
