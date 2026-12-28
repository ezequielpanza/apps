package com.chezteam.devicelink;

/** Pure routing policy. WAIT must never fall back to the default network. */
public final class NetworkPolicy {
    public enum Route { WIFI, DEFAULT, WAIT }
    private NetworkPolicy() {}
    public static boolean validWifi(boolean wifi, boolean vpn, boolean internet, boolean validated) {
        return wifi && !vpn && internet && validated;
    }
    public static Route route(boolean wifiOnly, boolean validWifi) {
        return !wifiOnly ? Route.DEFAULT : validWifi ? Route.WIFI : Route.WAIT;
    }
}
