package expo.modules.t3draftsync

import android.net.NetworkCapabilities
import android.net.NetworkRequest
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.TimeUnit

private const val PERIODIC = "t3.drafts.periodic"
private const val ON_WIFI = "t3.drafts.on-wifi"

class T3DraftSyncModule : Module() {
  private val manager get() = WorkManager.getInstance(requireNotNull(appContext.reactContext))
  private val constraints = Constraints.Builder()
    .setRequiredNetworkRequest(
      NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(),
      NetworkType.UNMETERED,
    )
    .build()

  override fun definition() = ModuleDefinition {
    Name("T3DraftSync")

    Function("isHeadless") { DraftSyncWorker.running.get() != null }
    Function("finish") { id: String, success: Boolean ->
      DraftSyncWorker.running.get()?.takeIf { it.id == id }?.result?.complete(success)
      Unit
    }

    AsyncFunction("configure") { enabled: Boolean ->
      if (enabled) {
        val work = PeriodicWorkRequestBuilder<DraftSyncWorker>(15, TimeUnit.MINUTES)
          .setInitialDelay(15, TimeUnit.MINUTES)
          .setConstraints(constraints)
          .build()
        manager.enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, work)
      } else {
        manager.cancelUniqueWork(PERIODIC)
        manager.cancelUniqueWork(ON_WIFI)
      }
      Unit
    }

    AsyncFunction("schedule") {
      val work = OneTimeWorkRequestBuilder<DraftSyncWorker>()
        .setConstraints(constraints)
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
        .build()
      manager.enqueueUniqueWork(ON_WIFI, ExistingWorkPolicy.KEEP, work)
      Unit
    }
  }
}
