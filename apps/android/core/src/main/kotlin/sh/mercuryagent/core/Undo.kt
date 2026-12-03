package sh.mercuryagent.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject

/*
 * Undo (ADR-054, feature "undo.tasks", src/web/api/undo.ts): a task that changed files can be
 * rewound. Desktop: apps/desktop/src/views/chat/UndoChanges.tsx; iOS: MercuryClient+Undo.swift.
 */

/** A finished task that changed files. [summary] reads "3 files changed, 1 created". */
data class UndoOffer(val id: String, val title: String, val summary: String, val undone: Boolean = false) {
  companion object {
    fun from(j: JsonObject): UndoOffer? {
      val id = j.str("id") ?: return null
      return UndoOffer(id, j.str("title").orEmpty(), j.str("summary") ?: "files changed", !j.str("undoneAt").isNullOrEmpty())
    }
  }
}

/** GET /api/undo/tasks?channelId=: this chat's tasks that changed files, newest first. Empty on an older runtime. */
suspend fun MercuryClient.undoTasks(threadId: String): List<UndoOffer> = try {
  val tasks = json(request("GET", "/api/undo/tasks?channelId=${MercuryClient.q(threadId)}"))["tasks"] as? JsonArray
  tasks.orEmpty().mapNotNull { (it as? JsonObject)?.let(UndoOffer::from) }
} catch (e: kotlinx.coroutines.CancellationException) {
  throw e
} catch (e: Exception) {
  emptyList()
}

/** GET /api/undo/tasks/:id: what undoing it would do, in words. */
suspend fun MercuryClient.undoPlan(id: String): String =
  json(request("GET", "/api/undo/tasks/${MercuryClient.q(id)}")).str("text").orEmpty()

/** POST /api/undo/tasks/:id: undo it. Returns what was done, in words. */
suspend fun MercuryClient.undoTask(id: String): String =
  json(request("POST", "/api/undo/tasks/${MercuryClient.q(id)}", buildJsonObject {}), 60).str("text").orEmpty()
