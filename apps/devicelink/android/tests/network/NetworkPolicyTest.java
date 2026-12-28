package com.chezteam.devicelink;

public final class NetworkPolicyTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }
    public static void main(String[] args) {
        check(NetworkPolicy.validWifi(true, false, true, true));
        check(!NetworkPolicy.validWifi(false, false, true, true)); // cellular
        check(!NetworkPolicy.validWifi(true, false, true, false)); // captive portal
        check(!NetworkPolicy.validWifi(true, true, true, true)); // VPN
        check(!NetworkPolicy.validWifi(true, false, false, false)); // local only
        check(NetworkPolicy.route(true, true) == NetworkPolicy.Route.WIFI);
        check(NetworkPolicy.route(true, false) == NetworkPolicy.Route.WAIT);
        check(NetworkPolicy.route(false, false) == NetworkPolicy.Route.DEFAULT);
        // Wi-Fi -> cellular -> offline -> unvalidated Wi-Fi -> validated Wi-Fi.
        boolean[] wifi = {true, false, false, false, true};
        NetworkPolicy.Route[] expected = {NetworkPolicy.Route.WIFI, NetworkPolicy.Route.WAIT,
            NetworkPolicy.Route.WAIT, NetworkPolicy.Route.WAIT, NetworkPolicy.Route.WIFI};
        for (int i = 0; i < wifi.length; i++) check(NetworkPolicy.route(true, wifi[i]) == expected[i]);
        System.out.println("NetworkPolicy: 13 assertions passed");
    }
}
