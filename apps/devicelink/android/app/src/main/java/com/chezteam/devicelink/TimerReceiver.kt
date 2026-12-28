package com.chezteam.devicelink
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
class TimerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) { if (intent.action == ACTION_FIRE) { val pending = goAsync(); EventSender.send(context) { pending.finish() } } }
    companion object { const val ACTION_FIRE = "com.chezteam.devicelink.FIRE" }
}
