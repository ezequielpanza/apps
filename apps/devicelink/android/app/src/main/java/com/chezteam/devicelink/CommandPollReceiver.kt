package com.chezteam.devicelink
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
class CommandPollReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (ConnectionState.enabled(context) && !TransportSettings.websocket(context)) CommandPollingService.start(context)
    }
}
