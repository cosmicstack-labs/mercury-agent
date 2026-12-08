package sh.mercuryagent.ui.chats

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.BookmarkRemove
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import sh.mercuryagent.core.SaveCollection
import sh.mercuryagent.ui.theme.Mercury

/**
 * What opens after a chat is saved, as when saving a post: it's already in Saved, and here it can
 * move to another collection or a new one, or be unsaved.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SaveToCollectionSheet(
  collections: List<SaveCollection>,
  current: String?,
  onMove: (String) -> Unit,
  onCreate: (String) -> Unit,
  onUnsave: () -> Unit,
  onDismiss: () -> Unit,
) {
  var naming by remember { mutableStateOf(false) }
  val here = SaveCollection.of(current, collections)
  val c = Mercury.colors
  ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 8.dp)) {
      Row(Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Filled.Bookmark, null, Modifier.size(20.dp))
        Spacer(Modifier.width(12.dp))
        Text(
          buildAnnotatedString {
            withStyle(SpanStyle(color = c.ink3)) { append("Saved to ") }
            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(here.name) }
          },
          style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f),
        )
        TextButton(onClick = onDismiss) { Text("Done") }
      }
      Text("Move to", style = MaterialTheme.typography.labelLarge, color = c.ink3, modifier = Modifier.padding(start = 24.dp, top = 8.dp, bottom = 4.dp))
      for (col in collections) {
        SheetRow(
          if (col.isDefault) Icons.Outlined.BookmarkBorder else Icons.Outlined.Folder, col.name,
          count = col.count, checked = col.id == here.id,
        ) { if (col.id != here.id) onMove(col.id); onDismiss() }
      }
      SheetRow(Icons.Outlined.Add, "New collection") { naming = true }
      HorizontalDivider(Modifier.padding(vertical = 6.dp), color = c.line)
      SheetRow(Icons.Outlined.BookmarkRemove, "Remove from saved", muted = true) { onUnsave(); onDismiss() }
    }
  }
  if (naming) CollectionNameDialog("New collection", "", onDismiss = { naming = false }) { name ->
    naming = false
    onCreate(name)
    onDismiss()
  }
}

@Composable
private fun SheetRow(
  icon: androidx.compose.ui.graphics.vector.ImageVector, label: String,
  count: Int = 0, checked: Boolean = false, muted: Boolean = false, onClick: () -> Unit,
) {
  val c = Mercury.colors
  Row(
    Modifier.fillMaxWidth().semantics { selected = checked }.clickable(role = Role.Button, onClick = onClick)
      .heightIn(min = 52.dp).padding(horizontal = 24.dp),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    Icon(icon, null, Modifier.size(22.dp), tint = c.ink3)
    Text(
      label, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis,
      color = if (muted) c.ink3 else MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f),
    )
    if (count > 0) Text("$count", style = MaterialTheme.typography.bodySmall, color = c.ink4)
    if (checked) Icon(Icons.Outlined.Check, "Current collection", Modifier.size(20.dp))
  }
}

/** Name (or rename) a collection: up to [SaveCollection.NAME_MAX] characters. */
@Composable
fun CollectionNameDialog(title: String, initial: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
  var name by remember { mutableStateOf(initial) }
  AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text(title) },
    text = {
      Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Group saved chats by topic, project or anything you like.", style = MaterialTheme.typography.bodyMedium)
        OutlinedTextField(
          name, { name = it.take(SaveCollection.NAME_MAX + 10) }, singleLine = true, label = { Text("Name") },
          placeholder = { Text("Trip ideas") },
          supportingText = { Text("${SaveCollection.clean(name).length}/${SaveCollection.NAME_MAX}") },
          isError = SaveCollection.clean(name).length > SaveCollection.NAME_MAX,
        )
      }
    },
    confirmButton = { TextButton(onClick = { onSave(SaveCollection.clean(name)) }, enabled = !SaveCollection.invalid(name)) { Text("Save") } },
    dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
  )
}

