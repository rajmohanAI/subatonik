package com.weftoncopper.subatonik

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Reconnects to the laptop after the phone restarts. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) { AlertService.start(c) }
}
