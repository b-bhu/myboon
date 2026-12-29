package expo.modules.storydata

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class StoryDataPreferenceModule : Module() {
  private var registered: Context? = null
  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (registered != null) publish(context)
    }
  }

  private fun publish(context: Context) {
    val status = context.getSystemService(ConnectivityManager::class.java)?.restrictBackgroundStatus
    // A user exemption for this app still means Data Saver is switched on.
    sendEvent("onDataPreference", mapOf("reduced" to (status != ConnectivityManager.RESTRICT_BACKGROUND_STATUS_DISABLED)))
  }

  private fun stop() {
    registered?.unregisterReceiver(receiver)
    registered = null
  }

  override fun definition() = ModuleDefinition {
    Name("StoryDataPreference")
    Events("onDataPreference")
    OnStartObserving {
      val context = appContext.reactContext?.applicationContext ?: return@OnStartObserving
      val filter = IntentFilter(ConnectivityManager.ACTION_RESTRICT_BACKGROUND_CHANGED)
      if (Build.VERSION.SDK_INT >= 33) {
        context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        context.registerReceiver(receiver, filter)
      }
      registered = context
      publish(context)
    }
    OnStopObserving { stop() }
    OnDestroy { stop() }
  }
}