/**
 * Saved's collection filter: All, Saved, then the owner's, and a New chip. Long-press one of the
 * owner's to rename or delete it.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CollectionChips(
  collections: List<SaveCollection>, selected: String?, allCount: Int,
  onSelect: (String?) -> Unit, onCreate: (String) -> Unit, onRename: (String, String) -> Unit, onDelete: (String) -> Unit,
) {
  var naming by remember { mutableStateOf(false) }
  var renaming by remember { mutableStateOf<SaveCollection?>(null) }
  var deleting by remember { mutableStateOf<SaveCollection?>(null) }
  var menuFor by remember { mutableStateOf<String?>(null) }
  LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 6.dp)) {
    item(key = "all") { Chip("All", allCount, selected == null, onClick = { onSelect(null) }) }
    items(collections, key = { it.id }) { col ->
      Box {
        Chip(col.name, col.count, selected == col.id, onClick = { onSelect(col.id) }, onLongClick = if (col.isDefault) null else ({ menuFor = col.id }))
        DropdownMenu(menuFor == col.id, { menuFor = null }) {
          DropdownMenuItem(text = { Text("Rename") }, leadingIcon = { Icon(Icons.Outlined.Edit, null) }, onClick = { menuFor = null; renaming = col })
          DropdownMenuItem(
            text = { Text("Delete collection", color = MaterialTheme.colorScheme.error) },
            leadingIcon = { Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error) },
            onClick = { menuFor = null; deleting = col },
          )
        }
      }
    }
    item(key = "new") {
      Row(
        Modifier.height(32.dp).clip(RoundedCornerShape(16.dp)).clickable(onClickLabel = "New collection") { naming = true }
          .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Icon(Icons.Outlined.Add, null, Modifier.size(16.dp), tint = Mercury.colors.ink3)
        Spacer(Modifier.width(4.dp))
        Text("New", style = MaterialTheme.typography.bodyMedium, color = Mercury.colors.ink3)
      }
    }
  }
  if (naming) CollectionNameDialog("New collection", "", onDismiss = { naming = false }) { naming = false; onCreate(it) }
  renaming?.let { col -> CollectionNameDialog("Rename collection", col.name, onDismiss = { renaming = null }) { renaming = null; onRename(col.id, it) } }
  deleting?.let { col ->
    AlertDialog(
      onDismissRequest = { deleting = null },
      title = { Text("Delete “${col.name}”?") },
      text = { Text(if (col.count == 0) "It's empty. Nothing else changes." else "Its ${if (col.count == 1) "chat stays" else "${col.count} chats stay"} saved and move to Saved.") },
      confirmButton = { TextButton(onClick = { deleting = null; onDelete(col.id) }) { Text("Delete", color = MaterialTheme.colorScheme.error) } },
      dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancel") } },
    )
  }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Chip(label: String, count: Int, on: Boolean, onClick: () -> Unit, onLongClick: (() -> Unit)? = null) {
  val c = Mercury.colors
  val scheme = MaterialTheme.colorScheme
  Row(
    Modifier.height(32.dp).clip(RoundedCornerShape(16.dp))
      .background(if (on) scheme.surfaceContainerHighest else Color.Transparent)
      .then(if (on) Modifier else Modifier.border(BorderStroke(1.dp, c.line), RoundedCornerShape(16.dp)))
      .semantics { selected = on }
      .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = onLongClick?.let { "Rename or delete" })
      .padding(horizontal = 12.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Text(label, style = MaterialTheme.typography.bodyMedium, fontWeight = if (on) FontWeight.Medium else FontWeight.Normal,
      color = if (on) scheme.onSurface else c.ink3, maxLines = 1, overflow = TextOverflow.Ellipsis)
    if (count > 0) {
      Spacer(Modifier.width(6.dp))
      Text("$count", style = MaterialTheme.typography.bodySmall, color = c.ink4)
    }
  }
}
