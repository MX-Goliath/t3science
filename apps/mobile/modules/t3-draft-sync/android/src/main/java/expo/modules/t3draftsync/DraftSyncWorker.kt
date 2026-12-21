package expo.modules.t3draftsync

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Log
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.common.LifecycleState
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

class DraftSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
  internal class Run(val id: String = UUID.randomUUID().toString()) {
    val result = CompletableDeferred<Boolean>()
  }

  internal companion object {
    val running = AtomicReference<Run?>()
  }

  override suspend fun doWork(): Result {
    val connectivity = applicationContext.getSystemService(ConnectivityManager::class.java)
    val network = connectivity.getNetworkCapabilities(connectivity.activeNetwork)
    if (network?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) != true) return retryLater()
    val host = (applicationContext as ReactApplication).reactHost ?: return retryLater()
    if (host.lifecycleState == LifecycleState.RESUMED) return Result.success()

    // Periodic work and the first Wi-Fi connection can arrive together. Both use the UI's
    // React host so only one replica ever writes the draft files.
    val run = Run()
    if (!running.compareAndSet(null, run)) return Result.success()
    return try {
      val ready = withContext(Dispatchers.IO) { host.start().waitForCompletion(20, TimeUnit.SECONDS) }
      if (!ready) return retryLater()
      withContext(Dispatchers.Main.immediate) {
        if (host.lifecycleState == LifecycleState.RESUMED) return@withContext Result.success()
        val context = host.currentReactContext ?: return@withContext retryLater()
        val data = Arguments.createMap().apply { putString("id", run.id) }
        HeadlessJsTaskContext.getInstance(context).startTask(
          HeadlessJsTaskConfig("T3DraftSync", data, 45_000, true)
        )
        if (withTimeoutOrNull(40_000) { run.result.await() } == true) Result.success()
        else retryLater()
      }
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (error: Exception) {
      Log.w("T3DraftSync", "Could not start background sync", error)
      retryLater()
    } finally {
      running.compareAndSet(run, null)
    }
  }

  private fun retryLater() = if (runAttemptCount < 3) Result.retry() else Result.success()
}
