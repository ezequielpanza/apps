package com.chezteam.devicelink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        CommandPollScheduler.ensureScheduled(context)
        CommandPollingService.start(context)
    }
}
