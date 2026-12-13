package expo.modules.t3agentnotifications

import org.json.JSONObject

internal data class DirectThreadState(val phase: String?, val title: String, val event: String)

internal class DirectNotificationState {
  private val threads = mutableMapOf<String, DirectThreadState>()
  private val active = mutableMapOf<String, DirectThreadState>()
  private var synchronized = false

  fun activeThreads(): List<Pair<String, DirectThreadState>> = active.map { it.key to it.value }

  private fun put(id: String, next: DirectThreadState): DirectThreadState? {
    if (next.phase in setOf("running", "waiting_for_approval", "waiting_for_input")) {
      active[id] = next
    } else {
      active.remove(id)
    }
    return threads.put(id, next)
  }

  fun accept(item: JSONObject): List<Pair<String, DirectThreadState>> = when (item.optString("kind")) {
    "snapshot" -> snapshot(item)
    "thread.removed" -> {
      threads.remove(item.getString("threadId"))
      active.remove(item.getString("threadId"))
      emptyList()
    }
    "thread.updated" -> {
      val thread = item.getJSONObject("thread")
      val id = thread.getString("id")
      val next = project(thread, archived = item.optString("location") == "archive")
      val previous = put(id, next)
      if (synchronized && changed(previous, next)) {
        listOf(id to next)
      } else {
        emptyList()
      }
    }
    else -> emptyList()
  }

  private fun snapshot(item: JSONObject): List<Pair<String, DirectThreadState>> {
    if (item.has("resolvedRepositoryIdentityRoots")) return emptyList()
    val previous = threads.toMap()
    threads.clear()
    active.clear()
    val alerts = mutableListOf<Pair<String, DirectThreadState>>()
    val snapshot = item.getJSONObject("snapshot").getJSONArray("threads")
    for (i in 0 until snapshot.length()) {
      val thread = snapshot.getJSONObject(i)
      val id = thread.getString("id")
      val next = project(thread)
      put(id, next)
      if (synchronized && previous.containsKey(id) &&
        changed(previous[id], next)
      ) {
        alerts.add(id to next)
      }
    }
    synchronized = true
    return alerts
  }

  private fun changed(previous: DirectThreadState?, next: DirectThreadState): Boolean =
    next.phase in ALERT_PHASES && (next.phase != previous?.phase || next.event != previous?.event)

  private data class BackgroundWork(
    val holdsCompletion: Boolean,
    val monitor: Boolean,
    val userAction: String?
  )

  private fun backgroundWork(thread: JSONObject): BackgroundWork {
    var holdsCompletion = false
    var monitor = false
    var userAction: String? = null
    val tasks = thread.optJSONArray("pendingBackgroundTasks")
    if (tasks != null) {
      for (i in 0 until tasks.length()) {
        val task = tasks.getJSONObject(i)
        val kind = task.optString("kind")
        if (task.optBoolean("awaited") || kind == "subagent" || kind == "background_task") {
          holdsCompletion = true
        }
        if (kind == "monitor" && !task.optString("taskId").startsWith("pull-request-watch:")) {
          monitor = true
        }
        if (task.optBoolean("needsUserAction")) {
          val event = "${task.optString("needsUserActionAt")}:${task.optString("taskId")}"
          if (userAction == null || event > userAction) userAction = event
        }
      }
    }
    return BackgroundWork(holdsCompletion, monitor, userAction)
  }

  private fun hidden(thread: JSONObject): Boolean {
    val lineage = thread.optJSONObject("lineage")
    return !thread.isNull("archivedAt") || !thread.isNull("deletedAt") ||
      lineage?.optString("relationshipToParent") == "subagent" ||
      lineage?.optBoolean("sideChat") == true || lineage?.optBoolean("workflowStep") == true
  }

  // Match projectThreadAwarenessV2 even when the phone has no running JS bridge.
  private fun project(thread: JSONObject, archived: Boolean = false): DirectThreadState {
    val title = thread.optString("title").take(200)
    if (archived || hidden(thread)) return DirectThreadState(null, title, "")

    val request = thread.optJSONObject("pendingRuntimeRequest")
    if (request != null && request.optString("kind") != "auth_refresh") {
      val phase = if (request.optString("kind") == "user_input") {
        "waiting_for_input"
      } else {
        "waiting_for_approval"
      }
      return DirectThreadState(phase, title, request.optString("id"))
    }

    val work = backgroundWork(thread)
    work.userAction?.let { return DirectThreadState("waiting_for_input", title, it) }
    val status = thread.optString("activityRunStatus").takeUnless { it.isEmpty() || it == "null" }
      ?: thread.optString("status")
    val settled = thread.optString("settledOverride") == "settled" && !work.holdsCompletion
    val delegated = !thread.isNull("delegatedFrom")
    val phase = when (status) {
      "preparing", "starting", "running", "waiting" -> "running"
      "completed" -> when {
        settled -> null
        work.holdsCompletion || (work.monitor && thread.optBoolean("latestRunBackgroundWake")) -> "running"
        delegated || thread.optBoolean("latestRunStopRequested") -> null
        else -> "completed"
      }
      "failed" -> if (settled || delegated) null else "failed"
      else -> null
    }
    val event = thread.optString("latestRunId").takeUnless { it == "null" }.orEmpty()
    return DirectThreadState(phase, title, event)
  }

  companion object {
    val ALERT_PHASES = setOf("completed", "failed", "waiting_for_approval", "waiting_for_input")
  }
}
